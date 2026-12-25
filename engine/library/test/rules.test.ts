// SPDX-License-Identifier: MIT
// Rules for system calls: every call can be stopped, the program sees what the kernel would have left, ways round a rule, and runs that can be made again. rules/rules.c is the program that looks from inside.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { CALLS, type EventOf, type MachineSpec, type Rule, type World, type WorldSpec, always, boot, explain, loadSnapshot, replay, seeWrites, text, unflushed, writes } from "../src/node.ts";
import { busy, drive, state } from "./help.ts";

const at = (f: string): Uint8Array => { const u = new URL(f, import.meta.url); if (!existsSync(u)) throw new Error(`NOT CHECKED: ${f} is missing (test/rules/build.sh, aot/test/build.sh)`); return readFileSync(u); };
const bin = at("rules/rules"), secret: Rule = { name: "secret", file: "/secret", error: "ENOENT" }, often = { interrupt: { every: "50us", upTo: "100us" } } as const;
const spec = (rules: Rule[] | undefined, more: MachineSpec = {}): WorldSpec => ({ machines: { m: { files: { "/bin/rules": bin, "/bin/copy": bin, "/secret": "SECRET\n", "/fine": "fine\n" }, disk: true, ...(rules ? { rules } : {}), ...more } }, watch: { keep: 200_000 } });
/** What the program printed, and how often each rule decided. */
async function look(command: string, rules: Rule[], more?: MachineSpec, seed = 3): Promise<{ out: string; applied: number[]; code: number; w: World }> {
	const w = await boot({ ...spec(rules, more), seed }), a = await w.exec("m", command, { for: "300s" });
	await w.dispose();
	return { out: a.output.trim(), applied: w.rules("m").map((r) => r.applied), code: a.code, w };
}
const calls = (w: World): EventOf<"call">[] => w.events.filter((e): e is EventOf<"call"> => e.type === "call");

describe("every call", () => {
	const mark = [, , , , , 0x5157] as const, LAST = 480;
	for (const [what, rule, want] of [["fails", { args: mark, error: "EXDEV" }, -18], ["is faked", { args: mark, returns: 4242 }, 4242]] as const) test(`${what}, whatever its number is`, async () => {
		const { out, applied, w } = await look(`rules sweep ${want} ${LAST}`, [rule]);
		assert.equal(out, `${LAST - 4} of ${LAST} said ${want}`);
		assert.deepEqual(applied, [LAST - 4]);
		assert.equal(new Set(calls(w).filter((e) => e.rule).map((e) => e.name)).size, LAST - 4);
	});
	test("is seen, and 291 numbers aren't ENOSYS", async () => {
		const w = await boot(spec([])), said = new Map<number, string>();
		for (let i = 0; i < LAST; i += 48) for (const l of (await w.exec("m", `rules free ${i} ${i + 48}`)).output.trim().split("\n")) { const [n, r] = l.split(" "); said.set(Number(n), r!); }
		await w.dispose();
		assert.equal(said.size, LAST);
		assert.equal([...said.values()].filter((r) => r !== "-38").length, 291);
		assert.equal(calls(w).filter((e) => e.args[5] === 0x5157n).length >= LAST - 1, true);
		// One that a signal kills in the middle of it isn't an event: the program's end is.
		assert.deepEqual([...said].filter(([, r]) => r === "waits").map(([n]) => n), [73]);
	});
	test("in a program that was compiled ahead of time", async () => {
		const count = at("../../aot/example/count.wasm"), more: MachineSpec = { files: { "/words": "all work and no play\n" }, compiled: { "/bin/count": count } }, go = (rules: Rule[]) => look("count /data/n < /words", rules, more);
		assert.equal((await go([])).out, "5 words");
		const failed = await go([{ program: "/bin/count", call: "fsync", error: "EIO" }]);
		assert.notEqual(failed.code, 0); assert.deepEqual(failed.applied, [1]);
		assert.equal((await go([{ program: "/bin/count", file: "/words", call: ["read", "readv"], error: "EIO" }, { call: "read", args: [0], data: "one two three", times: 1 }, { call: "read", args: [0], returns: 0 }].slice(1) as Rule[])).out, "3 words");
		assert.equal((await go([{ program: "/bin/count", call: "openat", end: 77 }])).code, 77);
		const s = { ...spec([{ call: "read", args: [0], data: "one two three", times: 1 }, { call: "read", args: [0], returns: 0 }], { ...more, faults: often }), seed: 5 }, w = await boot(s);
		await w.exec("m", "count /data/n < /words");
		const snap = await w.snapshot(), b = await snap.branch();
		assert.equal((await b.exec("m", "count /data/n < /words")).output, (await w.exec("m", "count /data/n < /words")).output);
		assert.equal(await b.digest(), await w.digest());
		await (await replay(await w.recipe(), s)).dispose(); await w.dispose(); await b.dispose();
		// A copy from the middle of it: such a program is brought back from what it was told, and that has the made-up data.
		const m = await boot({ ...s, machines: { m: { ...s.machines.m, run: "count /data/m < /words" } } });
		await m.waitFor((e) => e.type === "call" && e.program === "/bin/count" && e.name === "openat");
		const c = await m.branch(); for (const x of [m, c]) await x.run({ for: "50ms" });
		assert.equal(await c.digest(), await m.digest()); assert.equal((await c.exec("m", "cat /data/m")).output.trim(), "3");
		await m.dispose(); await c.dispose();
	});
});

describe("what the program sees", () => {
	const table: [string, string, Rule[], string, MachineSpec?][] = [
		["all registers stay", "regs", [{ call: "getpgid", error: "EPERM" }, { call: "getpriority", returns: 12345678901234 }, { call: "read", args: [77], data: "hello world" }], "wrong 0 data hello world"],
		["and in the handler of a signal that comes at that moment, or two", "signals", [{ call: "getpgid", error: "EPERM" }], "handlers many hits many deep some wrong 0"],
		["data goes where the kernel could put it", "data", [{ call: "uname", data: "Fake" }, { call: "read", args: [77], data: "hello" }], "uname Fake [] 0\nread 5 hello\nnowhere -14\nread only -14\nafter a fork 0 mine\nlength 0: 0"],
		["and not into the memory of a child that shares the page", "forks", [{ call: "read", args: [77], data: "hello" }], "bad 0", { faults: { interrupt: { every: "20us", upTo: "100us" } } }],
		["over many pages, with signals", "large 97", [{ call: "read", args: [77], data: Uint8Array.from({ length: 60000 }, (_, k) => 97 + k % 23) }], "bad 0 parts some handlers many", { faults: { interrupt: { every: "200us", upTo: "100us" } } }],
		["a program that is interrupted in its sleep goes on with it", "sleep", [{ call: "nanosleep", error: "EPERM" }], "sleep 0 1"],
		["the clock, but not the counter of the processor", "counter", [{ call: "clock_gettime", data: new Uint8Array([57, 48]) }], "clock 12345 counter runs"],
		["fsync that fails", "save", [{ call: CALLS.sync, error: "EIO" }], "fsync -1 I/O error"],
		["fsync that lies", "save", [{ call: CALLS.sync, returns: 0 }], "fsync 0 ok"],
		["a filter of its own sees the number -1, and what it answers is replaced", "seccomp 1", [{ call: "getpgid", error: "EPERM" }], "getpgid -1"],
	];
	for (const [name, command, rules, want, more] of table) test(name, async () => { const { out } = await look(`rules ${command}`, rules, more); assert.equal(out, want); });
	test("a filter of its own that ends the program for a number it doesn't know does so", async () => { const { code } = await look("rules seccomp 0", [{ call: "getpgid", error: "EPERM" }]); assert.equal(code, 159); });
	test("a lie isn't a flush: unflushed() still has the write", async () => {
		const look = async (rules: Rule[]): Promise<number> => { let left = 0; const s = spec(rules), w = await boot({ ...s, properties: [always("w", writes(), (e, w) => { seeWrites(w, e); left = unflushed(w, "m", "/data/x").length; })] }); await w.exec("m", "rules save"); await w.dispose(); return left; };
		assert.deepEqual([await look([]), await look([{ call: CALLS.sync, returns: 0 }]), await look([{ call: CALLS.sync, error: "EIO" }])], [0, 1, 1]);
	});
});

describe("ways round it", () => {
	const box: Rule = { name: "box", file: "/box/secret", error: "ENOENT" }, inBox: MachineSpec = { files: { "/bin/rules": bin, "/box/secret": "SECRET\n" } };
	const table: [string, string, Rule[], string, MachineSpec?][] = [
		["other names, other calls, and links", "names", [secret], "relative -2 at -2 root -2 openat2 -2 stat -2 exec -2 truncate -2 rename -2 handle -2\nlink to it -2 link above it 1 proc 1 cwd 1"], // the last three are ways round: names aren't followed
		["a name in a page that isn't there yet", "absent", [secret], `${"secret -1 2 fine 1\n".repeat(3)}nowhere -14 null -14`],
		["another thread changes the name", "race", [secret], "secret 0 told many fine many", { faults: often }],
		["while the kernel waits for the disk", "race2", [secret], "secret 0 told many fine many", { faults: often }],
		["a handler changes the name, and the kernel makes the call again", "restart", [secret], "-1 No such file or directory after 3"],
		["bits that the kernel doesn't look at", "args", [{ call: "socket", args: [2], error: "EACCES" }], "-13 -13 0"],
		["an address, in five calls", "address 80", [{ address: "127.0.0.1:80", error: "EACCES" }], "sendto -13 sendmsg -13 sendmmsg -13 connect -13 send -89"],
		["only one address", "address 81", [{ address: "127.0.0.1:81", allow: true }, { address: "*", error: "EACCES" }], "sendto 0 sendmsg 0 sendmmsg 0 connect 0 send 0"],
		["no other address", "address 82", [{ address: "127.0.0.1:81", allow: true }, { address: "*", error: "EACCES" }], "sendto -13 sendmsg -13 sendmmsg -13 connect -13 send -89"],
		["the same with family 0, which is IPv4 too", "address 80 0", [{ address: "127.0.0.1:80", error: "EACCES" }], "sendto -13 sendmsg -13 sendmmsg -13 connect 0 send -89"],
		["names that mean something else to the kernel", "names2", [box], "in root -2 and up -2 U+FEFF -2", inBox],
		["a handler makes another call of it", "other 0", [box], "folder yes secret 0", inBox],
		["or the same with another name", "other 1", [box], "folder yes secret 0", inBox],
		["a handler changes the name, and the rule is about read()", "handler", [{ ...secret, call: "read", error: "EIO" }], "open yes read -5"],
		["another thread changes it, and the rule is about read()", "late", [{ call: "read", file: "/pipe", error: "EIO" }], "name /fine read -5"],
		["sockets that have a name", "unix", [{ file: "/box/s", call: ["connect", "sendto", "sendmsg", "sendmmsg"], error: "EACCES" }], "bind 0 connect -13 sendto -13 -13 sendmsg -13 sendmmsg -13", inBox],
		["another process closes its copy of the descriptors", "closes", [{ ...secret, call: "read", error: "EIO" }], "read -5"],
		["a socket lingers, and its number is another file's before close() returns", "lingers", [box], "close same 0 range same 0 dup3 same 0 meanwhile 0", inBox],
		["a filter of its own says that a call has worked, and it never happened", "filters", [box], "chdir 0 0 dup3 0 0 fchdir 0 0 close 0 0 0 0", inBox],
		["a child shares the descriptors and not the folder", "apart", [box], "files 0 unshare 0 mounts 0 shared -2", inBox],
		["a child shares the folder, and clone3's flags are still on the disk", "clone3", [{ ...box, call: "openat" }], "0", inBox],
		["two children at once share it", "two 1", [box], "0", { ...inBox, faults: { disk: { read: "2ms" } } }],
		["if only one of them does, nobody knows which: that one gets round", "two 0", [box], "1", { ...inBox, faults: { disk: { read: "2ms" } } }],
		["setns() leads to the top of the mounts, and only that", "setns", [box], "0 0, net 0 0", inBox],
		["io_submit flushes, and CALLS.around has it", "aio", [{ call: CALLS.sync, error: "EIO" }], "fsync -5 by io_submit 0"],
		["so with both it doesn't", "aio", [{ call: [...CALLS.sync, ...CALLS.around], error: "EIO" }], "fsync -5 by io_submit -5"],
		["a debugger in the machine: that one gets round", "ptrace", [secret], "debugger 1"],
		["and a filter of its own that lets another thread look first", "asks", [secret], "open SECRET"],
		["unless it can't have one", "asks", [secret, { call: "seccomp", args: [, { mask: 8, not: 0 }], error: "EINVAL" }], "no listener -22"],
		["a number that isn't a descriptor has no file", "prio > /data/out; cat /data/out", [{ file: "/data/**", call: ["ioprio_get", "fsync"], error: "EIO" }], "0"],
	];
	for (const [name, command, rules, want, more] of table) test(name, async () => { const { out } = await look(`rules ${command}`, rules, more); assert.equal(out, want); });
	test("what a program starts", async () => {
		const stop: Rule = { program: "/bin/rules", file: "/secret", end: 77 }, copy: Rule = { call: "sendfile", error: "EINVAL" };
		assert.match((await look("rules vfork /bin/busybox cat /secret", [stop, copy])).out, /SECRET\nchild 0/);
		assert.equal((await look("rules vfork /bin/busybox cat /secret", [{ ...stop, children: true }, copy])).out, "child 77");
		assert.equal((await look("rules vfork /bin/busybox sh -c 'cp /bin/busybox /tmp/cat; (/tmp/cat /secret) & wait $!; echo $?'", [{ ...stop, children: true }, copy])).out, "77\nchild 0");
	});
	test("a copy of rekernel's own busybox", async () => { assert.match((await look("/.rekernel/busybox cat /secret; cp /bin/busybox /.rekernel/cat; /.rekernel/cat /secret", [secret])).out, /^cat: can't open.*\ncat: can't open[^\n]*$/); });
	test("a folder above it that is renamed: a rule about the folder stops that", async () => {
		const go = async (file: string): Promise<string> => (await look("mv /box /b2; cat /b2/secret", [{ file, error: "EPERM" }], inBox)).out;
		assert.equal(await go("/box/secret"), "SECRET"); assert.match(await go("/box/**"), /^mv: .*Operation not permitted\ncat: can't open/);
	});
	test("a list of what is allowed: with two files, both have to be on it", async () => {
		const moves = ["renameat", "renameat2", "linkat"], { out } = await look("touch /tmp/a; mv /tmp/a /tmp/b && echo moved; ln /secret /tmp/c; cat /tmp/c", [{ call: moves, file: "/tmp/**", allow: true }, { call: moves, error: "EPERM" }]);
		assert.match(out, /^moved\nln: .*Operation not permitted\ncat: can't open/);
	});
	test("a call that never happened opens nothing: its made-up number has no name", async () => {
		const { w } = await look("cat /fine", [{ call: "openat", file: "/fine", returns: 1000 }]);
		assert.deepEqual(calls(w).filter((e) => e.args[0] === 1000n || e.args[1] === 1000n).map((e) => [e.error, e.files.includes("/fine")]).at(-1), ["EBADF", false]);
	});
	test("a file whose name isn't known is counted", async () => { const { out, w } = await look("rules nameless", [secret]); assert.equal(out, "1"); assert.equal(w.unseen["files without a known name, in calls that a rule about files looked at"]! > 0, true); });
});

describe("runs", () => {
	const rules: Rule[] = [{ name: "disk", call: CALLS.sync, chance: 0.3, error: "EIO" }, { name: "late", call: "openat", skip: 5, times: 3, error: "EMFILE" }, { name: "short", call: "write", file: "/data/**", chance: 0.1, returns: 1 }, { name: "net", call: "accept4", chance: 0.1, error: "ECONNABORTED" }];
	const world = (r: Rule[] | undefined): WorldSpec => { const s = busy(); return { ...s, machines: { ...s.machines, server: { ...s.machines.server!, ...(r ? { rules: r } : {}) } } }; };
	test("an empty list of rules changes nothing", async () => { const [a, b] = await Promise.all([undefined, []].map(async (r) => { const w = await drive(await boot({ ...world(r), seed: 2 })), s = await state(w); await w.dispose(); return s; })); assert.equal(a, b); });
	for (const seed of [1, 2, 3]) test(`seed ${seed}: the same again, whoever watches, wherever it is stopped, and from a recipe`, async () => {
		const run = async (watch?: WorldSpec["watch"], stops?: () => number[]): Promise<[string, World]> => { const w = await drive(await boot({ ...world(rules), seed, ...(watch ? { watch } : {}) }), stops); return [await state(w), w]; };
		const [[a, w], [b, x], [c, y]] = await Promise.all([run(), run({ calls: false }), run({ compare: ["/bin/busybox"], profile: 10_000, data: 10 }, () => [0.3, 0.7])]);
		assert.equal(b, a); assert.equal(c, a);
		assert.deepEqual(x.rules("server"), w.rules("server")); assert.deepEqual(y.rules("server"), w.rules("server"));
		assert.ok(w.rules("server").filter((r) => r.applied).length >= 3, JSON.stringify(w.rules("server")));
		const r = await replay(JSON.parse(JSON.stringify(await w.recipe())), world(rules), { watch: { calls: false } });
		assert.equal(await state(r), a);
		for (const z of [w, r, x, y]) await z.dispose();
	});
	test("a snapshot, bytes and back, a branch, other rules, and back in time", async () => {
		const s = world(rules), w = await boot({ ...s, seed: 4 });
		await w.run({ until: "30ms" });
		const snap = await w.snapshot(), copy = await loadSnapshot(snap.encode(), s), a = await copy.branch(), b = await snap.branch({ seed: 9 }), c = await snap.branch({ rules: { server: [{ call: "write", file: "/data/**", error: "ENOSPC" }] } });
		for (const x of [w, a, b, c]) await x.run({ for: "20ms" });
		assert.equal(await state(a), await state(w)); assert.deepEqual(a.rules("server"), w.rules("server"));
		assert.notEqual(await b.digest(), await w.digest());
		assert.equal(c.rules("server").length, 1); assert.ok(calls(c).some((e) => e.error === "ENOSPC" && e.rule === "rule 1"));
		await w.setRules("server", [{ name: "bytes", call: "getrandom", data: new Uint8Array([0, 255]) }, { args: [1n], call: "close", returns: -9n }]);
		await w.run({ for: "10ms" });
		await w.setRules("server", []);
		await w.run({ for: "10ms" });
		for (const x of [w, b, c]) { const r = await replay(JSON.parse(JSON.stringify(await x.recipe())), s); assert.equal(await state(r), await state(x)); await r.dispose(); }
		const t = w.t - 15e6, back = await w.rewind(t); await back.run({ until: w.t - 12e6 });
		assert.equal(back.rules("server").length, 2);
		for (const x of [w, a, b, c, back]) await x.dispose();
	});
	test("copies made while threads are in calls that a rule answers", async () => {
		const s = spec([{ call: "getpgid", error: "EPERM" }, { call: "read", args: [77], data: "x".repeat(60000) }, secret], { faults: often, run: "rules signals & rules large & rules race & wait" });
		const w = await boot({ ...s, seed: 1 });
		for (let i = 0; i < 12; i++) {
			await w.run({ for: 1_300_007 });
			const b = await (await loadSnapshot((await w.snapshot()).encode(), s)).branch();
			await Promise.all([w.run({ for: 700_001 }), b.run({ for: 700_001 })]);
			assert.equal(await b.digest(), await w.digest(), `copy ${i}`); await b.dispose();
		}
		const r = await replay(await w.recipe(), s); await r.dispose(); await w.dispose();
	});
	test("copies made while a call waits because its rule has to see a page that is still on the disk", async () => {
		const s = spec([secret], { faults: { disk: { read: "1ms" } }, run: "rules absent" }), w = await boot({ ...s, seed: 1 }), said = (x: World): string => x.events.filter((e) => e.type === "output").map((e) => e.text).join("\n"), copies: World[] = [];
		await w.run({ until: "2ms" });
		for (let i = 0; i < 6; i++) { await w.run({ for: 700_001 }); copies.push(await (await loadSnapshot((await w.snapshot()).encode(), s)).branch()); }
		await w.run({ for: "1s" });
		assert.equal(said(w), `${"secret -1 2 fine 1\n".repeat(3)}nowhere -14 null -14`);
		await copies[0]!.run({ until: w.t });
		assert.match(said(copies[0]!), /^(secret -1 2 fine 1\n){2,}nowhere/);
		for (const b of copies) { await b.run({ until: w.t }); assert.ok(said(w).endsWith(said(b))); if (b === copies.at(-1)) assert.equal(await b.digest(), await w.digest()); await b.dispose(); } // taking the later ones was a part of the run
		await w.dispose();
	});
	test("other rules decide about a call that waits when it is made again, whatever the earlier ones said of it", async () => {
		const next: Rule[] = [{ name: "new", program: "/bin/rules", call: "read", error: "EPERM" }], said = (x: World): string | undefined => x.events.flatMap((e) => (e.type === "output" ? [e.text] : [])).at(-1);
		for (const first of [[], [{ call: "read", skip: 1000, error: "EIO" }], [{ call: "read", allow: true }], [{ call: "read", times: 1, error: "EIO", chance: 0 }]] as Rule[][]) {
			const s = spec(first, { run: "rules waits" }), w = await boot({ ...s, seed: 1 });
			await w.run({ until: "50ms" });
			const same = await w.branch(), b = await w.branch({ rules: { m: next } }); await w.setRules("m", next); const c = await w.branch();
			for (const x of [same, b, c, w]) await x.run({ for: "200ms" });
			// Taking a snapshot interrupts the call. So w has its answer by then, and c goes on from after it.
			assert.deepEqual([same, b, w, c].map(said), ["read 5 hello", "read -1 ", "read -1 ", undefined], JSON.stringify(first));
			assert.deepEqual([b, w, c].map((x) => x.rules("m")[0]!.applied), [1, 1, 1]);
			for (const x of [b, c, w]) { const r = await replay(await x.recipe(), s); assert.equal(await state(r), await state(x)); await r.dispose(); }
			for (const x of [same, b, c, w]) await x.dispose();
		}
	});
	test("copies made while a socket lingers, and while processes share their descriptors and not the folder", async () => {
		for (const [run, every, want] of [["rules lingers", "400ms", "close same 0 range same 0 dup3 same 0 meanwhile 0"], ["rules apart2", "15ms", "cwd -13 fd -13 cwd -13 fd -2"]] as const) {
			const s = spec([{ name: "box", file: "/box/secret", error: "EACCES" }], { files: { "/bin/rules": bin, "/box/secret": "SECRET\n" }, run }), w = await boot({ ...s, seed: 1 }), copies: World[] = [], said = (x: World): string => x.events.flatMap((e) => (e.type === "output" ? [e.text] : [])).join("");
			for (let i = 0; i < 7; i++) { await w.run({ for: every }); copies.push(await (await loadSnapshot((await w.snapshot()).encode(), s)).branch()); }
			await w.run({ for: "2s" });
			assert.equal(said(w), want);
			for (const [i, b] of copies.entries()) { await b.run({ until: w.t }); assert.ok(want.endsWith(said(b)), `${run}, copy ${i}: ${said(b)}`); if (i === 6) assert.equal(await b.digest(), await w.digest()); await b.dispose(); }
			const r = await replay(await w.recipe(), s); assert.equal(await state(r), await state(w)); await r.dispose(); await w.dispose();
		}
	});
	test("counts are a part of the world", async () => {
		const [a, b] = await Promise.all([1, 2].map(async (times) => { const w = await boot({ ...spec([{ call: "getpgid", times, error: "EPERM" }]) }); await w.exec("m", "true"); const d = await w.digest(); await w.dispose(); return d; }));
		assert.notEqual(a, b);
	});
});

test("mistakes are errors", async () => {
	const bad: [unknown, RegExp][] = [
		[[{ call: "opn", error: "EIO" }], /no system call.*"opn"/], [[{ call: "openat" }], /needs one answer/], [[{ call: "openat", error: "EIO", returns: 0 }], /has error and returns/], [[{ call: "openat", error: "EWHAT" }], /name of an error/],
		[[{ cal: "openat", error: "EIO" }], /no setting "cal"/], [[{ call: "exit_group", error: "EIO" }], /can always end/], [[{ file: "secret", error: "EIO" }], /absolute path/], [[{ program: "/bin/nope", error: "EIO" }], /no program/],
		[[{ children: true, error: "EIO" }], /needs `program`/], [[{ call: "openat", data: "x" }], /data needs `call`/], [[{ data: "x" }], /data needs `call`/], [[{ address: "example.com:80", error: "EIO" }], /IPv4/], [[{ args: [1.5], error: "EIO" }], /whole number/],
		[[{ args: [{ mask: 3 }], error: "EIO" }], /every number/], [[{ args: [{ is: 1, eq: 2 }], error: "EIO" }], /no setting "eq"/], [[{ call: "getpid", file: "/x", error: "EIO" }], /never hold/], [[{ call: "read", address: "*", error: "EIO" }], /never hold/],
		[[{ times: 0, error: "EIO" }], /from 1/], [[{ chance: 2, error: "EIO" }], /probability/], [[{ end: 300 }], /exit code/], [[{ name: "a", error: "EIO" }, { name: "a", error: "EIO" }], /no other rule/], [{ error: "EIO" }, /list of rules/],
	];
	for (const [rules, why] of bad) await assert.rejects(boot(spec(rules as Rule[])), why, JSON.stringify(rules));
	await assert.rejects(boot(spec([{ program: "/bin/script", error: "EIO" }], { files: { "/bin/script": "#!/bin/sh\n" } })), /is a script/);
	const w = await boot(spec(undefined));
	await assert.rejects(w.setRules("m", []), /booted without `rules`/);
	await w.dispose();
	const s = await boot(spec([secret]));
	await s.exec("m", "cat /secret");
	assert.match(s.events.map(explain).join("\n"), /openat\(\/secret\) = ENOENT {2}\(secret\)/);
	await s.dispose();
});

test("a read that a signal handler jumped out of never finished, and the calls after it are themselves", async () => {
	for (const rules of [undefined, [] as Rule[]]) {
		const w = await boot(spec(rules)), { output } = await w.exec("m", "rules leap"), mine = calls(w).filter((e) => e.program === "/bin/rules"), lines = output.trim().split("\n");
		await w.dispose();
		assert.deepEqual(lines, Array.from({ length: 2000 }, (_, i) => String(i)));
		assert.deepEqual(mine.filter((e) => e.name === "write").map((e) => text(e.given!).trim()), lines);
		assert.deepEqual(mine.filter((e) => e.name === "read" && e.args[2] === 10n).map((e) => e.ret), []);
	}
});

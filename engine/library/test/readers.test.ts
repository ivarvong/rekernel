// SPDX-License-Identifier: MIT
// What stopped or misled three developers who built something from the documentation alone.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type Event, Mismatch, NotReached, type Property, type World, always, explain, explainWaiting, explore, loadSnapshot, printed, received, replay, defineScenario, seeWrites, sometimes, unflushed, writes } from "../src/node.ts";
import { seedsOf } from "../src/explore.ts";
import { FREEBSD, boot, busybox, flakyTest, guest, tar } from "./help.ts";

const with1 = (run: string, more = {}): { machines: Record<string, object> } => ({ machines: { m: { files: { "/bin/guest": guest }, run, ...more } } });
const link = (name: string, to: string): Uint8Array => { const h = new Uint8Array(512), put = (s: string, o: number): void => h.set(new TextEncoder().encode(s), o); put(name, 0); put("0000777", 100); put("00000000000", 124); put("2", 156); put(to, 157); put("ustar", 257); return h; };
const file = (name: string, data: Uint8Array, type = "0", to = ""): Uint8Array => { const h = new Uint8Array(512 + Math.ceil(data.length / 512) * 512), put = (s: string, o: number): void => h.set(new TextEncoder().encode(s), o); put(name, 0); put("0000755", 100); put(data.length.toString(8).padStart(11, "0"), 124); put("0001747", 108); put("0001750", 116); put("14000000000", 136); put(type, 156); put(to, 157); put("ustar", 257); h.set(data, 512); return h; };

describe("what the events say", { concurrency: 3 }, () => {
	test("a program that was started with vfork keeps its name, before and after a snapshot, and filters find it", async () => {
		const spec = { ...with1("guest spawn"), watch: { programs: ["/bin/guest"] } }, w = await boot(spec);
		const child = (await w.waitFor((e) => e.type === "start" && e.argv?.[1] === "tick")) as Event & { pid: number };
		await w.run({ for: "20ms" });
		const s = await w.snapshot(), b = await s.branch(), c = await (await loadSnapshot(s.encode(), spec)).branch(), t = w.t;
		for (const x of [w, b, c]) {
			await x.run({ for: "20ms" });
			const its = x.events.filter((e) => e.type === "call" && e.pid === child.pid && e.t > t);
			assert.ok(its.length > 10 && its.every((e) => e.type === "call" && e.program === "/bin/guest"));
		}
		assert.ok(w.events.every((e) => !("program" in e) || e.program === undefined || e.program === "/bin/guest" || e.type === "interrupt"));
	});
	test("comparisons name the thread, whatever the watcher started from, and stand between the right events", async () => {
		const spec = { machines: { m: { files: { "/bin/flaky.test": flakyTest, "/etc/app.conf": "x\n" }, env: { GOMAXPROCS: "4" }, run: "flaky.test", faults: { interrupt: { every: "200us", upTo: "1ms" } } } } } as const, watch = { compare: ["/bin/flaky.test"], repeats: true, keep: 1e7 };
		const a = await boot({ ...spec, seed: 3 });
		await a.waitFor((e) => e.type === "exit" && e.program === "/bin/flaky.test");
		const half = a.events.find((e) => e.type === "start" && e.program === "/bin/flaky.test")!.t, r = await a.recipe();
		const say = (x: { events: Event[] }, from: number): string[] => x.events.filter((e) => e.t > from).map((e) => (e.type === "compare" ? `${e.t} ${e.pid} ${e.tid} ${e.program} ${e.offset} ${e.a} ${e.b}` : explain(e)));
		const one = await replay(r, spec, { watch }), two = await a.rewind(half + 1_000_000, { watch });
		await two.run({ until: a.t });
		const n = one.events.filter((e) => e.type === "compare");
		assert.ok(n.length > 10_000 && n.every((e) => e.type === "compare" && e.tid > 0 && e.pid > 0 && e.program === "/bin/flaky.test"));
		assert.deepEqual(say(two, two.events.find((e) => e.type === "call" && e.t > half + 2_000_000)!.t), say(one, two.events.find((e) => e.type === "call" && e.t > half + 2_000_000)!.t));
		assert.deepEqual(n.map((e) => e.t), n.map((e) => e.t).toSorted((x, y) => x - y));
		for (const e of one.events) if (e.type === "interrupt" && e.t > half + 1_000_000 && e.program) assert.ok(e.tid! > 0 && e.pid! > 0);
		assert.ok(one.events.some((e) => e.type === "interrupt" && e.program === "/bin/flaky.test"));
	});
	test("a program that a signal ended has another code than 0", async () => {
		const w = await boot(with1("guest crash")), s = (await w.waitFor((x) => x.type === "start" && x.program === "/bin/guest")) as Event & { pid: number }, e = await w.waitFor((x) => x.type === "exit" && x.pid === s.pid);
		assert.ok(e.type === "exit" && e.code === 137 && e.signal === 9);
	});
	test("a call on a socket has the other side's address", async () => {
		const w = await boot(with1("guest dial"));
		await w.waitFor(printed("hi"));
		const call = (name: string): Event & { type: "call" } => w.events.find((e) => e.type === "call" && e.name === name && e.program === "/bin/guest" && !e.error?.startsWith("EAGAIN")) as never;
		assert.equal(call("connect").address, "127.0.0.1:7777");
		assert.equal(call("bind").address, "127.0.0.1:7777");
		assert.match(call("accept4").address!, /^127\.0\.0\.1:\d+$/);
		assert.match(explain(call("connect")), /connect\(\[socket \d+\], 127\.0\.0\.1:7777\)/);
	});
	test("writes(): a file that is renamed while it is open, and the directory that has to be flushed", async () => {
		for (const [run, want] of [["guest rename", ["one\n", "two\n"]], ["guest rename well", []]] as const) {
			let log = writes();
			const w = await boot({ ...with1(run, { disk: true }), properties: [{ kind: "always", name: "p", start: writes(), check: (e: Event, s: typeof log) => { log = s; seeWrites(s, e); } }] });
			await w.waitFor((e) => e.type === "exit" && e.program === "/bin/guest");
			assert.deepEqual([unflushed(log, "m", "/data/log").map((x) => x.text), unflushed(log, "m", "/data/new")], [want, []], run);
		}
	});
	test("the machine's own preparations don't show", async () => {
		const w = await boot({ machines: { a: { run: "echo up" }, b: {} } });
		await w.waitFor(printed("up"));
		assert.deepEqual([...new Set(w.events.flatMap((e) => (e.type === "start" ? [e.argv?.join(" ")] : [])))], ["/bin/sh -c echo up"]);
	});
});

describe("what is refused, and in which words", { concurrency: 4 }, () => {
	test("settings that don't exist", async () => {
		const bad = (o: object, want: RegExp): Promise<void> => assert.rejects(boot(o as never), want);
		await bad({ machines: { m: { file: {} } } }, /machines\.m has no setting "file"\. It takes files, root/);
		await bad({ machines: { m: {} }, netwrk: {} }, /boot\(\) has no setting "netwrk"/);
		await bad({ machines: { m: { faults: { interrupts: {} } } } }, /machines\.m\.faults has no setting "interrupts"/);
		await bad({ machines: { m: { faults: { disk: { slow: { chance: 1, upto: 3 } } } } } }, /"upto"/);
		await bad({ machines: { m: {}, o: {} }, network: { links: { "m>n": {} } } }, /"m>n" isn't "from>to" with two of m, o/);
		await bad({ machines: { m: {} }, watch: { compared: [] } }, /watch has no setting "compared"/);
		const w = await boot({ machines: { m: {} } });
		await assert.rejects(w.run({ for: "1ms", untill: 3 } as never), /run\(\) has no setting "untill"/);
		await assert.rejects(w.branch({ sed: 1 } as never), /branch\(\) has no setting "sed"/);
		await assert.rejects(w.waitFor("ready" as never), /needs a function/);
	});
	test("a filter for a program that isn't there", async () => {
		for (const programs of [["guest"], ["/bin/gest"]]) await assert.rejects(boot({ ...with1("true"), watch: { programs } }), /no machine has a program/);
		await assert.rejects(boot({ ...with1("true"), watch: { compare: ["/bin/x"] } }), /watch\.compare/);
	});
	test("a root as a name, and links in a root", async () => {
		await assert.rejects(boot({ machines: { m: { root: "root.tar" as never } } }), /bytes of a tar archive and not its name/);
		const root = Buffer.concat([link("bin", "usr/bin"), file("usr/bin/sh", guest), link("usr/bin/tool", "guest"), new Uint8Array(1024)]);
		const w = await boot({ machines: { m: { root, files: { "/bin/guest": guest } } }, watch: { programs: ["/bin/tool"] } });
		void w;
		await assert.rejects(boot({ machines: { m: { root, files: { "/bin/guest": guest } } }, watch: { programs: ["/bin/nothing"] } }), /no machine has/);
	});
	test("a root keeps owners, times, modes and hard links, and says what it can't do", async () => {
		const bb = Buffer.from((await (await boot({ machines: { m: {} } })).exec("m", "base64 /bin/busybox", { for: "10min" })).output, "base64"), none = new Uint8Array(), end = new Uint8Array(1024);
		const root = Buffer.concat([file("etc/a", new TextEncoder().encode("one")), file("etc/b", none, "1", "etc/a"), file("etc", none, "5"), file("bin/sh", bb), file("bin/busybox", none, "1", "bin/sh"), end]);
		const w = await boot({ machines: { m: { root } } });
		const { output } = await w.exec("m", "busybox stat -c '%n %u %g %Y %h %a' /etc/a /etc /bin/sh; echo two > /etc/b; busybox cat /etc/a");
		assert.equal(output, `/etc/a 999 1000 ${0o14000000000} 2 755\n/etc 999 1000 ${0o14000000000} 2 755\n/bin/sh 999 1000 ${0o14000000000} 2 755\ntwo\n`);
		const bad = (r: Uint8Array, want: RegExp): Promise<void> => assert.rejects(boot({ machines: { m: { root: r } } }), want);
		await bad(root.subarray(0, 2_000), /cut short/);
		await bad(Buffer.concat([file("x", none, "S"), end]), /sparse/);
		await bad(Buffer.concat([file("a/../../x", none), end]), /path with "\.\."/);
	});
	test("a world is of the machines, network and faults that it was given, also from an object that was used before", async () => {
		const machines: Record<string, any> = { a: { run: "echo old" }, b: {} }, one = { machines, network: { latency: "200us" } } as const, two = { machines, network: { latency: "5ms", loss: 0.5 } } as const;
		const A = await boot(one), B = await boot(two), ra = await A.recipe(), rb = await B.recipe();
		assert.notEqual(ra.machines, rb.machines);
		await assert.rejects(loadSnapshot((await B.snapshot()).encode(), one), Mismatch);
		await (await replay(rb, { machines: { a: { run: "echo old" }, b: {} }, network: { latency: "5ms", loss: 0.5 } })).dispose();
		machines.a.run = "echo new";
		const C = await boot(one);
		await C.run({ for: "1s" });
		assert.deepEqual(C.events.flatMap((e) => (e.type === "output" ? [e.text] : [])), ["new"]);
		await assert.rejects(replay(ra, one), Mismatch);
		await assert.rejects(boot({ machines: { m: {}, n: {} }, network: { loss: 4e-7 } }), /parts per million/);
	});
	test("random() goes on in a world that is made again", async () => {
		const w = await boot({ machines: { m: {} } }), draw = (x: World): number[] => [x.random(1000), x.random(1000), x.random(2 ** 40)];
		await w.run({ for: "1ms" });
		draw(w);
		await w.run({ for: "1ms" });
		const t = w.t, recipe = await w.recipe(), next = draw(w);
		assert.deepEqual(draw(await w.rewind(t)), next);
		assert.deepEqual(draw(await replay(JSON.parse(JSON.stringify(recipe)), { machines: { m: {} } })), next);
		const s = await w.snapshot(), more = draw(w), b = await s.branch({ seed: 3 });
		draw(b);
		const u = b.t, there = await b.recipe(), last = draw(b);
		assert.deepEqual(draw(await replay(there, { machines: { m: {} } })), last);
		assert.deepEqual(draw(await s.branch()), more);
		assert.ok(u >= t);
	});
	test("the state of a property stays with its name", async () => {
		const most = (file: string, max: number): Property => always(`at most ${max} writes to ${file}`, { n: 0 }, (e, s) => (e.type === "call" && e.name === "write" && e.file === file ? (++s.n > max ? `${s.n} writes` : true) : undefined));
		const a = most("/tmp/a", 3), b = most("/tmp/b", 3), machines = { m: {} }, w = await boot({ machines, properties: [a, b] });
		await w.exec("m", "for i in 1 2 3; do echo x >> /tmp/a; done");
		const bytes = (await w.snapshot()).encode();
		for (const properties of [[a, b], [b, a], [most("/tmp/c", 1), b, a]]) {
			const v = await (await loadSnapshot(bytes, { machines, properties })).branch();
			await v.exec("m", "echo x >> /tmp/b; echo x >> /tmp/a");
			assert.deepEqual(v.violations.map((x) => x.property), [a.name]);
		}
	});
	test("a test that ends before its power cut is inconclusive", async () => {
		const run = (then: `${number}s` | "1ms") => explore(defineScenario({ machines: { m: { disk: true } }, async test(w) { await w.powerCut("m", { at: w.t + 5e6 }); await w.run({ for: then }); } }), { seeds: 2 });
		const early = await run("1ms");
		assert.equal(early.result, "inconclusive");
		assert.match(early.why[0]!, /ended before the power cut of m/);
		assert.equal((await run("1s")).result, "passed");
	});
	test("only a file on the disk can be safe", async () => {
		const log = writes(), w = await boot({ machines: { m: { disk: true } } });
		w.on("all", (e) => seeWrites(log, e));
		await w.exec("m", "for f in /tmp/log /data/log; do echo precious > $f; fsync $f; done");
		assert.deepEqual(["/tmp/log", "/data/log"].map((f) => unflushed(log, "m", f).length), [1, 0]);
	});
	test("errors have their names, and say what was waited for", async () => {
		const w = await boot({ machines: { m: {} } });
		await assert.rejects(w.exec("m", "sleep 9", { for: "1ms" }), { name: "ExecFailed" });
		await assert.rejects(w.waitFor(printed("ready", "m"), { for: "1ms" }), { name: "NotReached", message: /waited in vain for printed\("ready", "m"\): it didn't come within 1\.0+ ms/ });
		await assert.rejects(w.waitFor((e) => e.type === "power", { for: "1ms" }), /for \(e\) => e\.type === "power"/);
		await assert.rejects(loadSnapshot(new Uint8Array(100), { machines: { m: {} } }), Mismatch);
		const b = (await w.snapshot()).encode();
		await assert.rejects(loadSnapshot(b.subarray(0, 1000), { machines: { m: {} } }), Mismatch);
	});
	test("explore: a setup that waits in vain, seeds as a list, and how often something happened", async () => {
		await assert.rejects(explore(defineScenario({ machines: { m: {} }, async setup(w) { await w.waitFor(printed("never")); }, async test() {} }), { seeds: 1 }), (e: Error) => /setup\(\) failed at .*printed\("never"\)/.test(e.message) && e.cause instanceof NotReached);
		assert.deepEqual(seedsOf("6,12,20-22"), ["6", "12", "20", "21", "22"]);
		const r = await explore(defineScenario({ machines: { m: {} }, properties: [sometimes("odd", {}, (e) => e.type === "start" && e.argv?.[1] === "1"), always("fine", {}, () => true)], async test(w) { await w.exec("m", `/bin/sleep ${w.random(2)}`); } }), { seeds: 8 });
		assert.ok(r.happened.odd! > 0 && r.happened.odd! < 8 && r.result === "passed");
	});
});

describe("what three more developers ran into", { concurrency: 3 }, () => {
	test("a Buffer from readFileSync() is taken as bytes, not written out as numbers", async () => {
		const b = Buffer.from("hi");
		b.toJSON = () => { throw new Error("toJSON"); };
		const w = await boot({ machines: { m: { files: { "/tmp/x": b, "/tmp/y": { data: b } } } } });
		assert.equal((await w.exec("m", "cat /tmp/x /tmp/y")).output, "hihi");
	});
	test("a full root file system says so, and exec() goes on", async () => {
		const w = await boot({ machines: { m: { memory: 128 } } }), r = await w.exec("m", "dd if=/dev/zero of=/tmp/big bs=1M count=400 2>&1; rm /tmp/big");
		assert.match(r.output, /No space left/);
		assert.equal((await w.exec("m", "echo on")).output, "on\n");
	});
	test("a program that eats all memory is killed, and exec() isn't", async () => {
		const w = await boot({ machines: { m: {} } }), r = await w.exec("m", "head -c 300m /dev/zero | tail", { for: "10min" });
		assert.notEqual(r.code, 0);
		assert.equal((await w.exec("m", "echo on")).output, "on\n");
	});
	test("exec() refuses what it can't do", async () => {
		const w = await boot({ machines: { m: {} } });
		await assert.rejects(w.exec("m", "echo a\0b"), /NUL/);
		const slow = w.exec("m", "while :; do :; done", { for: "100ms" });
		for (const f of [() => w.exec("m", "true"), () => w.powerCut("m"), () => w.run({ for: 1 })]) await assert.rejects(f(), /await one call before you make the next/);
		await assert.rejects(slow, /hasn't finished within 100/);
		for (let i = 0; i < 2; i++) await assert.rejects(w.exec("m", "rm -rf /.rekernel; echo done"), (e: Error) => e.name === "ExecFailed" && /deleted \/\.rekernel/.test(e.message));
	});
	test("a file in a folder that was moved has its new name", async () => {
		const w = await boot({ machines: { m: {} } });
		await w.exec("m", "mkdir -p /tmp/a/c; cd /tmp/a/c; mv /tmp/a /tmp/b; echo 2 > g");
		assert.deepEqual(w.events.flatMap((e) => (e.type === "call" && e.name === "write" ? [e.file] : [])), ["/tmp/b/c/g"]);
	});
	test("a start says who started it, and `waiting` who waits for what", async () => {
		const w = await boot(with1("guest spawn")), child = await w.waitFor((e) => e.type === "start" && e.argv?.[1] === "tick"), mother = w.events.find((e) => e.type === "start" && e.argv?.[1] === "spawn");
		assert.ok(child.type === "start" && mother?.type === "start");
		assert.deepEqual([child.parent, mother.parent], [mother.pid, undefined]);
		await w.run({ for: "20ms" });
		const v = await (await w.snapshot()).branch();
		for (const x of [w, v]) {
			assert.ok(x.waiting.some((c) => c.pid === mother.pid && /^wait(id|6)$/.test(c.name)), x.waiting.map(explainWaiting).join("\n"));
			assert.ok(x.waiting.every((c) => c.began <= x.t && c.program === "/bin/guest"));
		}
	});
	test("accept() and socket() name the socket that they give", async () => {
		const w = await boot({ machines: { m: {} } });
		await w.exec("m", `(echo hello | nc -l ${FREEBSD ? "-N" : "-p"} 99 > /tmp/got) & sleep 0.05; echo hi | nc ${FREEBSD ? "-N" : ""} 127.0.0.1 99; cat /tmp/got`);
		const calls = w.events.filter((e) => e.type === "call"), a = calls.find((c) => /^accept/.test(c.name))!;
		assert.ok(a.files.length === 2 && a.files[0] !== a.files[1]);
		assert.ok(calls.some((c) => received(c)?.text === "hi\n" && c.file === a.files[1]) || calls.some((c) => c.file === a.files[1]));
	});
	test("a root whose archive has names that aren't ASCII, and a program's capabilities as bytes", async () => {
		const plain = tar({ "bin/sh": busybox(), "etc/last": "x" }), e = new TextEncoder(), at = plain.length - 1024 - 1024; // before etc/last: its header, one block, and the end
		const extended = (key: string, value: Uint8Array): Uint8Array => {
			const n = key.length + value.length + 5, h = new Uint8Array(1024), put = (x: string | Uint8Array, o: number): void => h.set(typeof x === "string" ? e.encode(x) : x, o);
			put("pax", 0); put("0000644", 100); put(n.toString(8).padStart(11, "0"), 124); put("x", 156); put("ustar", 257);
			put(`${n} ${key}=`, 512); put(value, 512 + n - 1 - value.length); put("\n", 512 + n - 1);
			return h;
		};
		const root = (...more: Uint8Array[]): Uint8Array => new Uint8Array(Buffer.concat([plain.subarray(0, at), ...more, plain.subarray(at)]));
		const w = await boot({ machines: { m: { root: root(extended("SCHILY.xattr.security.capability", Uint8Array.of(1, 0, 0, 2, 0, 0x20, 0x80, 0xff)), extended("path", e.encode("etc/F\u0151tan\u00fas\u00edtv\u00e1ny"))) } } });
		assert.equal((await w.exec("m", "echo /etc/F*")).output, "/etc/F\u0151tan\u00fas\u00edtv\u00e1ny\n");
		await assert.rejects(boot({ machines: { m: { root: root(extended("path", Uint8Array.of(0x61, 0xe9, 0x62, 0x61, 0x62))) } } }), /isn't UTF-8: a.bab/);
	});
});

// SPDX-License-Identifier: MIT
// What every kernel has to do in the same way. Nothing here is for one system: it runs on the kernel in REKERNEL_KERNEL, a file or a folder.
//   for k in "" kernels/linux kernels/freebsd; do REKERNEL_KERNEL=$k node test/kernels.test.ts; done
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type Event, type EventOf, type Profile, Unsupported, type Watch, type World, type WorldSpec, explain, folded, loadKernel, loadSnapshot, printed, replay, text } from "../src/node.ts";
import { type Digest, snapshotDigest } from "../../machine/src/machine.ts";
import { WholeMachine, type WholeSnapshot } from "../../machine/src/whole.ts";
import { World as Core } from "../../machine/src/world.ts";
import { kernelFrom } from "../src/kernels.ts";
import { FREEBSD, OFF, PANIC, boot, burn, draw, kv, ownRoot, post, state } from "./help.ts";
import { program } from "./program.ts";

const kernel = await loadKernel(), calls = (w: World): EventOf<"call">[] => w.events.filter((e) => e.type === "call"), of = <T extends Event["type"]>(w: World, t: T): EventOf<T>[] => w.events.filter((e): e is EventOf<T> => e.type === t);
/** Two machines and all that can go wrong: a server that races, on a disk that is slow, over a network that loses and doubles. */
const busy = (): WorldSpec => ({
	machines: {
		server: { files: { "/bin/kv": kv }, run: "kv /data/log", disk: true, env: { GOMAXPROCS: "4" }, faults: { interrupt: { every: "2ms", upTo: "1ms" }, disk: { jitter: "100us", slow: { chance: 0.05, upTo: "5ms" } } } },
		client: { run: "i=0; while i=$((i + 1)); do ping -c 1 -i 0.01 server > /dev/null && echo pong $i; echo $i >> /tmp/log; done", faults: { interrupt: { every: "5ms", upTo: "1ms" } } },
	},
	network: { latency: "150us", jitter: "300us", loss: 0.02, duplicate: 0.02, slow: { chance: 0.05, upTo: "3ms" } },
});
/** A file of 4096 times the same letter, and the command that writes /tmp/n over /data/c, straight to the disk. */
const page = (c: string, path: string): string => `dd if=/dev/zero bs=4096 count=1 2> /dev/null | tr '\\0' ${c} > ${path}`, over = "dd if=/tmp/n of=/data/c bs=4096 oflag=direct conv=notrunc 2> /dev/null";
/** A small program for the system that is under test, and its two instructions that end it with the code in x0. */
const small = (code: Record<string, (number | string)[]>, o?: Parameters<typeof program>[1]): Uint8Array => { const b = program(code, o); if (FREEBSD) b[7] = 9; return b; }, EXIT = [0xd2800008 | (FREEBSD ? 1 : 93) << 5 /* mov x8: exit */, 0xd4000001 /* svc #0 */];
const stacks = (w: World, name: string): Record<string, number> => Object.fromEntries(folded(w.profile()).split("\n").filter((l) => l.startsWith(`${name};`)).map((l) => [l.slice(name.length + 1, l.lastIndexOf(" ")), Number(l.slice(l.lastIndexOf(" ") + 1))]));
const listens = (e: Event): boolean => e.type === "call" && e.name === "listen";

describe(kernel.name ?? "rekernel's own Linux", { concurrency: 3 }, () => {
	test("a program runs, and each thing it does is told with its data", async () => {
		await using w = await boot({ machines: { m: { files: { "/etc/greeting": "hello\n" } } } });
		const r = await w.exec("m", "dd if=/etc/greeting 2> /dev/null; cat /nowhere; echo written > /tmp/a; cd /tmp; cat a; (exit 3); echo $?; sleep 0.25; kill -9 $$");
		assert.ok(r.output.startsWith("hello\n") && r.output.endsWith("written\n3\n") && r.code === 137, JSON.stringify(r));
		const c = calls(w), write = c.find((e) => e.name === "write" && e.file === "/tmp/a")!, cat = of(w, "start").find((e) => e.argv?.[1] === "/nowhere")!, dd = of(w, "start").find((e) => e.argv?.[1] === "if=/etc/greeting")!;
		assert.deepEqual([text(write.given), write.ret, write.cut, write.noData, write.error], ["written\n", 8, 0, false, undefined]);
		const read = c.find((e) => e.name === "read" && e.file === "/etc/greeting" && e.ret === 6)!;
		assert.deepEqual([text(read.got), read.pid, read.program], ["hello\n", dd.pid, dd.program]);
		assert.ok(c.some((e) => /^open/.test(e.name) && e.file === "/nowhere" && e.error === "ENOENT" && e.pid === cat.pid));
		assert.ok(c.some((e) => /^open/.test(e.name) && e.paths[0] === "a" && e.file === "/tmp/a"), "a path is resolved from the folder where the process stands");
		assert.ok(c.every((e) => e.began <= e.t && e.program && e.pid > 1 && !e.name.startsWith("call_")));
		const nap = c.find((e) => /nanosleep/.test(e.name))!; assert.ok(nap.t - nap.began >= 250e6 && nap.t - nap.began < 270e6, `${nap.t - nap.began}`);
		assert.ok(of(w, "exit").some((e) => e.code === 3 && !e.signal) && of(w, "exit").some((e) => e.signal === 9 && e.code === 137));
		assert.equal(c[0]!.os, kernel.os === "linux" ? undefined : kernel.os);
	});
	test("a profile says where a program spends its instructions, and who called", async () => {
		await using w = await boot({ machines: { m: { files: { "/bin/burn": burn } } }, watch: { profile: 2000, programs: ["/bin/burn"] } });
		assert.equal((await w.exec("m", "burn")).code, 0);
		const n = (f: string): number => Number(new RegExp(`^burn;main\\.main\\.func1;main\\.${f};main\\.leaf (\\d+)$`, "m").exec(folded(w.profile()))![1]);
		assert.ok(n("light") > 1000 && Math.abs(n("heavy") / n("light") - 3) < 0.05, `${n("heavy")} and ${n("light")}`);
	});
	test("one sample in so many instructions, and the same ones in a copy, after a snapshot, and for who begins to look later", async () => {
		const spec = { machines: { m: { files: { "/bin/burn": burn }, run: "burn" } } }, w = await boot({ ...spec, watch: { profile: 1000 } }), plain = await boot(spec);
		await w.waitFor((e) => e.type === "start" && e.program === "/bin/burn");
		const at = w.t + 1e6, end = at + 1e6, sum = (...p: Profile[]): string => { const o = new Map<string, number>(); for (const x of p.flatMap((q) => q.samples)) { const k = JSON.stringify([x.program, x.stack]); o.set(k, (o.get(k) ?? 0) + x.count); } return JSON.stringify([...o].sort()); };
		await w.run({ until: at }); await plain.run({ until: at });
		await using whole = await w.rewind(at - 1); await whole.run({ until: end });
		const before = w.profile(), copy = await (await w.snapshot()).branch(), late = await (await plain.snapshot()).branch({ watch: { profile: 1000 } });
		for (const x of [w, copy, late]) await x.run({ until: end });
		assert.ok(copy.profile().samples.reduce((n, x) => n + x.count, 0) > 300);
		if (kernel.whole) assert.equal(sum(w.profile()), sum(whole.profile()), "a run with a snapshot in it, and one without"); // on rekernel's own kernel a snapshot takes time, so that is another run
		assert.equal(sum(before, copy.profile()), sum(w.profile()));
		assert.equal(folded(late.profile()), folded(copy.profile()));
		for (const x of [w, plain, copy, late]) await x.dispose();
	});
	test("with a sample for each instruction, every one counts once, where it ran, with its callers: the same numbers on every kernel", async () => {
		const x0 = (n: number): number => (0xd2800000 | n << 5) >>> 0, fp = [0xa9bf7bfd /* stp x29, x30, [sp, #-16]! */, 0x910003fd /* mov x29, sp */], out = [0xa8c17bfd /* ldp x29, x30, [sp], #16 */, 0xd65f03c0 /* ret */];
		const tiny = small({
			_start: ["bl outer", x0(0), ...EXIT],
			outer: [...fp, x0(1000), "bl leaf", x0(500), "bl middle", ...out],
			middle: [...fp, x0(2000), "bl leaf", ...out],
			leaf: ["loop:", 0xf1000400 /* subs x0, x0, #1 */, "b.ne loop", 0xd65f03c0],
		});
		await using w = await boot({ machines: { m: { files: { "/bin/tiny": tiny } } }, watch: { profile: 1, programs: ["/bin/tiny"] } });
		assert.deepEqual(await w.exec("m", "tiny"), { code: 0, output: "" });
		const got = stacks(w, "tiny");
		// The very first instruction may begin twice: its page isn't in memory yet.
		assert.ok(got._start === 4 || got._start === 5, `${got._start}`);
		assert.deepEqual({ ...got, _start: 4 }, { _start: 4, "_start;outer": 8, "_start;outer;leaf": 2001, "_start;outer;middle": 6, "_start;outer;middle;leaf": 4001 });
	});
	test("a loop can't hide between two samples: one as long as the distance between them shows both of its halves", async () => {
		const nops = (n: number): number[] => Array(n).fill(0xd503201f), loop = small({
			_start: [0xd2800000 | 20000 << 5 /* mov x0, #20000 */], left: ["loop:", ...nops(50)],
			right: [...nops(48), 0xf1000400 /* subs x0, x0, #1 */, "b.ne loop", ...EXIT],
		});
		await using w = await boot({ machines: { m: { files: { "/bin/loop": loop } } }, watch: { profile: 100, programs: ["/bin/loop"] } });
		assert.equal((await w.exec("m", "loop")).code, 0);
		const n = (f: string): number => Number(new RegExp(`^loop;.*${f} (\\d+)$`, "m").exec(folded(w.profile()))?.[1] ?? 0), [left, right] = [n("left"), n("right")];
		assert.ok(Math.abs(left + right - 20000) < 10 && Math.abs(left - right) < 1000, `${left} and ${right}`);
	});
	test("a write that fails reaches the program", async () => {
		await using w = await boot({ machines: { m: { disk: true } } });
		await w.exec("m", "echo one > /data/a; fsync /data/a");
		await using bad = await w.branch({ faults: { m: { disk: { error: 1 } } } });
		assert.notEqual((await bad.exec("m", "echo two > /data/b; fsync /data/b")).code, 0);
		assert.ok(of(bad, "disk").some((e) => e.op === "write" && e.state === "done" && e.error === 5));
		assert.ok(calls(bad).some((e) => e.name === "fsync" && e.file === "/data/b" && e.error));
		// What failed isn't on the disk either: a write that passes by the kernel's cache, over bytes that stand there.
		await w.exec("m", `${page("o", "/data/c")}; ${page("n", "/tmp/n")}; fsync /data/c; sync`); await using direct = await w.branch({ faults: { m: { disk: { error: 1 } } } });
		assert.notEqual((await direct.exec("m", `${over} && fsync /data/c`)).code, 0); // FreeBSD tells it at the fsync()
		await using after = await direct.branch({ faults: { m: {} } }); await after.powerCut("m", { mode: "keep" });
		assert.equal((await after.exec("m", "head -c 2 /data/c")).output, "oo");
	});
	test("a lost frame is lost for the program, a partition cuts, and a corrupted frame arrives as it is", async () => {
		await using first = await boot({ seed: 2, machines: { a: {}, b: {} } });
		await first.exec("b", "true"); await first.exec("a", "ping -c 1 b"); // so that each knows the other's address: many answers at once would be more than ping can take
		await using w = await first.branch({ network: { loss: 0.2 } });
		const ping = async (x: World): Promise<number> => Number(/(\d+) packets received/.exec((await x.exec("a", "ping -c 30 -i 0.01 b")).output)![1]);
		const got = await ping(w), echo = (type: number): EventOf<"frame">[] => of(w, "frame").filter((e) => e.bytes[12] === 8 && e.bytes[13] === 0 && e.bytes[23] === 1 && e.bytes[34] === type), lost = [...echo(8), ...echo(0)].filter((e) => e.fate === "lost").length;
		assert.equal(got, echo(0).filter((e) => e.fate === "ok").length, "each answer that wasn't lost has arrived"); assert.equal(echo(0).length, echo(8).filter((e) => e.fate === "ok").length); assert.ok(lost > 2 && got < 30 && got > 3, `${lost} lost, ${got} answers`);
		await using clean = await w.branch({ network: {} }); assert.equal(await ping(clean), 30);
		await clean.partition("a", "b"); assert.equal(await ping(clean), 0); await clean.heal(); assert.equal(await ping(clean), 30);
		await using wrong = await w.branch({ seed: 5, network: { corrupt: 1 } });
		await wrong.exec("a", "ping -c 5 -i 0.01 b");
		assert.ok(of(wrong, "frame").some((e) => e.corrupt));
	});
	test("a power cut: the disk keeps what a flush covered, and the machine starts again", async () => {
		await using w = await boot({ seed: 1, machines: { m: { disk: true, run: "cat /data/a; echo started" } } });
		await w.exec("m", "echo kept > /data/a; fsync /data/a; echo $(cat /data/a) more > /tmp/gone");
		await using keep = await w.branch(); await keep.powerCut("m", { mode: "keep" });
		assert.equal((await keep.exec("m", "cat /data/a; ls /tmp/gone 2> /dev/null; true")).output, "kept\n");
		assert.deepEqual(of(keep, "output").map((e) => e.text), ["kept", "started"]);
		// A write that the disk has said is done, and no flush has covered, is there after "keep" and gone after "drop". A kernel whose fsync() doesn't flush says so.
		await using d = await w.branch(); await d.exec("m", `${page("o", "/data/c")}; ${page("n", "/tmp/n")}; fsync /data/c; sync; ${over}`); assert.equal(of(d, "disk").findLast((e) => e.state === "done")!.op, "write");
		for (const mode of ["keep", "drop"] as const) {
			await using x = await d.branch(); await x.powerCut("m", { mode });
			assert.equal((await x.exec("m", "cat /data/a 2> /dev/null; head -c 2 /data/c 2> /dev/null; true")).output, mode === "keep" ? "kept\nnn" : kernel.differs?.powerCut ? "" : "kept\noo", mode);
		}
		// A disk that lost what no flush had covered, or half of it, still mounts.
		const s = await w.snapshot();
		for (let seed = 0; seed < 6; seed++) {
			await using b = await s.branch({ seed });
			const { t } = b; await b.powerCut("m", { at: t + 1 + b.random(4e6) });
			await b.exec("m", "i=0; while [ $i -lt 40 ]; do i=$((i + 1)); echo $i > /data/x$i; done; sync; rm /data/x*").catch((e: Error) => { if (!/lost power/.test(e.message)) throw e; });
			if (!of(b, "power").length) await b.waitFor((e) => e.type === "power");
			assert.equal((await b.exec("m", "ls /data > /dev/null && echo again > /data/z && cat /data/z")).output, "again\n", `seed ${seed}`);
		}
	});
	test("a run is a function of its seed: copies, bytes, stops, watching and replay all end in the same state", async () => {
		const spec = busy(), end = async (w: World, t: number): Promise<string> => { await w.run({ until: t }); return state(w); };
		await using w = await boot({ ...spec, seed: 4 });
		await w.waitFor(listens);
		await w.exec("client", "echo one > /tmp/one; ping -c 3 -i 0.002 server; true");
		await w.powerCut("server", { at: w.t + 2_345_678 });
		await w.run({ for: "20ms" });
		const s = await w.snapshot(), n = w.events.length, t = s.t + 60e6, want = await end(w, t), rest = w.events.slice(n).map(explain).join("\n");
		await using copy = await s.branch(); assert.equal(await end(copy, t), want, "a copy"); assert.equal(copy.events.map(explain).join("\n"), rest);
		await using read = await (await loadSnapshot(s.encode(), spec)).branch({ watch: { profile: 700 } }); assert.equal(await end(read, t), want, "from bytes, and watched more");
		await using stops = await s.branch({ watch: { calls: false } }); for (let i = 1; i < 40; i++) await stops.run({ until: s.t + 1_234_567 * i }); assert.equal(await end(stops, t), want, "with stops, and watched less");
		await using other = await s.branch({ seed: 9 }); assert.notEqual(await end(other, t), want, "another seed is another run");
		const recipe = await w.recipe(); await using again = await replay(JSON.parse(JSON.stringify(recipe)), spec);
		assert.equal(await state(again), want, "a replay"); assert.equal(again.events.map(explain).join("\n"), w.events.map(explain).join("\n"));
		assert.ok(rest.length > 1000 && of(w, "frame").some((e) => e.fate === "lost") && of(w, "interrupt").length > 5 && of(w, "power").length === 1);
	});
	test("going back stands at the moment that was asked for, and goes on to the same end", async () => {
		await using w = await boot({ ...busy(), seed: 6 });
		await w.waitFor(listens); await w.run({ for: "5ms" });
		const t = w.t, was = await state(w); await w.run({ for: "15ms" });
		const end = await state(w); await using back = await w.rewind(t);
		assert.equal(await state(back), was); await back.run({ until: w.t }); assert.equal(await state(back), end);
	});
	test("run({ until }) stands at that nanosecond, in the middle of computing too", { skip: !kernel.whole && "on rekernel's own kernel a machine stands only where a program asks the kernel for something: LIMITS.md" }, async () => {
		await using w = await boot({ machines: { m: { files: { "/bin/burn": burn }, run: "while :; do burn; sleep 0.001; done" } } });
		for (let k = 0, t = w.t + 5e6; k < 40; k++) { t += 123_457; await w.run({ until: t }); assert.deepEqual([w.t, (await w.digests())["m"]!.vtime], [t, t]); }
	});
	test("a caller whose last instruction is the call is the caller, and a program that changes itself and stands far into its file keeps its names", async () => {
		const fp = [0xa9bf7bfd /* stp x29, x30, [sp, #-16]! */, 0x910003fd /* mov x29, sp */], odd = small({
			_start: [0xd280001d /* mov x29, #0 */, 0xd280001e /* mov x30, #0 */, ...fp, "bl last"], last: [...fp, "adr spot", 0xb940014b /* ldr w11, [x10] */, 0xb900014b /* str w11, [x10] */, "bl quit"], other: [0xd503201f],
			quit: [...fp, 0xd2800000 | 1000 << 5 /* mov x0, #1000 */, "loop:", "spot:", 0xf1000400 /* subs x0, x0, #1 */, "b.ne loop", 0xd2800000, ...EXIT],
		}, { pad: 0x20000, writes: true });
		await using w = await boot({ machines: { m: { files: { "/bin/odd": odd } } }, watch: { profile: 1, programs: ["/bin/odd"] } });
		assert.equal((await w.exec("m", "odd")).code, 0);
		const { _start, "_start;last": last, ...rest } = stacks(w, "odd"); assert.ok(_start === 5 || _start === 6, `${_start}`); assert.deepEqual({ last, ...rest }, { last: last === 7 ? 7 : 6 /* the write may begin twice */, "_start;last;quit": 2006 });
	});
	test("each call has its own time, its process and its thread, and only the programs that were asked for are told", async () => {
		await using w = await boot({ seed: 3, machines: { m: { files: { "/bin/kv": kv }, run: "kv /tmp/log" } }, watch: { programs: ["/bin/kv"] } });
		await w.waitFor(listens); await w.exec("m", `cat /etc/passwd > /dev/null; ${post("127.0.0.1", 8080, "/a", "b")}`); await w.run({ for: "5ms" });
		const c = calls(w); assert.ok(c.length > 30); assert.deepEqual([...new Set(c.map((e) => e.program))], ["/bin/kv"]);
		assert.equal(new Set(c.map((e) => e.pid)).size, 1, "one process"); assert.ok(new Set(c.map((e) => e.tid)).size > 1, "of several threads");
		for (const tid of new Set(c.map((e) => e.tid))) c.filter((e) => e.tid === tid && e.ret !== undefined).reduce((last, e) => { assert.ok(kernel.whole ? e.began > last && e.t > e.began : e.began >= last && e.t >= e.began, `${explain(e)} began at ${e.began}, and the one before ended at ${last}`); return e.t; }, 0);
	});
	test("a machine knows its name, and a system that isn't there yet is refused by its name", async () => {
		await using w = await boot({ machines: { apple: {}, pear: {} } });
		for (const m of ["apple", "pear"]) assert.equal((await w.exec(m, "hostname")).output, `${m}\n`);
		const json = new TextEncoder().encode('{"os":"illumos","name":"illumos","files":{}}');
		await assert.rejects(kernelFrom(async () => json, kernel), (e: Error) => e instanceof Unsupported && e.setting === "boot" && /GUESTS/.test(e.message) && /LOOKS/.test(e.message));
	});
	test("a snapshot has the processor's flags and its floating-point registers, in the middle of a computation", async () => {
		const nops = Array<number>(60).fill(0xd503201f), sums = small({
			_start: [0xd2a00000 | 8 << 5 /* mov x0, #0x80000 */, 0x92f00001 /* mov x1, #0x7fffffffffffffff */, "loop:", 0x9e670000 /* fmov d0, x0 */, 0xab010022 /* adds x2, x1, x1 */, ...nops,
				0xd53b4203 /* mrs x3, nzcv */, 0xd35cfc63 /* lsr x3, x3, #28 */, 0xf100247f /* cmp x3, #9: negative, and too large */, "b.ne bad", 0x9e660003 /* fmov x3, d0 */, 0xeb00007f /* cmp x3, x0 */, "b.ne bad", 0xf1000400 /* subs x0, x0, #1 */, "b.ne loop", ...EXIT],
			bad: [0xd2800060 /* mov x0, #3 */, ...EXIT],
		});
		await using w = await boot({ machines: { m: { files: { "/bin/sums": sums }, run: "sums; echo code $?" } }, watch: { calls: false } });
		await w.waitFor((e) => e.type === "start" && e.program === "/bin/sums"); await w.run({ for: "1ms" });
		// Copies, each in a computer that is new. The world that the snapshot is taken of goes on in its own, which still has the registers.
		for (let k = 0; k < 5; k++) { await using copy = await w.branch(); await copy.waitFor(printed("code 0")); await w.run({ for: 1_000_037 }); }
		assert.equal(of(w, "output").length, 0, "it is still at it"); await w.waitFor(printed("code 0"));
	});
	test("FreeBSD: open(), the older call, and the files of a program that was started in another root without a cd", { skip: !FREEBSD && "Linux on arm64 has no open()" }, async () => {
		const text8 = (s: string): number[] => { const b = Buffer.from(`${s}\0`.padEnd(-(-(s.length + 1) >> 2) * 4, "\0")); return Array.from({ length: b.length / 4 }, (_, i) => b.readUInt32LE(4 * i)); };
		const old = small({
			_start: ["adr path", 0xaa0a03e0 /* mov x0, x10 */, 0xd2800001, 0xd28000a8 /* mov x8, #5: open */, 0xd4000001, "adr room", 0xaa0a03e1 /* mov x1, x10 */, 0xd2800102 /* mov x2, #8 */, 0xd2800068 /* mov x8, #3: read */, 0xd4000001, 0xd2800000, ...EXIT],
			path: text8("/etc/fstab"), room: [0, 0],
		}, { writes: true });
		await using w = await boot({ machines: { m: { files: { "/bin/old": old, "/etc/fstab": "12345678" } } } });
		assert.equal((await w.exec("m", "old")).code, 0); const read = calls(w).find((e) => e.name === "read" && e.program === "/bin/old")!; assert.deepEqual([read.file, text(read.got)], ["/etc/fstab", "12345678"]);
		await w.exec("m", "mkdir -p /tmp/r/bin /tmp/r/libexec /tmp/r/lib; cp /bin/cat /tmp/r/bin; cp /libexec/ld-elf.so.1 /tmp/r/libexec; cp $(ldd -f '%p ' /bin/cat) /tmp/r/lib; echo in > /tmp/r/mine; cd /tmp; chroot r /bin/cat mine", { for: "10min" });
		assert.ok(calls(w).some((e) => e.program === "/bin/cat" && e.paths[0] === "mine" && e.file === "/mine"), calls(w).filter((e) => e.paths[0] === "mine").map(explain).join("\n"));
	});
	test("the seed reaches the kernel: its random numbers follow from it, on a machine where nothing goes wrong", async () => {
		const spec: WorldSpec = { machines: { m: {} } }, draw = async (seed: number): Promise<string> => { await using w = await boot({ ...spec, seed }); return (await w.exec("m", "dd if=/dev/urandom bs=32 count=1 2> /dev/null | od -An -tx1")).output; }, [a, b, c] = await Promise.all([draw(1), draw(1), draw(2)]);
		assert.equal(a, b); assert.notEqual(a, c); assert.equal(a!.match(/[0-9a-f]{2}/g)!.length, 32);
	});
	test("a snapshot is a thing of its own: what the machine or a copy does later isn't in it, and a run with one in it is the run without", { skip: !kernel.whole && "on rekernel's own kernel a snapshot takes time, so a run with one in it is another run" }, async () => {
		const spec: WorldSpec = { machines: { m: { disk: true, run: "i=0; while i=$((i + 1)); do echo line $i >> /data/log; fsync /data/log; echo $i > /tmp/f$((i % 50)); done", faults: { interrupt: { every: "1ms", upTo: "1ms" }, disk: { jitter: "100us", error: 0.001 } } } } };
		await using plain = await boot({ ...spec, seed: 8 }); await using w = await boot({ ...spec, seed: 8 });
		for (const x of [plain, w]) { await x.waitFor((e) => e.type === "call" && e.name === "fsync"); await x.run({ until: 300e6 }); }
		assert.equal(await state(w), await state(plain));
		// The machine that the snapshot is taken of goes on for a while, before anyone uses the snapshot.
		const own = WholeMachine.prototype.snapshot, core: WholeSnapshot[] = []; let opts: WholeMachine["opts"] | undefined;
		WholeMachine.prototype.snapshot = async function () { const s = await own.call(this); core.push(s); opts = this.opts; await this.run({ until: this.vtime + 20e6 });
			const there = new Set(s.pages), free = Array.from({ length: s.memoryBytes / 4096 }, (_, i) => i).find((i) => !there.has(i))!; this.bytes[(this.x.ram_ptr() >>> 0) + free * 4096] = 1; // and takes a page that was empty
			return s;
		};
		const s = await w.snapshot().finally(() => { WholeMachine.prototype.snapshot = own; }), now = s.t;
		assert.equal(core.length, 1); assert.equal(snapshotDigest(core[0]!), core[0]!.digest);
		await using a = await s.branch(); await a.exec("m", "echo a > /data/a; fsync /data/a; true"); await a.run({ for: "20ms" });
		assert.equal(snapshotDigest(core[0]!), core[0]!.digest, "after a copy went on");
		await using b = await s.branch(); for (const x of [plain, w, b]) await x.run({ until: now + 30e6 });
		// Whoever looks leaves no trace: the machine by itself, and with all that the library watches. And time that is skipped is that much time.
		const [seen, bare] = await Promise.all([opts!, { ...opts!, observer: undefined }].map((o) => WholeMachine.restore(core[0]!, o))); for (const m of [seen!, bare!]) await m.run({ until: m.vtime + 20e6 });
		assert.deepEqual(bare!.digest(), seen!.digest()); const at = bare!.vtime; bare!.x.skip(1_000_000n); assert.equal(bare!.vtime, at + 1_000_000); seen!.dispose(); bare!.dispose();
		const [x, y, z] = await Promise.all([plain, w, b].map((v) => v.digests())); assert.deepEqual(y, x, "with a snapshot and without"); assert.deepEqual(z, x, "a copy");
		// Equal digests say something only if nothing is left out of them: one bit of memory, of the processor or of a disk's cache makes another.
		const bit = (b: Uint8Array, at: number): Uint8Array => { const c = b.slice(); c[at]! ^= 1; return c; }, digest = async (s: WholeSnapshot): Promise<Digest> => { const m = await WholeMachine.restore(s, opts!), d = m.digest(); m.dispose(); return d; }, c = core[0]!, same = await digest(c);
		assert.notEqual((await digest({ ...c, data: bit(c.data as Uint8Array, c.data.length >> 1) })).mem, same.mem); assert.notEqual((await digest({ ...c, data: bit(c.data as Uint8Array, c.data.length - 1) })).mem, same.mem);
		for (const at of [0, 8, 64]) assert.notEqual((await digest({ ...c, cpu: bit(c.cpu, at) })).dev, same.dev, `byte ${at} of the processor`);
	});
	test("an interruption takes the time that it says from whoever runs", async () => {
		await using w = await boot({ machines: { m: { files: { "/bin/burn": burn } } } });
		await w.exec("m", "burn");
		await using v = await w.branch({ faults: { m: { interrupt: { every: "1ms", upTo: "2ms" } } } });
		const at = w.t; await w.exec("m", "burn"); await v.exec("m", "burn");
		const hits = [...of(v, "interrupt")], sum = hits.reduce((n, e) => n + e.ns, 0), more = v.t - w.t;
		// It says which program it stopped, and names no process if it was the kernel's own.
		await v.run({ for: "100ms" }); const all = of(v, "interrupt") as { pid?: number; program?: string }[]; assert.ok(all.some((e) => !e.pid) && all.some((e) => e.program === "/bin/burn"), "while nothing runs, and while burn does"); assert.ok(all.every((e) => !e.pid || e.program?.startsWith("/")), JSON.stringify(all.find((e) => e.pid && !e.program)));
		assert.ok(hits.length > 1 && hits.every((e) => e.ns > 0 && e.ns <= 2e6 && e.t >= at), `${hits.length}`);
		assert.ok(more > 0.9 * sum && more < 1.3 * sum + 1e6, `${more} ns more for ${sum}`);
	});
	test("a root file system of one's own: its programs, its files, names as they are inside it, and the disk", async () => {
		await using w = await boot({ machines: { m: { root: await ownRoot({ "etc/mine": "from the root\n" }), files: { "/etc/added": "from files\n" }, run: "cd /etc; read x < mine; echo $x", disk: true } } });
		await w.waitFor(printed("from the root"));
		const r = await w.exec("m", "read x < /etc/added; echo $x; echo kept > /data/f; read y < /data/f; echo $y");
		assert.equal(r.output, "from files\nkept\n");
		assert.ok(of(w, "call").some((e) => e.file === "/etc/mine" && e.ret! >= 0), "a file that was opened by its name in the folder");
		assert.ok(!w.events.some((e) => /\.root|\.rekernel/.test(JSON.stringify([(e as any).program, (e as any).argv]))), "nothing of rekernel's shows");
	});
	test("a machine that ends says so, and the others go on", async () => {
		await using w = await boot({ machines: { a: { run: `sleep 1; ${OFF}` }, b: {} } });
		const e = await w.waitFor((x) => x.type === "end");
		assert.ok(e.machine === "a" && e.t > 1e9);
		assert.equal((await w.exec("b", "echo here")).output, "here\n");
		await assert.rejects(w.exec("a", "true"), /a has ended \(halt/);
		await w.powerCut("a"); assert.equal((await w.exec("a", "echo back")).output, "back\n");
	});
	test("a kernel that panics ends the machine, with its words", async () => {
		await using w = await boot({ machines: { m: {} } });
		await assert.rejects(w.exec("m", PANIC), /m has ended \(panic: /);
		const e = of(w, "end")[0]!;
		assert.ok(e.kind === "panic" && e.message.length > 5, e.message);
		await w.powerCut("m"); assert.equal((await w.exec("m", "echo back")).output, "back\n");
	});
	test("what this kernel can't do is said before anything runs, with the setting and the reason", async () => {
		for (const [setting, value] of [["compare", ["/bin/kv"]]] as [string, string[]][]) {
			const spec = { machines: { m: { files: { "/bin/kv": kv } } }, watch: { [setting]: value } as Watch }, reason = kernel.lacks?.[`watch.${setting}`];
			if (!reason) { await (await boot(spec)).dispose(); continue; }
			await assert.rejects(boot(spec), (e: Error) => e instanceof Unsupported && e.setting === `watch.${setting}` && e.reason === reason && e.message.includes(kernel.name!));
			await using w = await boot({ machines: spec.machines }); await assert.rejects(w.branch({ watch: spec.watch }), Unsupported);
		}
		for (const [setting, value] of [["rules", []], ["rules", [{ call: "write", error: "EIO" }]], ["jit", true]] as const) {
			const w = boot({ machines: { m: { [setting]: value } } } as WorldSpec);
			if (kernel.whole) await assert.rejects(w, (e) => e instanceof Unsupported && e.setting === setting && e.reason === kernel.lacks![setting]); else await (await w).dispose();
		}
		assert.ok(!kernel.whole || Object.values({ ...kernel.lacks, ...kernel.differs }).every((x) => x.length > 20));
	});
	test("a machine that ended by itself ends in the replay, too, and what comes after it", async () => {
		for (const how of [OFF, PANIC]) {
			const spec: WorldSpec = { machines: { m: { run: `sleep 0.01; ${how}` } } }; await using w = await boot({ ...spec, seed: 7 });
			assert.equal((await w.run({ for: "5s" })).why, "ended");
			await using a = await replay(await w.recipe(), spec); assert.deepEqual(of(a, "end"), of(w, "end")); assert.equal(of(a, "end").length, 1);
			await w.powerCut("m"); await w.run({ for: "1ms" }); await using b = await replay(await w.recipe(), spec); assert.deepEqual(b.events, w.events);
		}
	});
	test("a snapshot in a panic changes nothing: it ends as a panic, with all of its text", { skip: !kernel.whole }, async () => {
		await using w = await boot({ machines: { m: { run: `sleep 0.01; ${PANIC}` } }, seed: 7 });
		await w.run({ for: "5s" }); const end = of(w, "end")[0]!; assert.equal(end.kind, "panic");
		for (const before of [5_000, 100_000]) {
			await using x = await w.rewind(end.t - before); const s = await x.snapshot(); await using y = await s.branch();
			for (const z of [x, y]) { await z.run({ for: "5s" }); assert.deepEqual(of(z, "end").at(-1), end); }
		}
	});
	// Bytes, a port, the address of a program's stack: what a kernel draws, and what a program goes by without knowing. If one of them is the same for all seeds, explore() tries less than it says.
	test("each seed gives other random bytes, ports and addresses: a boot, a copy, and a world that goes on", async () => {
		const spec: WorldSpec = { machines: { m: { files: { "/bin/draw": draw }, run: "exec draw" } } }, line = async (w: World): Promise<string[]> => { const n = w.events.length; await w.run({ for: "2s", stop: (e) => e.type === "output" }); return (w.events.slice(n).find((e) => e.type === "output") as EventOf<"output">).text.split(" "); };
		const fresh = async (w: World): Promise<string[]> => (await w.exec("m", "draw once")).output.trim().split(" ");
		const other = (what: string, a: string[], b: string[], which = [0, 1, 2]): void => { assert.equal(a.length, 3, what); for (const i of which) assert.notEqual(a[i], b[i], `${what}: ${["bytes", "port", "address"][i]}`); };
		const boots = []; for (const seed of [1, 2, 1]) { await using w = await boot({ ...spec, seed }); boots.push([await line(w), await fresh(w)]); }
		assert.deepEqual(boots[0], boots[2]); for (const i of [0, 1]) other("a boot", boots[0]![i]!, boots[1]![i]!);
		await using w = await boot({ ...spec, seed: 1 }); await line(w); const s = await w.snapshot(), got: Record<string, string[][]> = {};
		for (const [name, seed, how] of [["as", , "branch"], ["again", , "branch"], ["1", 1, "branch"], ["2", 2, "branch"], ["1 again", 1, "branch"], ["on 1", 1, "reseed"], ["on 2", 2, "reseed"]] as const) {
			await using x = await s.branch(seed !== undefined && how === "branch" ? { seed } : {}); if (how === "reseed") await x.reseed(seed!);
			got[name] = [await line(x), await fresh(x)];
		}
		assert.deepEqual(got.as, got.again); assert.deepEqual(got["1"], got["1 again"]);
		// The stack of the program that was running already stays where it is.
		for (const [a, b] of [["as", "1"], ["as", "2"], ["1", "2"], ["as", "on 1"], ["as", "on 2"], ["on 1", "on 2"]] as const) { other(`${a} and ${b}, a program that was there`, got[a]![0]!, got[b]![0]!, [0, 1]); other(`${a} and ${b}, a new one`, got[a]![1]!, got[b]![1]!); }
	});
	test("a snapshot whose memory is read as needed goes on like the original, also in the memory of a world that is over", async () => {
		const spec: WorldSpec = { machines: { m: { run: "while :; do echo x >> /data/x; cat /data/x > /tmp/x; done", disk: true } } }; await using w = await boot({ ...spec, seed: 5 }); await w.run({ for: `${200e6 + (kernel.whole ? 100e6 : 0)}ns` });
		const s = await w.snapshot(), got = await loadSnapshot(s.parts(), spec); assert.equal(got.digest, s.digest);
		await using a = await got.branch(); await w.run({ for: "20ms" }); await a.run({ for: "20ms" }); assert.equal(await state(a), await state(w));
		const old = await s.branch({ seed: 9 }); await old.run({ for: "5ms" }); await using b = await got.branch({ into: old }); await b.run({ for: "20ms" }); assert.equal(await state(b), await state(w));
	});
	test("a frame is there when its event says, also if its sender was interrupted", async () => {
		const start = Core.boot; let late = 0, all = 0;
		Core.boot = (async (o: Parameters<typeof start>[0]) => { const c = await start.call(Core, { ...o, onFrame: (f) => { if (f.fate === "ok") { all++; late += +(f.arrives < c.t); } o.onFrame?.(f); } }); return c; }) as typeof start;
		try {
			await using w = await boot({ seed: 41, machines: { a: {}, b: { faults: { interrupt: { every: "1ms", upTo: "2ms" } } } } });
			await w.exec("b", "true"); await w.exec("a", "ping -q -c 100 -i 0.02 b");
		} finally { Core.boot = start; }
		assert.ok(all > 190, `${all}`); assert.equal(late, 0);
	});
});

// SPDX-License-Identifier: MIT
// A copy of a world tells what the original tells: the same events with the same times in the same order, the same calls under way, the same names. It doesn't matter
// how it was made: as a branch, from bytes, by going back, or by a replay. And the original isn't told otherwise because a copy was made.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Event, Mismatch, SnapshotRefused, type Snapshot, type Watch, type World, type WorldSpec, always, explain, loadKernel, loadSnapshot, printed, replay, sometimes } from "../src/node.ts";
import { Machine } from "../../machine/src/machine.ts";
import { Observer } from "../../trace/src/observer.ts";
import { BOOT, DISK, FREEBSD, SLEEP, boot, busy, closer, guest, nap, whenUp } from "./help.ts";

const orderly = (es: Event[], what: string): void => es.forEach((e, i) => { const p = es[i - 1]; if (p && p.t > e.t) assert.fail(`${what}, #${i}: ${explain(p)} THEN ${explain(e)}`); });
/** Strict: null isn't undefined. The first difference is told, not a megabyte of both. */
const alike = (a: readonly Event[], b: readonly Event[], what: string): void => {
	for (let i = 0; i < Math.max(a.length, b.length); i++) {
		try { assert.deepStrictEqual(b[i], a[i]); } catch { assert.fail(`${what}, event ${i} of ${a.length} and ${b.length}: ${b[i] ? explain(b[i]!) : "nothing"} INSTEAD OF ${a[i] ? explain(a[i]!) : "nothing"}`); }
	}
};
const shape = (w: World): unknown => ({ t: w.t, waiting: w.waiting, unseen: w.unseen, due: w.due, violations: w.violations, found: w.found });
/** What each copy of `s` does until `t`, against what the original did after it. */
async function each(spec: WorldSpec, s: Snapshot, rest: Event[], t: number, end: unknown): Promise<void> {
	const back = await (await s.branch()).rewind(s.t);
	for (const [what, w] of [["a branch", await s.branch()], ["from bytes", await (await loadSnapshot(s.encode(), spec)).branch()], ["a branch, gone back to its start", back]] as const) {
		await w.run({ until: t });
		// Where a snapshot takes no time, the moment before it is that of the snapshot, and to get there the run is made again from its start.
		alike(rest, BOOT && w === back ? w.events.slice(-rest.length || w.events.length) : w.events, what);
		assert.deepStrictEqual(shape(w), end, what);
		await w.dispose();
	}
}

const kids = "echo go; while :; do (exit 3); sleep 0.0007 & wait; done";
/** A process that is waited for ends before the wait for it does. True, by what the kernel does. */
const first = () => always("it ended before the wait for it", { over: [] as string[] }, (e, s) => {
	if (e.type === "exit") s.over.push(`${e.machine} ${e.pid}`);
	if (e.type !== "call" || e.name !== "wait4" || !(e.ret! > 0)) return;
	return s.over.includes(`${e.machine} ${e.ret}`) || `${e.machine}: ${e.ret} was waited for and hadn't ended`;
});
const watches: [string, Watch][] = [["calls", {}], ["comparisons", closer({ compare: ["/bin/busybox"], calls: false })], ["processes", { calls: false }]];
for (const [what, watch] of watches) test(`copies of two machines, watched for ${what}`, async () => {
	const spec: WorldSpec = { machines: { a: { run: kids }, b: { run: `ping -i 0.0003 a >/dev/null & ${kids}`, faults: { interrupt: { every: "500us", upTo: "1ms" } } } }, properties: [first(), sometimes("far", { n: 0 }, (_, s) => ++s.n > 1e9)], watch };
	const w = await boot({ ...spec, seed: 3 });
	await w.run({ until: whenUp("9ms") });
	// The one that counts leaves a machine ahead of the other, by the time that its programs took to stop.
	let s!: Snapshot, at = 0, i = 0;
	do { await w.run({ for: 1_234_567 }); s = await w.snapshot(); at = w.events.length; } while (++i < 2 || (i < 9 && Math.max(...Object.values(s.core.at)) - s.t < 300_000));
	assert.ok(i < 9, "no snapshot left a machine far ahead of the other");
	await w.run({ for: BOOT ? "30ms" : "4ms" });
	orderly(w.events, "the original");
	assert.deepEqual(w.violations, []);
	assert.ok(w.events.slice(at).filter((e) => e.type === "exit").length > 2);
	await each(spec, s, w.events.slice(at), w.t, shape(w));
	const again = await replay(await w.recipe(), spec);
	alike(w.events, again.events, "a replay");
	await again.dispose();
	await w.dispose();
});

test("events are in the order of their times whatever is done, and where a run stops doesn't move them", async () => {
	const go = async (stops: boolean): Promise<Event[]> => {
		const w = await boot({ ...busy(), seed: 5, watch: closer({ compare: ["/bin/busybox"] }) });
		const to = async (t: number): Promise<void> => { if (stops) for (let i = 1; i < 12; i++) await w.run({ until: w.t + 77_777, stop: (e) => e.type === "exit" }); await w.run({ until: t }); };
		await to(whenUp(12e6)); await w.snapshot();
		await to(whenUp(16e6)); await w.powerCut("server"); await w.powerCut("client", { at: whenUp(18.5e6) });
		await to(whenUp(20e6)); await w.snapshot();
		await to(whenUp(26e6));
		const es = [...w.events];
		await w.dispose();
		return es;
	};
	const [a, b] = await Promise.all([go(false), go(true)]);
	orderly(a, "without stops");
	alike(a, b, "with stops");
});

// ---- calls under way ----------------------------------------------------------------------------------------------------------------------

const of = (run: string, o: Partial<WorldSpec> = {}): WorldSpec => ({ machines: { m: { files: { "/bin/guest": guest }, run } }, ...o });
for (const mode of ["nameless", "unread", "share", "replace"]) test(`a copy in the middle of a call: ${mode}`, async () => {
	const spec = of(`guest ${mode}; echo over`), w = await boot(spec);
	if (mode === "replace") await w.waitFor((e) => e.type === "start" && e.program === SLEEP && e.argv?.[0] === "sleep"); else await w.waitFor(printed("ready"));
	await w.run({ for: "1ms" });
	const s = await w.snapshot(), n = w.events.length;
	await w.run({ for: BOOT ? "120ms" : "40ms" });
	await each(spec, s, w.events.slice(n), w.t, shape(w));
	const calls = w.events.filter((e) => e.type === "call"), last = calls.at(-1)!;
	if (mode === "nameless") {
		const e = calls.find((e) => e.name === "openat" && e.paths[0] === "x")!;
		assert.deepStrictEqual([e.error, e.file, e.files], FREEBSD ? ["ENOTDIR", "/dev/ptmx/x", ["/dev/ptmx/x"]] : ["ENOTDIR", undefined, [undefined]]);
	}
	if (mode === "unread") {
		const e = calls.findLast((e) => e.name === "write" && e.ret === 1000)!;
		assert.deepStrictEqual([e.cut, Buffer.from(e.given[0]!).equals(guest.subarray(FREEBSD ? 32768 : 4096).subarray(0, 1000))], [0, true]);
	}
	if (mode === "share") assert.deepStrictEqual(calls.filter((e) => e.name === "write" && e.file === "/tmp/shared").map((e) => Buffer.from(e.given[0]!).toString()), ["shared"], explain(last));
	if (mode === "replace") {
		// The threads that waited are gone, and the one that started the program isn't in that call any more.
		assert.deepStrictEqual(w.waiting.filter((x) => x.program === SLEEP && x.name !== "wait4").map((x) => [x.name.replace("clock_", ""), x.pid === x.tid]), [["nanosleep", !FREEBSD /* where no thread has the number of its process */]]);
		assert.deepStrictEqual(calls.filter((e) => e.name === "execve" && (FREEBSD ? e.paths[0] !== "/bin/guest" : e.pid !== e.tid)).map((e) => e.paths), [[SLEEP]]);
	}
	await w.dispose();
});

test("a thread that was killed doesn't wait any more", async () => {
	const w = await boot(of(`sleep 9 & p=$!; ${nap(2000)}; echo ready; ${nap(5000)}; kill -9 $p; wait; echo dead; ${nap(90_000)}`));
	await w.waitFor(printed("ready"));
	await w.run({ for: "1ms" });
	assert.equal(w.waiting.filter((x) => x.name.endsWith("nanosleep")).length, 2);
	await w.waitFor(printed("dead"));
	await w.run({ for: BOOT ? "30ms" : "1ms" });
	assert.equal(w.waiting.filter((x) => x.name.endsWith("nanosleep")).length, 1);
	assert.ok(!w.events.some((e) => e.type === "call" && e.name.endsWith("nanosleep") && e.ret === undefined), "it isn't told as a call that ended");
	const copy = await w.branch();
	for (const x of [w, copy]) assert.ok(x.waiting.every((y) => y.program !== "?"));
	await copy.dispose(); await w.dispose();
});

// ---- a watch that begins late ---------------------------------------------------------------------------------------------------------------

const cwd = `mkdir -p /tmp/w; cd /tmp/w; exec 7>old; echo ready; ${nap(9000)}; echo a >&7; echo b > new; ${nap(90_000)}`;
const named = (w: World): (string | undefined)[] => w.events.flatMap((e) => (e.type === "call" && e.name === "write" && /^[ab]\n$/.test(Buffer.from(e.given[0]!).toString()) ? [e.file] : []));
test("calls watched only from a snapshot on: a name that nobody saw is missing and not wrong, `unseen` says so, and going back finds it", async () => {
	const spec = { ...of(cwd), watch: { calls: false } }, w = await boot(spec);
	await w.waitFor(printed("ready"));
	const s = await w.snapshot(), late = await s.branch({ watch: {} }), loaded = await (await loadSnapshot(s.encode(), of(cwd))).branch();
	for (const x of [late, loaded]) {
		await x.run({ for: "20ms" });
		assert.deepStrictEqual(named(x), [undefined, undefined]);
		assert.match(Object.keys(x.unseen).join(), /before this watch began/);
		const back = await x.rewind(x.t - 5e6);
		assert.deepStrictEqual(named(back), ["/tmp/w/old", "/tmp/w/new"]);
		assert.deepStrictEqual(back.unseen, {});
		// It stays so in what is made of it.
		const next = await x.branch();
		assert.match(Object.keys(next.unseen).join(), /before this watch began/);
		await back.dispose(); await next.dispose();
	}
	// A snapshot is watched as the world that it was taken of, and not as the first one was.
	const again = await (await late.snapshot()).branch();
	await again.exec("m", "true");
	assert.ok(again.events.some((e) => e.type === "call"));
	assert.equal((await w.branch()).unseen[Object.keys(late.unseen)[0]!], undefined, "nothing is missing where calls aren't watched");
	for (const x of [late, loaded, again, w]) await x.dispose();
});

// ---- the kernel's own record -----------------------------------------------------------------------------------------------------------------

test("the end of a process is told at the time that it has, also if no program runs after it", async () => {
	const w = await boot({ machines: { m: { run: `for i in 1 2 3 4 5 6; do ${FREEBSD ? "sleep 0.0$i" : "usleep $((i * 10000))"} & done; exec sleep 9`, faults: { interrupt: { every: "50us", upTo: "9us" } } } } });
	await w.run({ until: whenUp("90ms") });
	const left = new Map(w.events.flatMap((e) => (e.type === "call" && /^(exit_group|exit)$/.test(e.name) ? [[e.pid, e.t]] : []))), ends = w.events.filter((e) => e.type === "exit");
	assert.equal(ends.length, 6);
	// The kernel's work takes no time, but for an interruption that falls into it.
	assert.ok(ends.filter((e) => e.t - left.get(e.pid)! < 1000).length >= 5, ends.map((e) => e.t - left.get(e.pid)!).join());
	const quiet = await boot({ machines: { m: { run: `${nap(3000)} & exec sleep 9` } } });
	await quiet.run({ until: whenUp("12ms") });
	assert.equal(quiet.events.filter((e) => e.type === "exit").length, 1);
	await w.dispose(); await quiet.dispose();
});
test("a machine without a world, idle for two hours, with an observer that nobody asks: it hears of the end all the same", async () => {
	const k = await loadKernel(), ends: string[] = [], o = new Observer({ recorder: k.recorder, classes: [], onProcess: (e) => { if (e.what === "exit") ends.push(`${e.path} ${e.tgid} at ${Math.round(e.t / 1e9)} s`); } });
	const m = await Machine.boot({ image: { kernel: k.module as WebAssembly.Module, kernelId: k.id, hash: k.hash as WebAssembly.Module, exact: true }, seed: 1, observer: o });
	await m.run({ until: 5e9, console: /# $/ });
	ends.length = 0;
	m.input("sleep 7200\n");
	m.consoleMark();
	await m.run({ until: 8000e9, console: /# $/ });
	assert.ok(m.stats.telBytes > 1 << 20, `only ${m.stats.telBytes} bytes, so this tests nothing`);
	assert.deepEqual([o.missed, ends.filter((x) => / at 7200 s$/.test(x)).length], [0, 1]);
	await m.dispose();
});
test("an observer of a copy still knows which program started one that runs, if the first has ended", async () => {
	const k = await loadKernel(), image = { kernel: k.module as WebAssembly.Module, kernelId: k.id, hash: k.hash as WebAssembly.Module, exact: true }, watch = { recorder: k.recorder, classes: [] };
	const o = new Observer(watch), m = await Machine.boot({ image, seed: 1, observer: o });
	await m.run({ until: 5e9, console: /# $/ });
	m.input("sh -c 'sleep 60 & echo child $! of $$, over'\n");
	m.consoleMark();
	await m.run({ until: 9e9, console: /, over\s+# $/ });
	const [, child, first] = /child (\d+) of (\d+), over/.exec(m.console)!.map(Number) as [number, number, number], path = o.program(first);
	assert.ok(path && o.parent(child) === first, `${child} of ${o.parent(child)}, and ${first} is ${path}`);
	// What a copy is told of the two. The first has ended, or this tests nothing.
	assert.deepEqual(o.known().procs.flatMap((p) => (p.tgid === first ? [["first", p.path, p.dead]] : p.tgid === child ? [["child", p.parent, p.dead]] : [])).sort(), [["child", first, undefined], ["first", path, true]]);
	await m.dispose();
});
test("a machine that is idle for long: nothing of the kernel's record is lost", async () => {
	const w = await boot({ ...of(`${nap(3e6)}; (exit 7); echo over; sleep 9`), });
	const busy = await boot({ machines: { m: { run: `${nap(3e6)}; (exit 7); echo over; sleep 9`, faults: { interrupt: { every: "100us", upTo: "50us" } } } } });
	for (const x of [w, busy]) {
		await x.waitFor(printed("over"), { for: "9s" });
		assert.deepEqual(x.unseen, {});
		assert.equal(x.events.filter((e) => e.type === "exit" && e.code === 7).length, 1);
		await x.dispose();
	}
});

// ---- snapshots that aren't to be had ----------------------------------------------------------------------------------------------------------

test("a snapshot can be taken at any moment of a start", async () => {
	for (const seed of [1, 2]) {
		const w = await boot({ ...busy(), seed }), one = await boot({ ...of("echo ready; sleep 9", { properties: [always("breaks", {}, (e) => (e.type === "output" ? "it printed" : true))] }), seed });
		for (let i = 0; i < 12; i++) for (const x of [w, one]) { await x.run({ for: Math.round((150_000 + 11_111 * i) * (1 + BOOT / 2.2e6)) }); await x.snapshot(); }
		assert.equal(one.violations.length, 1);
		await w.dispose(); await one.dispose();
	}
});
test("a snapshot that was refused is part of the run: it takes time, and a replay asks again", async () => {
	const spec: WorldSpec = { machines: { m: { disk: true } } }, up = await boot(spec);
	await up.exec("m", "true");
	// A program that waits for a disk can't be stopped.
	const w = await up.branch({ faults: { m: { disk: { slow: { chance: 1, upTo: "1000s" } } } } });
	await assert.rejects(w.exec("m", `dd if=${DISK} of=/dev/null bs=4k count=1 skip=9 iflag=direct`, { for: "50ms" }), /hasn't finished/);
	const t = w.t;
	await assert.rejects(w.snapshot(), (e: Error) => e instanceof SnapshotRefused && /did not park/.test(e.message));
	assert.ok(w.t > t);
	await w.run({ for: "5ms" });
	const recipe = await w.recipe(), again = await replay(JSON.parse(JSON.stringify(recipe)), spec);
	assert.equal(await again.digest(), recipe.digest);
	const steps = (recipe.steps as { do: string; at: number; insns: number }[]).map((s) => (s.do === "snapshot" ? { at: s.at, insns: s.insns, do: s.do } : s));
	await assert.rejects(replay({ ...recipe, steps }, spec), (e: Error) => e instanceof Mismatch && /snapshot .* wasn't refused then/.test(e.message));
	await again.dispose(); await w.dispose();
});

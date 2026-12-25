// SPDX-License-Identifier: MIT
// Going back, copies of a property's state, waiting, what can't be seen, explore() and the commands.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { type Event, NotReached, type Recipe, Violated, always, explore, loadSnapshot, printed, replay, seeWrites, unflushed, writes, written } from "../src/node.ts";
import { BOOT, FREEBSD, OFF, TRUE, boot, busy, one, state, whenUp } from "./help.ts";

const quick = { machines: { m: { run: "echo up; while read x; do echo $x; done" } } };

test("a machine that ended by itself, alone in its world, ends in the replay, too, and what comes after it is the same", async () => {
	const spec = { machines: { m: { run: `sleep 0.01; ${OFF}` } } }, w = await boot({ ...spec, seed: 7 });
	assert.equal((await w.run({ for: "5s" })).why, "ended");
	const a = await replay(await w.recipe(), spec); assert.deepEqual(a.events, w.events); assert.equal(a.events.at(-1)!.type, "end");
	await w.powerCut("m"); await w.run({ for: "5ms" });
	const b = await replay(await w.recipe(), spec); assert.deepEqual(b.events, w.events);
	for (const x of [w, a, b]) await x.dispose();
});

describe("rewind", { concurrency: 3 }, () => {
	for (const [name, spec] of [["one machine", one()], ["two machines", busy()]] as const) test(`into the past of a branch, of a loaded snapshot, and the middle of an exec: ${name}`, async () => {
		const m = name === "one machine" ? "m" : "server", w = await boot({ ...spec, seed: 11 }), was: [number, string][] = [];
		const at = async (t: number): Promise<void> => { await w.run({ until: t }); was.push([w.t, await state(w)]); };
		await at(2e6); await at(whenUp(8e6));
		const s = await w.snapshot(), b = await s.branch({ seed: "b", faults: { [m]: { interrupt: { every: "500us", upTo: "1ms" } } }, ...(m === "m" ? {} : { network: { loss: 0.1 } }) });
		await b.run({ for: "3ms" });
		was.push([b.t, await state(b)]);
		// The command is given, and this moment is before its end.
		const done = b.exec(m, "sleep 0.004; echo x > /data/x; sync; flaky.test; true"), n = b.t;
		await done;
		const end = b.t, whole = await state(b), loaded = await (await loadSnapshot((await b.snapshot()).encode(), spec)).branch();
		await loaded.run({ for: "2ms" });
		for (const v of [b, loaded]) for (const [t, x] of was) assert.equal(await state(await v.rewind(t)), x, `at ${t}`);
		const mid = await loaded.rewind(n + 2e6), again = await b.rewind(n + 2e6);
		assert.equal(await state(mid), await state(again));
		assert.equal(await state(await replay(JSON.parse(JSON.stringify(await mid.recipe())), spec)), await state(mid), "the recipe of a moment inside a command");
		await mid.run({ until: end });
		assert.equal(await state(mid), whole, "from inside the command it goes on to the same end");
	});
	for (const [name, spec] of [["one machine", one()], ["two machines", busy()]] as const) test(`it never stands after the moment that was asked for: ${name}`, async () => {
		const m = name === "one machine" ? "m" : "server", w = await boot({ ...spec, seed: 6 });
		await w.run({ until: whenUp("9ms") }); await w.snapshot(); await w.powerCut(m); await w.exec(m, "flaky.test; true");
		let x = 5;
		for (let i = 0; i < 12; i++) {
			const t = (x = (x * 48271) % 2147483647) % w.t, b = await w.rewind(t), back = [b.t, await state(b)];
			assert.ok(b.t <= t && b.t > t - 5e6, `${b.t} for ${t}`);
			assert.ok(b.events.every((e) => e.t <= t));
			const again = await w.rewind(b.t);
			assert.deepEqual([again.t, await state(again)], back, "and back to where it stands");
			await b.dispose(); await again.dispose();
		}
	});
	for (const [name, spec] of [["one machine", one()], ["two machines", busy()]] as const) test(`reseed() gives a moment in the past other futures, which replay: ${name}`, async () => {
		const m = name === "one machine" ? "m" : "server", w = await boot({ ...spec, seed: 5 });
		await w.run({ until: whenUp("15ms") });
		const go = async (seed?: number) => { const b = await w.rewind(whenUp("8ms")), at = await state(b); if (seed !== undefined) await b.reseed(seed); const n = b.random(1e9); await b.exec(m, "flaky.test; true"); await b.run({ until: whenUp("15ms") }); return { b, at, n, end: await state(b) }; };
		const [a, b, c, d] = [await go(), await go(1), await go(1), await go(2)];
		assert.equal(new Set([a.at, b.at, c.at, d.at]).size, 1, "the same moment");
		assert.deepEqual([c.end, c.n], [b.end, b.n]);
		assert.equal(new Set([a.end, b.end, d.end]).size, 3); assert.equal(new Set([a.n, b.n, d.n]).size, 3);
		assert.equal(await state(await replay(JSON.parse(JSON.stringify(await b.b.recipe())), spec)), b.end);
		const s = await (await b.b.snapshot()).branch(); await s.run({ for: "2ms" }); await b.b.run({ until: s.t });
		assert.equal(await state(s), await state(b.b));
		assert.equal(await state(await s.rewind(b.b.t - 1e6)), await state(await b.b.rewind(b.b.t - 1e6)));
	});
	test("a rewound world, asked for new luck, goes another way", async () => {
		const w = await boot({ machines: { m: {} }, seed: 1 });
		await w.run({ for: "20ms" });
		const back = await w.rewind(w.t - 1e6), roll = "od -An -N8 -tx1 /dev/urandom";
		const s = await back.snapshot(), [a, b, c] = await Promise.all([await s.branch(), await s.branch({ seed: 2 }), await s.branch({ seed: 3 })].map((x) => x.exec("m", roll)));
		assert.equal((await back.exec("m", roll)).output, a!.output);
		assert.equal(new Set([a!.output, b!.output, c!.output]).size, 3);
	});
});

describe("properties", { concurrency: 4 }, () => {
	test("a state of any plain data is copied for each branch, in memory and through encode()", async () => {
		const start = { n: 0, big: 1n, bytes: new Uint8Array([1, 2]), list: [{ a: null as string | null }], none: undefined as string | undefined };
		const seen: string[] = [], look = (s: typeof start): string => JSON.stringify([s.n, String(s.big), [...s.bytes], s.list, s.none ?? null]);
		const p = always("p", start, (e, s) => { if (e.type !== "output") return; s.n++; s.big *= 2n; s.bytes[0]!++; s.list.push({ a: e.text }); s.none = e.text; seen.push(look(s)); return true; });
		const spec = { machines: { m: { run: "while sleep 0.005; do i=$((i + 1)); echo $i; done" } }, properties: [p] }, w = await boot(spec);
		await w.waitFor(printed("2"));
		const s = await w.snapshot(), bytes = s.encode();
		const next = async (x: { waitFor: typeof w.waitFor }): Promise<string> => { seen.length = 0; await x.waitFor(printed("4")); return seen.join(); };
		const a = await next(await s.branch()), b = await next(await (await loadSnapshot(bytes, spec)).branch()), c = await next(w);
		assert.match(a, /^\[3,"8",\[4,2\],\[\{"a":null\},\{"a":"1"\},\{"a":"2"\},\{"a":"3"\}\],"3"\]/);
		assert.deepEqual([b, c], [a, a]);
		assert.equal(look(start), look({ n: 0, big: 1n, bytes: new Uint8Array([1, 2]), list: [{ a: null }], none: undefined }), "the first state isn't changed");
	});
	test("a branch of a world with a broken property still has it, and run() reports it once", async () => {
		const w = await boot({ ...quick, properties: [always("quiet", {}, (e) => (e.type === "output" ? e.text : undefined))] });
		assert.equal((await w.run({ for: "1s" })).why, "violation");
		const b = await w.branch(), c = await (await loadSnapshot((await w.snapshot()).encode(), { ...quick, properties: [always("quiet", {}, () => true)] })).branch({ seed: 2 });
		for (const x of [w, b, c]) { assert.deepEqual(x.violations.map((v) => v.message), ["up"]); assert.equal((await x.run({ for: "1ms" })).why, "time"); }
	});
	test("a state that can't be copied is refused at the boot, or at the snapshot", async () => {
		class C { x = 1; }
		for (const [x, want] of [[new Map(), /a Map/], [new Set(), /a Set/], [new Date(), /a Date/], [() => 1, /a function/], [new C(), /a C/]] as const) await assert.rejects(boot({ ...quick, properties: [always("p", { deep: [x] }, () => true)] }), want);
		const w = await boot({ ...quick, properties: [always("later", {} as { m?: unknown }, (e, s) => { if (e.type === "output") { s.m = new Map(); return true; } })] });
		await w.waitFor(printed("up"));
		await assert.rejects(w.snapshot(), /"later".*a Map/);
	});
	test("each counts what it judged, and what no event shows is counted", async () => {
		const w = await boot({ machines: { m: { disk: true } }, properties: [always("a", {}, (e) => (e.type === "output" ? true : undefined)), always("b", {}, () => undefined)] });
		await w.exec("m", "echo x > /tmp/a; echo hi > /dev/console; cp /tmp/a /tmp/b");
		assert.equal(w.judged.b, 0);
		assert.ok(w.judged.a! >= 0);
		assert.deepEqual(Object.keys(w.unseen), [FREEBSD ? "/bin/cp: data moved by copy_file_range" : "/bin/busybox: data moved by sendfile"]);
	});
	test("writes(): a write is safe once a flush that began after it has succeeded", async () => {
		const p = always("log", writes(), (e, s) => { seeWrites(s, e); });
		let now = p.start;
		const w = await boot({ machines: { m: { disk: true } }, properties: [{ ...p, check: (e: Event, s: typeof now) => { now = s; return p.check(e, s); } }] });
		const open = (f = "/data/log"): string[] => unflushed(now, "m", f).map((x) => x.text);
		await w.exec("m", "echo a >> /data/log; echo b >> /data/log"); assert.deepEqual(open(), ["a\n", "b\n"]);
		await w.exec("m", "fsync /data/log; echo c >> /data/log"); assert.deepEqual(open(), ["c\n"]);
		await w.exec("m", "mv /data/log /data/log2"); assert.deepEqual([open(), open("/data/log2")], [[], ["a\n", "b\n", "c\n"]], "a power cut could bring back the old name");
		await w.exec("m", "sync; dd if=/dev/zero of=/data/d bs=4 count=1 conv=fsync oflag=sync 2> /dev/null"); assert.deepEqual([open("/data/log2"), open("/data/d")], [[], []]);
		assert.equal(written(now, "m", "/data/log2").length, 3);
		await w.exec("m", "echo d >> /data/log2"); await w.powerCut("m"); await w.run({ for: 1e6 + 2 * BOOT });
		assert.deepEqual(open("/data/log2"), []);
		const bad = await w.branch({ faults: { m: { disk: { error: 1 } } } });
		await bad.run({ for: "20ms" });
		await bad.exec("m", "echo e > /data/e; fsync /data/e; fsync /data/e", { for: "5min" });
		const e = written(now, "m", "/data/e");
		assert.ok(e.length === 0 || (e[0]!.failed && !e[0]!.flushed), "a failed flush makes nothing safe, and neither does the next one");
	});
});

describe("waiting", { concurrency: 4 }, () => {
	test("waitFor() answers with the event, or throws what that means", async () => {
		const w = await boot({ machines: { m: { run: `echo one; sleep 1; echo two; sleep 1; ${OFF}` } }, properties: [always("no two", {}, (e) => (e.type === "output" ? (e.text === "two" ? "it said two" : true) : undefined))] });
		const e = await w.waitFor(printed(/^o/));
		assert.ok(e.type === "output" && e.text === "one");
		await assert.rejects(w.waitFor(printed("three"), { for: "10ms" }), (x) => x instanceof NotReached && /within 10\.0/.test(x.message));
		await assert.rejects(w.waitFor(printed("three"), { for: "10ms", orFail: "no three" }), (x: Error) => !(x instanceof NotReached) && /^no three \(/.test(x.message));
		await assert.rejects(w.waitFor(printed("three")), Violated);
		await assert.rejects(w.waitFor(printed("three")), (x) => x instanceof NotReached && /ended/.test(x.message));
	});
});

describe("explore", { concurrency: 3 }, () => {
	const file = (text: string): URL => { const f = join(mkdtempSync(join(tmpdir(), "rekernel-")), "s.ts"); writeFileSync(f, text.replace('"rekernel"', JSON.stringify(fileURLToPath(new URL("../src/node.ts", import.meta.url))))); return new URL(`file://${f}`); };
	const dice = (body: string, props = ""): URL => file(`import { always, printed, defineScenario, sometimes } from "rekernel";
export default defineScenario({ machines: { m: {} }, properties: [${props}], async test(w) { const n = w.random(6); ${body} } });`);
	test("three results, and the report says why", async () => {
		const r = await explore(dice(`if (n === 0) throw new Error("rolled 0"); if (n === 1) await w.waitFor(printed("never"), { for: "1ms" });`), { seeds: 24 });
		assert.equal(r.result, "failed");
		assert.ok(r.passed && r.failed.length && r.inconclusive.length && r.passed + r.failed.length + r.inconclusive.length === 24);
		assert.ok(r.failed.every((x) => x.message === "rolled 0" && x.recipe) && r.inconclusive.every((x) => /within/.test(x.message!)));
		assert.match(r.why.join("\n"), /runs? failed: rolled 0 \(seed \d+\)\n\d+ runs? inconclusive: waited in vain/);
		const only = await explore(dice(`if (n === 1) await w.waitFor(printed("never"), { for: "1ms" });`), { seeds: 24 });
		assert.equal(only.result, "inconclusive");
		assert.equal((await explore(dice(`if (n === 1) await w.waitFor(printed("never"), { for: "1ms" });`), { seeds: 24, tolerate: only.inconclusive.length })).result, "passed");
	});
	test("a property that judged nothing, a `sometimes` that never happened, no seeds and a dead machine are no pass", async () => {
		const idle = await explore(dice("", `always("idle", {}, () => undefined)`), { seeds: 3 });
		assert.ok(idle.result === "inconclusive" && idle.inconclusive.length === 3 && idle.inconclusive[0]!.property === "idle");
		const never = await explore(dice("", `sometimes("snow", {}, () => false)`), { seeds: 3 });
		assert.deepEqual([never.result, never.never, never.why], ["inconclusive", ["snow"], ["never happened: snow"]]);
		assert.equal((await explore(dice(""), { seeds: [] })).result, "inconclusive");
		const off = await explore(dice(`await w.exec("m", "${OFF}")`), { seeds: 2 });
		assert.equal(off.result, "failed");
	});
	test("a broken property outweighs what the test throws after it, and one run is one failure", async () => {
		const r = await explore(dice(`await w.exec("m", "${TRUE}"); throw new Error("later")`, `always("true never starts", {}, (e) => (e.type === "start" && e.argv?.[0] === "${TRUE}" ? "it did" : undefined))`), { seeds: 2 });
		assert.ok(r.failed.length === 2 && r.failed.every((x) => x.property === "true never starts" && x.message === "it did"));
	});
	test("with maxFailures, the report has the lowest seeds, with any number of threads", async () => {
		const u = dice(`await w.exec("m", "sleep " + (n * 0.04)); if (n < 2) throw new Error("rolled " + n);`), all = await explore(u, { seeds: 30 });
		assert.ok(all.failed.length > 3);
		for (const workers of [1, 3, 8]) {
			const r = await explore(u, { seeds: 30, maxFailures: 2, workers });
			assert.deepEqual(r.failed.map((x) => x.seed), all.failed.slice(0, 2).map((x) => x.seed), `${workers} threads`);
			assert.equal(r.runs, Number(r.failed[1]!.seed));
		}
	});
	test("a run that hangs its thread is inconclusive, and the others go on", async () => {
		const r = await explore(dice("if (n === 0) for (;;);"), { seeds: 12, workers: 4, stallMs: BOOT ? 30_000 : 10_000 });
		assert.ok(r.inconclusive.length > 0 && r.inconclusive.length < 6 && r.passed === 12 - r.inconclusive.length && /nothing heard/.test(r.inconclusive[0]!.message!));
	});
	test("an error in the file or in setup ends it, with that error", async () => {
		await assert.rejects(explore(file(`import { always, defineScenario } from "rekernel"; export default defineScenario({ machines: { m: {} }, properties: [always("nothing starts", {}, (e) => (e.type === "start" ? "it did" : undefined))], async setup(w) { await w.exec("m", "true"); }, async test() {} });`), { seeds: 2 }), /nothing starts: it did, .* before any seed/);
		await assert.rejects(explore(file("export default 1;"), { seeds: 2 }), /no scenario/);
		await assert.rejects(explore(file(`import { defineScenario } from "rekernel"; export default defineScenario({ machines: { m: {} }, setup() { throw new Error("set up badly"); }, async test() {} });`), { seeds: 2 }), /set up badly/);
	});
	test("the commands: explore, show, and a recipe through a file", async () => {
		const cli = (...a: string[]): Promise<{ code: number; out: string; said: string }> => new Promise((ok) => execFile(process.execPath, [fileURLToPath(new URL("../src/cli.ts", import.meta.url)), ...a], { maxBuffer: 1e8 }, (e, out, err) => ok({ code: e ? Number(e.code) : 0, out: out + err, said: out })));
		const f = fileURLToPath(dice(`await w.exec("m", "echo hello > /tmp/x"); if (n === 0) throw new Error("rolled 0");`)), rec = `${f}.json`;
		const r = await cli("explore", f, "--seeds", "1-12", "--json"), report = JSON.parse(r.said), bad = report.failed[0].seed;
		assert.equal(r.code, 1);
		const seen = await cli("show", f, bad, "--type", "call,exit", "--save", rec);
		assert.ok(seen.code === 1 && /write\(\/tmp\/x, "hello\\n"\) = 6/.test(seen.out) && /rolled 0/.test(seen.out), seen.out);
		assert.deepEqual(JSON.parse(readFileSync(rec, "utf8")) as Recipe, report.failed[0].recipe);
		const again = await cli("show", f, rec, "--type", "call,exit");
		assert.ok(again.code === 0 && again.out.trim().endsWith(seen.out.split("\n\n")[0]!.trim().split("\n").slice(-5).join("\n")));
		assert.equal((await cli("explore", f, "--seeds", String([1, 2, 3, 4, 5, 6, 7, 8, 9].find((x) => !report.failed.some((y: { seed: string }) => y.seed === String(x)))) + "-" + String([1, 2, 3, 4, 5, 6, 7, 8, 9].find((x) => !report.failed.some((y: { seed: string }) => y.seed === String(x)))))).code, 0);
		assert.equal((await cli("explore", "nowhere.ts")).code, 3);
		assert.equal((await cli("dance")).code, 3);
		assert.equal((await cli("--help")).code, 0);
		// A mistake is answered in one line, not with a stack.
		for (const x of [["prepare", f, `${f}.wasm`], ["prepare", dirname(f), `${f}.wasm`], ["prepare", fileURLToPath(new URL("../../trace/wasm/recorder.wasm", import.meta.url)), `${f}.wasm`]]) { const q = await cli(...x); assert.ok(q.code === 3 && q.out.trim().split("\n").length === 1, q.out); }
	});
});


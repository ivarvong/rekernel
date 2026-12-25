// SPDX-License-Identifier: MIT
// What must never pass without a word: a run that isn't the one, a judgement that is none, a state that changed on its way, a fault that can't happen.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Mismatch, type Property, type Report, type World, type WorldSpec, always, explore, loadSnapshot, replay, defineScenario, sometimes } from "../src/node.ts";
import { flat, unflat } from "../src/state.ts";
import { TRUE, boot, whenUp } from "./help.ts";

const bad = { machines: { m: { run: "echo bad; ls -l /" } } }, any = (x: unknown): any => x;
const judge = (properties: Property[], more: object = {}): Promise<Report> => explore(defineScenario({ ...bad, properties, test: async (w) => { await w.run({ until: whenUp("8ms") }); }, ...more }), { seeds: 2 });

describe("nothing passes without a word", { concurrency: 4 }, () => {
	test("a replay under another seed, or of a recipe that was changed", async () => {
		for (let seed = 1; seed <= 8; seed++) {
			const w = await boot({ ...bad, seed });
			await w.run({ until: whenUp(7_000_000 + seed * 1000) });
			const r = JSON.parse(JSON.stringify(await w.recipe()));
			await (await replay(r, bad)).dispose();
			await assert.rejects(replay({ ...r, seed: String(seed + 100) }, bad), Mismatch);
			await assert.rejects(replay({ ...r, seed: String(seed + 100) }, bad, { until: whenUp("20ms") }), Mismatch, "also on the way to a later moment");
			await assert.rejects(replay({ ...r, t: r.t + 300_000 }, bad), Mismatch);
			await assert.rejects(replay(any({ ...r, digest: undefined }), bad), /no digest/);
			await w.dispose();
		}
	});
	test("a replay to a later moment goes on as the original does", async () => {
		const w = await boot({ ...bad, seed: 3 });
		await w.run({ until: whenUp("4ms") });
		const v = await replay(await w.recipe(), bad, { until: whenUp("9ms") });
		await w.run({ until: whenUp("9ms") });
		assert.equal(v.t, w.t);
		assert.equal(await v.digest(), await w.digest());
	});
	test("a property that answers with something else than its kind allows", async () => {
		for (const answer of [false, null, 0, 1, [], {}, Promise.resolve("bad"), Promise.resolve(true)]) {
			const r = await judge([always("nothing prints bad", {}, any((e: any) => (e.type === "output" ? answer : undefined)))]);
			assert.equal(r.result, "failed", String(answer));
			assert.match(r.failed[0]!.message!, /"nothing prints bad" answered with/);
		}
		for (const answer of ["it never came", 1, [], Promise.resolve(false)]) assert.match((await judge([sometimes("it came", {}, any(() => answer))])).why.join(), /"it came" answered with/);
		assert.equal((await judge([always("fine", {}, (e) => (e.type === "output" ? true : undefined)), sometimes("it came", {}, any((e: any) => (e.type === "output" ? true : null)))])).result, "passed");
	});
	test("a property that throws, and a test that catches it", async () => {
		const r = await judge([always("oops", {}, () => { throw new Error("no such field"); })], { test: async (w: World) => { await w.run({ until: whenUp("8ms") }).catch(() => {}); } });
		assert.equal(r.result, "failed");
		assert.match(r.failed[0]!.message!, /no such field/);
	});
	test("stop and waitFor() with a function that answers later", async () => {
		const w = await boot(bad);
		await assert.rejects(w.run({ until: whenUp("8ms"), stop: any(async () => false) }), /a promise/);
		await assert.rejects(w.waitFor(any(async () => false)), /a promise/);
		await assert.rejects(w.waitFor(any(() => "no")), /answered with "no"/);
	});
	test("a test or a setup that answers false", async () => {
		assert.match((await judge([], { test: async () => false })).why.join(), /test\(\) answered with false/);
		assert.match((await judge([], { test: async () => new Error("lost a write") })).why.join(), /lost a write/);
		await assert.rejects(judge([], { setup: async () => false }), /setup\(\) answered with false/);
		assert.equal((await judge([], { test: (w: World) => w.run({ until: whenUp("8ms") }) })).result, "passed");
	});
	test("a state that JSON would change, in a branch and in bytes", async () => {
		const shared = { n: 1 }, start = (): any => ({ min: Infinity, max: -Infinity, none: NaN, zero: -0, gone: undefined, list: [undefined, NaN, 1n << 70n, null, [], "x"], bytes: Uint8Array.of(1, 2), $n: "5", $b: [0, 1], big: { $n: "5" }, one: shared, two: [shared], ["__proto__"]: { a: 1 } });
		const state: any = { ...start() }, seen: any[] = [], spec: WorldSpec = { machines: { m: {} }, properties: [always("keeps", state, (e, s: any) => { if (e.type === "start") { s.one.n++; seen.push(structuredClone(s)); } return undefined; })] };
		state.self = state;
		const w = await boot(spec);
		await w.exec("m", TRUE);
		const n = seen.length, was = seen.at(-1), s = await w.snapshot(), loaded = await loadSnapshot(s.encode(), spec);
		for (const x of [s, loaded]) {
			const b = await x.branch();
			await b.exec("m", TRUE);
			const now = seen.at(-1);
			assert.equal(now.one.n > was.one.n && now.two[0].n, now.one.n, "one object in two places is still one");
			assert.equal(now.self, now);
			assert.deepEqual({ ...now, one: 0, two: 0, self: 0 }, { ...was, one: 0, two: 0, self: 0 });
		}
		assert.ok(n > 0 && Object.is(was.zero, -0) && was.min === Infinity && "gone" in was);
		assert.deepEqual(unflat(JSON.parse(JSON.stringify(flat({ ...start(), bytes: 0, list: [NaN] })))), { ...start(), bytes: 0, list: [NaN] });
	});
	test("a fault that can't happen, and words that mean nothing", async () => {
		const no = (spec: object, say: RegExp): Promise<void> => assert.rejects(boot(any(spec)), say);
		await no({ machines: { m: { faults: { disk: { error: 0.5 } } } } }, /machines\.m\.faults\.disk: this machine has no disk/);
		await no({ machines: { m: {} }, network: { loss: 0.5 } }, /only one machine/);
		await no({ machines: { m: { run: 5 } } }, /machines\.m\.run is a command/);
		await no({ machines: { m: { env: { A: 5 } } } }, /env\.A is a text/);
		await no({ machines: { m: { disk: "1GiB" } } }, /disk is true or the bytes/);
		await no({ machines: { m: {} }, seed: NaN }, /a seed is a number or a text, not NaN/);
		await no({ machines: { m: {} }, properties: always("x", {}, () => true) }, /properties is a list/);
		await no({ machines: { m: {} }, properties: [any(always)("x", () => true)] }, /isn't one/);
		const w = await boot({ machines: { a: {}, b: {} } });
		assert.throws(() => w.on(any("cal"), () => {}), /no events of the type "cal"/);
		await assert.rejects(w.powerCut("a", { mode: any("dropp") }), /"torn", "drop" or "keep"/);
		await assert.rejects(w.partition("a", ["b", "a"]), /no machine in both: a is/);
		await assert.rejects(w.partition("a", []), /empty/);
		await assert.rejects(any(w).reseed(), /a seed is/);
		await assert.rejects(w.exec("a", any(["ls", "-l"])), /one text/);
		await assert.rejects(w.branch({ faults: { a: { disk: { error: 1 } } } }), /has no disk/);
		assert.throws(() => w.random(1.5), /whole number/);
	});
});

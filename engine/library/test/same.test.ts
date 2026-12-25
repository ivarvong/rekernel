// SPDX-License-Identifier: MIT
// What must not change a run: watching it, stopping it, making it again, and going back into it.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Mismatch, type Watch, World, explain, loadSnapshot, replay } from "../src/node.ts";
import { boot, busy, closer, drive, one, state, whenUp } from "./help.ts";

for (const [name, spec] of [["one machine", one()], ["two machines", busy()]] as const) describe(name, { concurrency: true }, () => {
	const first = boot({ ...spec, seed: 7 }).then((w) => drive(w)), want = first.then(state), recipe = want.then(async () => JSON.stringify(await (await first).recipe()));

	test("the same seed gives the same run, and another seed another", async () => {
		assert.equal(await state(await drive(await boot({ ...spec, seed: 7 }))), await want);
		assert.notEqual(await state(await drive(await boot({ ...spec, seed: 8 }))), await want);
		const w = await first;
		assert.equal(w.events.filter((e) => e.type === "power").length, 2);
		assert.ok(w.events.some((e) => e.type === "interrupt"));
	});
	const watches: Record<string, Watch> = { "nothing": { calls: false, keep: 0 }, "calls without data": { data: 0 }, "one program": { programs: ["/bin/kv"] }, "comparisons": closer({ compare: ["/bin/kv", "/bin/flaky.test"] }), "comparisons of a shell, with repeats": closer({ compare: ["/bin/busybox"], repeats: true, calls: false }) };
	for (const [what, watch] of Object.entries(watches)) test(`watching ${what} doesn't change it`, async () => {
		const w = await drive(await boot({ ...spec, seed: 7, watch }));
		assert.equal(await state(w), await want);
		if (watch.compare) assert.ok(w.events.some((e) => e.type === "compare"));
		await w.dispose();
	});
	test("stopping it anywhere doesn't change it", async () => {
		let x = 1;
		const w = await drive(await boot({ ...spec, seed: 7 }), () => Array.from({ length: 8 }, () => (x = (x * 48271) % 2147483647) / 2147483647));
		assert.equal(await state(w), await want);
		const said = (v: World): string[] => v.events.map(explain);
		assert.deepEqual(said(w), said(await first), "the same events in the same order");
	});
	test("events come in the order of time", async () => {
		let last = 0;
		for (const e of (await first).events) { assert.ok(e.t >= last, explain(e)); last = e.t; }
	});
	test("a recipe makes the same run, through JSON", async () => {
		const r = JSON.parse(await recipe), w = await replay(r, spec);
		assert.equal(await state(w), await want);
		assert.equal(await state(await replay(r, spec, { watch: closer({ compare: ["/bin/kv"] }) })), await want);
		await assert.rejects(replay({ ...r, digest: "0" }, spec), Mismatch);
		await assert.rejects(replay({ ...r, rekernel: 0 as 1 }, spec), Mismatch);
		await assert.rejects(replay({ ...r, steps: r.steps.map((s: { insns: number }, i: number) => (i ? { ...s, insns: s.insns + 1 } : s)) }, spec), Mismatch);
		await assert.rejects(replay(r, { ...spec, machines: { ...spec.machines, extra: {} } }), Mismatch);
	});
	test("a snapshot, its copy and the original go on in the same way", async () => {
		const w = await boot({ ...spec, seed: 3 });
		await w.run({ until: whenUp("9ms") });
		const s = await w.snapshot(), copy = await loadSnapshot(s.encode(), spec), a = await s.branch(), b = await copy.branch(), c = await s.branch({ seed: 5 }), d = await copy.branch({ seed: 5 });
		assert.equal(copy.digest, s.digest);
		const x = await state(await drive(w)), y = await state(await drive(c));
		assert.equal(await state(await drive(a)), x);
		assert.equal(await state(await drive(b)), x);
		assert.equal(await state(await drive(d)), y);
		assert.notEqual(x, y);
		assert.equal(await state(await replay(await c.recipe(), spec)), y, "the recipe of a branch");
	});
	test("rewind stands where the run was", async () => {
		const w = await boot({ ...spec, seed: 4 }), was: [number, string][] = [], note = async (): Promise<void> => void was.push([w.t, await state(w)]);
		await w.run({ until: whenUp("3ms") }); await note();
		await w.exec(w.machines[0]!, "echo hello > /tmp/x; cat /tmp/x"); await note();
		await w.snapshot();
		await w.run({ for: "2ms" }); await note();
		await w.powerCut(w.machines[0]!); await w.run({ for: "4ms" }); await note();
		for (const [t, s] of was) {
			assert.equal(await state(await w.rewind(t)), s, `at ${t}`);
			assert.equal(await state(await w.rewind(t, { watch: closer({ compare: ["/bin/busybox"] }) })), s, `at ${t}, watched more closely`);
		}
		await assert.rejects(w.rewind(w.t + 1), /still to come/);
	});
});

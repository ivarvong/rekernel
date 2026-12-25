// SPDX-License-Identifier: MIT
// A program that starts itself again, has a child, jumps out of functions, and ends functions with a jump (test/known/self.c). In C, because Blood does these by way of the C library too.
import assert from "node:assert/strict";
import { test } from "node:test";
import { boot } from "../../library/src/node.ts";
import { type Span, bloodline } from "../src/index.ts";
import { bytes } from "./help.ts";

for (const every of [undefined, "7us"] as const) test(`each start is a run, each process has its own calls, and each call its own end${every ? ", with interruptions" : ""}`, async () => {
	const file = bytes("self"), blood = bloodline({ "/bin/self": { file } }), calls = ["work", "inner", "middle", "outer", "first", "second", "last", "parent", "child", "saved", "__sigsetjmp", "__setjmp"];
	const w = await boot({ machines: { m: { files: { "/bin/self": file }, ...(every ? { faults: { interrupt: { every } } } : {}) } }, watch: { layer: blood.layerFor({ cpu: 1, calls }) } });
	assert.equal((await w.exec("m", "self")).code, 0);
	// self, self a, self a b in one process, and the child of the last.
	const runs = blood.on(w).runs; assert.equal(runs.length, 4); assert.equal(new Set(runs.slice(0, 3).map((r) => r.pid)).size, 1); assert.notEqual(runs[3]!.pid, runs[2]!.pid);
	for (const [i, r] of runs.entries()) {
		assert.ok(r.to < Infinity && (i === 3 || !i || r.from >= runs[i - 1]!.to)); assert.equal(r.samples.length, r.instructions);
		const of = (fn: string): Span[] => r.spans.filter((s) => s.fn === fn), n = calls.map((c) => of(c).length);
		assert.deepEqual(n, i === 3 ? [400, 0, 0, 0, 0, 0, 0, 0, 400, 0, 0, 0] : [i === 2 ? 402 : 2, 1, 1, 1, 5, 5, 5, i === 2 ? 400 : 0, 0, 1, 1, 2], `run ${i}`); // outer() has a setjmp() of its own
		if (i === 3) continue;
		assert.deepEqual([of("saved")[0]!.result, of("__sigsetjmp")[0]!.result, of("__setjmp")[1]!.result].map((x) => x! & 0xffffffffn), [7n, 0n, 0n]); assert.equal(of("__setjmp")[1]!.depth, 2);
		// first() jumps to second(), and that one to last(), which returns for all three.
		for (const [k, f] of of("first").entries()) { const s = of("second")[k]!, l = of("last")[k]!; assert.deepEqual([f, s, l].map((x) => [x.result, x.end, x.depth]), [0, 1, 2].map((d) => [BigInt(k + 4), f.end, d])); assert.ok(f.t < s.t && s.t < l.t && l.t < l.end); }
		// inner() jumps back into outer(), so the two in between are over without a result, before outer() goes on.
		const [o, m, x, after] = [of("outer")[0]!, of("middle")[0]!, of("inner")[0]!, of("work")[1]!];
		assert.deepEqual([o.result! & 0xffffffffn, m.result, x.result, after.result, after.depth], [4n, undefined, undefined, 4n, 1]); assert.ok(m.end <= after.t && x.end <= after.t && after.end < o.end);
	}
	await w.dispose();
});

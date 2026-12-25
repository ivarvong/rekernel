// SPDX-License-Identifier: MIT
// Does a write of the allocator's ever go by unseen? After every single instruction, what Bloodline believes of Blood's lists, counters and slabs is held against the program's memory.
import assert from "node:assert/strict";
import { test } from "node:test";
import { PARTS, known } from "./help.ts";

// "ready threads" ends 800,000 instructions of a growing text that would say nothing new. "ready sizes" ends 30,000 small blocks and takes half a minute: with one seed.
for (const [seed, parts] of [[1, ["ready churn", "ready boxes", "ready large", "ready grow", "ready free", "ready end"]], [2, ["ready free", "ready many", "ready end"]], [3, ["ready boxes", "ready free", "ready end"]], [4, ["ready sizes"]]] as const) test(`every word that matters, after every instruction, with threads that are stopped anywhere: seed ${seed}`, async (t) => {
	const { blood, world, next } = await known({ seed, every: "20us" }), line = blood.on(world); let audits = 0, allocs = 0;
	for (const p of PARTS.slice(0, -1)) {
		const now = (parts as readonly string[]).includes(p);
		if (now) line.attach({ heap: true, audit: true });
		await next(p);
		if (!now) continue;
		line.detach(); const h = line.runs.at(-1)!.heap!;
		assert.deepEqual(h.astray, [], p); assert.deepEqual(h.told, h.seen, p); assert.ok(h.agrees(), p); assert.equal(h.missed, 0, p); audits += h.audits; allocs += h.told.allocs;
	}
	t.diagnostic(`${audits.toLocaleString("en-US")} instructions, ${allocs} allocations, by ${new Set(line.runs.flatMap((r) => r.heap!.blocks.tid)).size} threads`);
	assert.ok(audits > 250_000 && allocs > 1500);
	if (seed !== 4) assert.ok(new Set(line.runs.flatMap((r) => r.heap!.blocks.tid)).size > 2, "several threads allocate");
});

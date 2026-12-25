// SPDX-License-Identifier: MIT
// The heap: against a program whose allocations are known, against the program's own counters, and against a look at every word after every instruction.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Run, allocated, growth, held, peak, site, sites } from "../src/index.ts";
import { SIZES } from "../src/heap.ts";
import { PARTS, known, server, requests } from "./help.ts";

/** By the program's function that asked: "100 of 1032". */
const asked = (r: Run, want: (born: number, died: number) => boolean): Record<string, string[]> => {
	const m = new Map<string, Map<number, number>>(), b = r.heap!.blocks;
	b.size.forEach((size, i) => { if (!want(b.born[i]!, b.died[i]!)) return; const fn = [...r.stacks.walk(b.stack[i]!)].find((l) => l.fn.startsWith("known."))?.fn ?? site(r, b.stack[i]!).fn; let k = m.get(fn); if (!k) m.set(fn, (k = new Map())); k.set(size, (k.get(size) ?? 0) + 1); });
	return Object.fromEntries([...m].filter(([fn]) => fn !== "known.step").map(([fn, s]) => [fn, [...s].map(([size, n]) => `${n} of ${size}`).sort()]));
};
const holds = (r: Run, at = Infinity) => asked(r, (b, d) => b <= at && (at === Infinity ? d === Infinity : d > at));
const whole = (r: Run): void => { const h = r.heap!; assert.deepEqual(h.told, h.seen); assert.ok(h.agrees()); assert.ok(h.told.allocs > 0); assert.equal(h.missed, 0); };

test("known allocations: how many, how large, who asked, which stay", async () => {
	const { blood, world, next } = await known(), line = blood.on(world).attach({ heap: true }), t = [world.t];
	const got: Record<string, unknown>[] = [];
	for (const p of PARTS.slice(0, -1)) { await next(p); t.push(world.t); const r = line.runs[0]!; const [x, y] = t.slice(-2) as [number, number]; got.push({ all: asked(r, (b) => b > x && b <= y), stay: asked(r, (b, d) => b > x && b <= y && d > y) }); assert.equal(growth(r, x, y).reduce((n, a) => n + a.count, 0), r.heap!.blocks.born.filter((b, i) => b > x && b <= y && r.heap!.blocks.died[i]! > y).length); }
	const run = line.runs[0]!;
	assert.deepEqual(got[0], { all: { "known.keep": ["100 of 1032"] }, stay: { "known.keep": ["100 of 1032"] } });
	assert.deepEqual(got[1], { all: { "known.churn": ["1000 of 264"] }, stay: {} });
	assert.deepEqual(got[2], { all: { "known.boxes": ["1 of 4104", "500 of 16"] }, stay: { "known.boxes": ["1 of 4104", "500 of 16"] } });
	assert.deepEqual(got[3], { all: { "known.large": ["1 of 1048584"] }, stay: { "known.large": ["1 of 1048584"] } });
	const grow = allocated(run, { from: t[4]!, to: t[5]! }).reduce((n, a) => n + a.count, 0); // doubling, so few
	assert.ok(grow > 8 && grow < 40, `${grow}`);
	assert.deepEqual((got[4]!.stay as Record<string, string[]>)["known.grow"], ["1 of 32776"]);
	assert.deepEqual(got[5], { all: { "known.boxes": ["1 of 72008", "1 of 96008", "21000 of 16"] }, stay: { "known.boxes": ["1 of 72008", "9000 of 16"] } });
	assert.deepEqual((got[6]!.stay as Record<string, string[]>)["known.part"]?.sort(), ["320 of 520", "8 of 1032"]);
	assert.deepEqual(got[7]!.stay, {});
	assert.deepEqual(got[8], { all: { "known.boxes": ["1 of 72008", "1 of 80008", "10000 of 16", "9000 of 16"].filter((x) => !x.endsWith(" of 16")).concat("19000 of 16").sort(), "known.small": ["5500 of 32", "5500 of 64", "1 of 144008", "1 of 120008"].sort() }, stay: {} });
	const each = [32, 64, 72, 104, 136, 200, 264, 392, 520, 776, 1032, 1544, 2056, 3080, 4104].map((n) => `${n === 392 ? 2 : 1} of ${n}`).sort(); // the list itself is one of 392, for 15 of 24 bytes
	assert.deepEqual(SIZES, [32, 64, 72, 104, 136, 200, 264, 392, 520, 776, 1032, 1544, 2056, 3080, 4104]); // the block is this large, and the count above is of what was asked for: a wrong size here shows nowhere else unless a slab gets full
	assert.deepEqual(got[9], { all: { "known.sizes": each }, stay: { "known.sizes": each } });
	assert.deepEqual((got[10]!.all as Record<string, string[]>)["known.share"], ["5600 of 16", "8 of 5608"]); assert.deepEqual(got[10]!.stay, {});
	// What was given back in the last part: the threads' blocks and the large one. What stays: the kept ones and the boxes.
	const now = holds(run);
	assert.deepEqual([now["known.keep"], now["known.boxes"], now["known.part"], now["known.large"]], [["100 of 1032"], ["1 of 4104", "500 of 16"], undefined, undefined]);
	assert.equal(held(run).reduce((n, a) => n + a.count, 0), run.heap!.blocks.died.filter((d) => d === Infinity).length);
	assert.equal(run.heap!.unplaced(), 0); whole(run);
	// At a moment in the past, too.
	assert.deepEqual(holds(run, t[4]!)["known.large"], ["1 of 1048584"]);
	assert.equal(holds(run, t[3]!)["known.large"], undefined);
	const c = run.heap!.blocks, churned = c.size.flatMap((n, i) => (n === 264 && c.born[i]! < t[2]! ? [i] : [])); assert.equal(churned.length, 1000); // each gone as soon as the next is there: the compiler frees the old one after it has the new one
	for (const i of churned.slice(400, 420)) { assert.deepEqual(holds(run, c.born[i]!)["known.churn"], ["2 of 264"]); assert.deepEqual(holds(run, c.died[i]!)["known.churn"], ["1 of 264"]); }
	for (const at of [c.born[churned[500]!]!, c.died[churned[500]!]!, t[1]!, t[5]!]) assert.equal(held(run, at).reduce((n, a) => n + a.count, 0), c.size.filter((_, i) => c.born[i]! <= at && c.died[i]! > at).length);
	assert.ok(peak(run).bytes > 1048584 && peak(run).t > t[3]!);
	// The place that asked, as a line of the source.
	assert.ok(sites(run, allocated(run)).some((s) => s.site.file === "known.blood" && s.site.fn === "known.grow" && s.site.line! > 0));
});

// The other build says that it has one thread, and then Blood puts whole lists of 4,096 boxes aside, and takes them from there again. With musl it doesn't otherwise.
for (const own of [false, true]) test(`each address is that of the block: it holds what the program wrote there${own ? ", also with lists put aside" : ""}`, async () => {
	const { blood, world, next } = await known({ own }), line = blood.on(world).attach({ heap: true });
	for (const p of PARTS.slice(0, 6)) await next(p);
	const r = line.runs[0]!, b = r.heap!.blocks, mine = (fn: string, size: number): number[] => b.size.flatMap((s, i) => (s === size && b.died[i] === Infinity && [...r.stacks.walk(b.stack[i]!)].some((l) => l.fn === fn) ? [i] : []));
	const kept = mine("known.keep", 1032), boxes = mine("known.boxes", 16);
	assert.equal(kept.length, 100); assert.equal(boxes.length, 500 + 9000);
	kept.forEach((k, i) => assert.equal(line.memory(r, b.address[k]!, 1)[0], i & 255));
	// The last 9,000 come from lists of 12,000 that were given back.
	let wrong = 0; boxes.forEach((k, i) => { const v = new DataView(line.memory(r, b.address[k]!, 16).buffer), n = i < 500 ? i : i - 500; if (v.getUint32(0, true) !== n || v.getUint32(8, true) !== 2 * n) wrong++; });
	assert.equal(wrong, 0);
});

test("threads that take and give back each other's blocks, stopped at other places with each seed", async () => {
	for (let seed = 10; seed < 22; seed++) {
		const { blood, world, next } = await known({ seed, every: seed % 2 ? "15us" : "60us" }), line = blood.on(world).attach({ heap: true });
		for (const p of PARTS.slice(0, -1)) await next(p);
		const r = line.runs[0]!; whole(r);
		assert.equal(r.heap!.unplaced(), 0); assert.equal(r.heap!.before, 0);
		const now = holds(r);
		assert.deepEqual([now["known.keep"], now["known.boxes"], now["known.part"], now["known.large"], now["known.churn"]], [["100 of 1032"], ["1 of 4104", "500 of 16"], undefined, undefined, undefined], `seed ${seed}`);
		await world.dispose();
	}
});

test("a server, from its start and from the middle", async () => {
	const { blood, world } = await server();
	await world.exec("m", requests(5));
	const line = blood.on(world).attach({ heap: true });
	await world.exec("m", requests(25)); line.detach();
	const again = await blood.again(world, { heap: true }), [a, b] = [line.runs[0]!, again.line.runs[0]!];
	whole(a); whole(b); assert.equal(a.heap!.unplaced(), 0); assert.equal(b.heap!.unplaced(), 0); assert.equal(b.heap!.before, 0);
	// The two saw the same allocations where both looked.
	const x = a.heap!.blocks, y = b.heap!.blocks, from = y.born.findIndex((t) => t >= x.born[0]!);
	assert.equal(y.born[from], x.born[0]);
	assert.deepEqual(y.address.slice(from, from + x.size.length), x.address); assert.deepEqual(y.size.slice(from, from + x.size.length), x.size); assert.deepEqual(y.died.slice(from, from + x.size.length), x.died);
});

// SPDX-License-Identifier: MIT
// Against Blood's own profiler (0.0.22), in the same run of the same program: how many allocations and bytes, from which places, and the most that was held at once.
import assert from "node:assert/strict";
import { test } from "node:test";
import { boot } from "../../library/src/node.ts";
import { type Run, allocated, bloodline, peak } from "../src/index.ts";
import { PARTS, files, known } from "./help.ts";

const ON = "BLOOD_PROFILE_STATS_FD=7 BLOOD_PROFILE_ALLOC_SITES=1 BLOOD_PROFILE_HEAP_LIVE=1";
/** Its record (compiler/drive/profile/stats.blood) and ours. Places of the runtime's have no name there, so they are one. */
const peaks: [number, number][] = [];
function compare(r: Run, text: string, threads = false): { places: number; same: number; other: string[] } {
	const rows = text.split("\n").map((l) => l.split("\t")), [, allocs, bytes] = rows.find((l) => l[0] === "blood.profile.stats.v1")!, live = rows.find((l) => l[0] === "live_total")!;
	// A thread of the runtime's own, which looks after the thread pool, never hands in its count, so Blood's record doesn't have what it allocates.
	const all = allocated(r), theirsToo = all.filter((a) => ![...r.stacks.walk(a.stack)].some((l) => l.fn === "std.rt.pool_rescue_loop"));
	assert.ok(r.heap!.agrees()); assert.equal(r.heap!.unplaced(), 0); assert.deepEqual(all.reduce<[number, number]>(([n, b], a) => [n + a.count, b + a.bytes], [0, 0]), [r.heap!.told.allocs, r.heap!.told.bytes]);
	assert.deepEqual(theirsToo.reduce<[number, number]>(([n, b], a) => [n + a.count, b + a.bytes], [0, 0]), [Number(allocs), Number(bytes)]);
	if (!threads) assert.equal(peak(r).bytes, Number(live[3]), "the most held at once"); else peaks.push([peak(r).bytes, Number(live[3])]);
	assert.ok(!rows.some((l) => l[0] === "incomplete" || l[0] === "overflow"));
	const theirs = new Map<string, [number, number]>(), ours = new Map<string, [number, number]>(), add = (m: typeof ours, k: string, n: number, b: number): void => { const x = m.get(k) ?? [0, 0]; m.set(k, [x[0] + n, x[1] + b]); };
	for (const l of rows) if (l[0] === "site") add(theirs, l[4]!.startsWith("<") ? "the runtime" : `${l[4]!.replace(/#[0-9a-f]{12,}$/, "").replace(/^[\w-]+:/, "")} ${l[5]}`, Number(l[1]), Number(l[2]));
	// What the compiler makes to copy a value (__blood_retain ...) belongs to who wanted the copy in ours, and to nobody in theirs.
	for (const a of theirsToo) { const f = [...r.stacks.walk(a.stack)].find((l) => !l.fn.startsWith("std.rt."))!; add(ours, f.fn.startsWith("__blood_") ? "the runtime" : `${f.fn} ${f.file}:${f.line ?? "?"}`, a.count, a.bytes); }
	let same = 0; const other: string[] = [], left: [number, number] = [0, 0];
	for (const [k, v] of theirs) if (ours.get(k)?.join() === v.join()) { same++; ours.delete(k); } else { other.push(`${k}, ${v[0]} of ${v[1]} bytes`); left[0] += v[0]; left[1] += v[1]; }
	// The rest is the same allocations under another name: a line that the compiler has merged with another has none in the debug data, and what theirs calls <std.rt> has a caller in ours.
	assert.deepEqual([...ours.values()].reduce(([n, b], x) => [n + x[0], b + x[1]], [0, 0]), left);
	if (other.length) other.push("ours:", ...[...ours].map(([k, v]) => `${k}, ${v[0]} of ${v[1]} bytes`));
	return { places: theirs.size, same, other };
}
test("Blood's jq", async (t) => {
	const p = files("bjq", true), blood = bloodline({ "/bin/bjq": p }), data = JSON.stringify(Array.from({ length: 300 }, (_, i) => ({ id: i, team: ["red", "green", "blue"][i % 3], n: i * 7 })));
	const w = await boot({ machines: { m: { files: { "/bin/bjq": p.file, "/d.json": data } } }, watch: { layer: blood.layer } });
	const programs = ["group_by(.team) | map({t: .[0].team, s: (map(.n) | add)})", ".", "map(select(.id % 5 == 0) | .n * 2) | add", "[.[] | tostring | length] | sort | unique"];
	for (const q of programs) {
		const line = blood.on(w).attach({ heap: true }), { output, code } = await w.exec("m", `${ON} bjq '${q}' /d.json 7>/s >/dev/null && cat /s`); line.detach();
		assert.equal(code, 0);
		const c = compare(line.runs.at(-1)!, output);
		t.diagnostic(`${q}: ${line.runs.at(-1)!.heap!.told.allocs} allocations, ${c.same} of ${c.places} places the same${c.other.length ? `; ${c.other.join("; ")}` : ""}`);
		assert.ok(c.places - c.same <= 1, c.other.join("\n"));
	}
});
test("with threads that are stopped anywhere", async (t) => {
	for (const seed of [1, 2, 3]) {
		const { blood, world, next } = await known({ own: true, seed, every: "40us", env: `${ON} 7>/tmp/s`, watch: (b) => ({ layer: b.layerFor({ heap: true }) }) });
		for (const p of PARTS) await next(p);
		await world.exec("m", "while pidof known >/dev/null; do sleep 0.01; done");
		const { output } = await world.exec("m", "cat /tmp/s"), c = compare(blood.on(world).runs[0]!, output, true);
		t.diagnostic(`seed ${seed}: ${c.same} of ${c.places} places the same; ${c.other.join("; ")}; most held ${peaks.at(-1)!.join(" here, ")} there`);
		assert.ok(c.places - c.same <= 3, c.other.join("\n")); assert.equal(...peaks.at(-1)!);
	}
});

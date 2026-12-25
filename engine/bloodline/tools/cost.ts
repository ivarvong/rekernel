// SPDX-License-Identifier: MIT
// What looking costs, in real time on this computer: the same part of the same run, with nobody there and in every way of looking. The lowest of 15, after one that doesn't count, and of 3 where every instruction is looked at: what else the computer does only adds to it. The median is beside it.
//   BLOODLINE_PROGRAMS=... node tools/cost.ts
import { type Look, bloodline } from "../src/index.ts";
import { boot } from "../../library/src/node.ts";
import { files, requests, server } from "../test/help.ts";

const ways: [string, "none" | "no calls" | "profile" | Look | undefined][] = [
	["nobody there, system calls not reported", "no calls"], ["nobody there", "none"], ["the layer, nobody attached", undefined], ["rekernel's own profiler, 1 in 10,000", "profile"],
	["processor, 1 in 10,000", { cpu: 10_000 }], ["processor, 1 in 1,000", { cpu: 1000 }], ["processor, every instruction", { cpu: 1 }], ["calls of the server's functions", { calls: ["bench.*"] }], ["memory", { heap: true }], ["all three (1 in 1,000)", { cpu: 1000, heap: true, calls: ["bench.*"] }],
];
const data = JSON.stringify(Array.from({ length: 4000 }, (_, i) => ({ id: i, team: ["red", "green", "blue"][i % 3], n: i * 7 })));
async function once(what: "server" | "jq", how: (typeof ways)[number][1]): Promise<{ ms: number; insns: number; allocs: number }> {
	const watch = (b: ReturnType<typeof bloodline>) => (how === "none" ? {} : how === "no calls" ? { calls: false } : how === "profile" ? { profile: 10_000 } : { layer: b.layer });
	let world, blood;
	if (what === "server") { ({ world, blood } = await server(watch)); await world.exec("m", requests(3)); }
	else { const p = files("bjq"); blood = bloodline({ "/bin/bjq": p }); world = await boot({ machines: { m: { files: { "/bin/bjq": p.file, "/d.json": data } } }, watch: watch(blood) }); }
	if (typeof how === "object") blood.on(world).attach(what === "jq" && how.calls ? { ...how, calls: ["bjq.*"] } : how);
	const t0 = performance.now();
	await world.exec("m", what === "server" ? requests(60) : "bjq 'group_by(.team) | map({t: .[0].team, s: (map(.n) | add)})' /d.json");
	const ms = performance.now() - t0, r = typeof how === "object" ? blood.on(world).runs[0] : undefined;
	await world.dispose();
	return { ms, insns: r?.instructions ?? 0, allocs: r?.heap?.told.allocs ?? 0 };
}
for (const what of ["server", "jq"] as const) {
	const got = ways.map(() => [] as number[]); let insns = 0, allocs = 0;
	for (let i = 0; i < 16; i++) for (const [k, [, how]] of ways.entries()) { if (i > 3 && typeof how === "object" && how.cpu === 1) continue; const r = await once(what, how); if (i) got[k]!.push(r.ms); insns ||= r.insns; allocs ||= r.allocs; } // in turns, so that a slow moment of the computer's hits all of them
	const mid = (l: number[]): number => l.toSorted((a, b) => a - b)[l.length >> 1]!, low = (l: number[]): number => Math.min(...l), base = low(got[1]!);
	console.log(`${what === "server" ? "61 requests to the to-do server" : "bjq over 4,000 rows"}: ${insns.toLocaleString("en-US")} instructions of the program, ${allocs.toLocaleString("en-US")} allocations`);
	for (const [k, [name]] of ways.entries()) console.log(`  ${low(got[k]!).toFixed(0).padStart(6)} ms  ${(low(got[k]!) / base).toFixed(2).padStart(5)}x  ${name}   (median ${mid(got[k]!).toFixed(0)}, up to ${Math.max(...got[k]!).toFixed(0)})`);
}

// SPDX-License-Identifier: MIT
// The story of story.ts with many seeds, each three times: as it is; stopped at 12 places and not watched; and as a copy made in the middle of it, which goes on beside the original.
//   node test/many.ts [seeds, 40] [first, 1]
import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { boot } from "../../library/src/node.ts";
import { state, story, tell } from "./help.ts";

const seeds = Number(process.argv[2] ?? 40), first = Number(process.argv[3] ?? 1), share = process.argv[4];
if (!share) {
	const n = availableParallelism(), ends = new Set<string>();
	let bad = 0, asked = 0;
	const codes = await Promise.all(Array.from({ length: n }, (_, k) => new Promise<number | null>((ok) => {
		const p = spawn(process.execPath, [fileURLToPath(import.meta.url), String(seeds), String(first), `${k}/${n}`], { stdio: ["ignore", "pipe", "inherit"] });
		let s = "";
		p.stdout.on("data", (b) => (s += b));
		p.on("close", (c) => { for (const l of s.trim().split("\n").filter(Boolean)) { const [seed, end, ...wrong] = JSON.parse(l) as [number, string, ...string[]]; asked++; ends.add(end); if (wrong.length) { bad++; console.log(`seed ${seed}: ${wrong.join(", ")}`); } } ok(c); });
	})));
	console.log(`${asked} seeds from ${first} on, ${ends.size} different ends, ${bad} seeds with a difference${codes.some(Boolean) ? ", and a process failed" : ""}`);
	process.exit(bad || asked !== seeds || codes.some(Boolean) ? 1 : 0);
}
const [k, n] = share.split("/").map(Number) as [number, number];
for (let seed = first + k; seed < first + seeds; seed += n) {
	const w = await tell(await boot({ ...story(), seed })), end = await state(w), wrong: string[] = [];
	let x = seed;
	const stopped = await tell(await boot({ ...story(), seed, watch: { calls: false, keep: 0 } }), () => Array.from({ length: 12 }, () => (x = (x * 48271) % 2147483647) / 2147483647));
	if ((await state(stopped)) !== end) wrong.push("stopped and not watched, it ended otherwise");
	const copy = await w.branch();
	await copy.run({ until: w.t + 20e6 });
	await w.run({ until: w.t + 20e6 });
	if ((await state(copy)) !== (await state(w))) wrong.push("a copy went on otherwise");
	console.log(JSON.stringify([seed, end, ...wrong]));
	for (const y of [w, stopped, copy]) await y.dispose();
}
process.exit(0);

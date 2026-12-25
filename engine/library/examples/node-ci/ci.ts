// SPDX-License-Identifier: MIT
// Runs the test files of dist/ in Node, each in a copy of the started machine, on all cores.
//
//   node ci.ts                                            every file once
//   node ci.ts --seeds 200 test/settings.test.js          one file 200 times, with other pauses and random numbers each time
//   node ci.ts --clock 60                                 give a file up after 60 s of this computer's clock, and not after 600
//   node ci.ts --replay test/settings.test.js --seed 17 [--expect <digest>] [--trace /tmp/]     that run again. With --trace, every system call on a file whose path has /tmp/ in it
import { existsSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { inflateRawSync } from "node:zlib";
import { explain } from "rekernel";
import { type Result, runFile } from "./machine.ts";
import { type Index, open } from "./pack.ts";

const stop = (why: string): never => { console.error(why); process.exit(64); };
const { values: o, positionals } = parseArgs({ allowPositionals: true, args: isMainThread ? process.argv.slice(2) : [], options: { seeds: { type: "string" }, jobs: { type: "string" }, replay: { type: "string" }, seed: { type: "string" }, expect: { type: "string" }, clock: { type: "string", default: "600" }, trace: { type: "string" }, dist: { type: "string", default: "dist" } } });
const [dist, seconds]: [string, number] = isMainThread ? [o.dist!, Number(o.clock)] : workerData;
if (!(seconds >= 1)) stop("--clock is how many seconds a file may take");
if (!existsSync(join(dist, "index.json"))) stop(`There is no ${dist}/ yet: node image.ts makes it`);
const index = JSON.parse(readFileSync(join(dist, "index.json"), "utf8")) as Index;
const known = (f: string): void => { if (!index.files.includes(f)) stop(`${f} isn't a test file in ${dist}/. There are ${index.files.join(", ")}`); };
const load = () => {
	const parts = index.parts.map((_, i) => readFileSync(join(dist, `part-${i}.bin`))), at = { disk: new Map(index.disk.pieces.map((p) => [p[0], p])), memory: new Map(index.memory.pieces.map((p) => [p[0], p])) };
	return open(index, (of, n) => { const p = at[of].get(n); return p && inflateRawSync(parts[p[1]]!.subarray(p[2], p[2] + p[3])); });
};
const indent = (s: string): string => s.replace(/^/gm, "    ");

if (!isMainThread) {
	const from = await load();
	parentPort!.on("message", async ([file, seed]: [string, string?]) => parentPort!.postMessage(await runFile(from, file, seed, { seconds })));
	parentPort!.postMessage(null);
} else if (o.replay) {
	known(o.replay);
	const calls: string[] = [], r = await runFile(await load(), o.replay, o.seed, o.trace ? { seconds, watch: { keep: 0 }, look: (w) => { w.on("call", (e) => { if ((e.file ?? e.paths[0] ?? "").includes(o.trace!)) calls.push(explain(e)); }); } } : { seconds });
	if (o.trace) console.log(calls.length ? calls.join("\n") : `No system call was on a file with ${o.trace} in its path`);
	console.log(`${r.output}\n\n${r.ok ? "passed" : "FAILED"}  ${r.file}  ${r.seed === undefined ? "" : `seed ${r.seed}  `}digest ${r.digest}`);
	if (o.expect && o.expect !== r.digest) { console.log(`This is ANOTHER run: its digest isn't ${o.expect}. A digest belongs to one dist/: other code, packages or options give another`); process.exit(2); }
	if (o.expect) console.log("The same run, to the last byte of the machine's memory");
	process.exit(r.ok ? 0 : 1);
} else {
	const n = Number(o.seeds ?? 1), files = positionals.length ? positionals : index.files, todo = Array.from({ length: n }, (_, i) => files.map((f): [string, string?] => (o.seeds ? [f, String(i + 1)] : [f]))).flat(), began = performance.now(), results: Result[] = [];
	if (!(n >= 1)) stop("--seeds is how many");
	files.forEach(known);
	const jobs = Math.min(todo.length, Number(o.jobs ?? Math.min(availableParallelism(), 8)));
	if (!(jobs >= 1)) stop("--jobs is how many threads");
	await Promise.all(Array.from({ length: jobs }, () => new Promise<void>((ok, no) => {
		const w = new Worker(new URL(import.meta.url), { workerData: [dist, seconds] });
		w.on("error", no);
		w.on("message", (r: Result | null) => {
			if (r) { results.push(r); const s = r.seed === undefined ? "" : ` --seed ${r.seed}`; if (!o.seeds || !r.ok) console.log(`${r.ok ? "passed" : "FAILED"}  ${r.file}${s && `  seed ${r.seed}`}  ${r.ms} ms${r.ok ? "" : `\n${indent(r.output)}${r.late ? "" : `\n    again: node ci.ts --replay ${r.file}${s} --expect ${r.digest}`}`}`); }
			const next = todo.shift();
			if (next) w.postMessage(next); else void w.terminate().then(() => ok());
		});
	})));
	const bad = results.filter((r) => !r.ok).length;
	console.log(`\n${results.length} runs, ${results.length - bad} passed, ${bad} failed, in ${((performance.now() - began) / 1000).toFixed(1)} s on ${jobs} threads. ms are virtual time.`);
	process.exit(bad ? 1 : 0);
}

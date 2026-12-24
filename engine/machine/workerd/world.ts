// SPDX-License-Identifier: MIT
// Three machines on one network, in Node, in one Durable Object, and in a Durable Object each: is it the same world?
//   node workerd/world.ts [seeds=1-3] [n=40]        exits 1 if any digest differs, or if a planted 1 ns isn't noticed
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { build } from "./build.ts";
import type { WorldJob, WorldResult } from "./world-job.ts";

const arg = (k: string, d: string): string => process.argv.slice(2).find((a) => a.startsWith(`${k}=`))?.slice(k.length + 1) ?? d;
const root = fileURLToPath(new URL("..", import.meta.url)), g = `${root}guest/build/`;
const dir = build({ "test.cpio": `${g}test.cpio`, "data.img": `${g}data.img` }, `${root}.cache/workerd-world/`);
const { LINK, nodeOf, runWorld } = (await import(`${dir}world-job.js`)) as typeof import("./world-job.ts"), { World } = (await import(`${dir}world.js`)) as typeof import("../src/world.ts");
const W = WebAssembly as any, parts = { kernel: new W.Module(readFileSync(`${dir}unkernel.wasm`)), hash: new W.Module(readFileSync(`${dir}hash.wasm`)), data: Object.fromEntries(["test.cpio", "data.img"].map((f) => [f, new Uint8Array(readFileSync(`${g}${f}`))])) };

const store = mkdtempSync(`${tmpdir()}/world-`);
const child = spawn(process.env.WORKERD ?? "workerd", ["serve", `${dir}config.capnp`, "--socket-addr", "http=127.0.0.1:0", "--control-fd=3", "--directory-path", `storage=${store}`], { stdio: ["ignore", "inherit", "inherit", "pipe"] });
process.on("exit", () => { child.kill("SIGKILL"); rmSync(store, { recursive: true, force: true }); });
const port = await new Promise<number>((ok, no) => {
	child.on("error", no); child.on("exit", (c) => no(new Error(`workerd ended (${c})`)));
	createInterface(child.stdio[3] as any).on("line", (l) => { const e = JSON.parse(l); if (e.event === "listen" && e.socket === "http") ok(e.port); });
});
let calls = 0;
const inDO = async (job: WorldJob, place: string): Promise<WorldResult> => {
	const r: any = await (await fetch(`http://127.0.0.1:${port}/world?id=w${calls++}&place=${place}`, { method: "POST", body: JSON.stringify(job) })).json();
	if (r.error) throw new Error(r.error);
	return r;
};
const inNode = (job: WorldJob): Promise<WorldResult> => runWorld(job, Array.from({ length: job.nodes }, (_, i) => nodeOf(job, i, parts)));
const time = async (f: () => Promise<WorldResult>): Promise<{ r: WorldResult; ms: number }> => { const t = performance.now(), r = await f(); return { r: JSON.parse(JSON.stringify(r)), ms: Math.round(performance.now() - t) }; };

const [lo, hi] = arg("seeds", "1-3").split("-").map(Number) as [number, number], n = +arg("n", "40");
/** A moment after 150 ms, for this seed, at which m1 has a write that isn't flushed: 1 ns after it completed. */
async function dirty(seed: string): Promise<number> {
	const job: WorldJob = { seed, nodes: 3, n }, w = await World.boot({ seed, link: LINK, nodes: Array.from({ length: 3 }, (_, i) => nodeOf(job, i, parts)) });
	await w.run({ until: 600e6 });
	const tr = w.nodes.get("m1")!.trace;
	let at = 0;
	for (let i = 0; i < tr.n && !at; i++) { const e = tr.at(i); if (e.kind === "blkDone" && e.t > 150e6 && e.b > 0 && e.b < 1e6) at = e.t + 1; }
	await w.dispose();
	if (!at) throw new Error(`seed ${seed}: no unflushed write to lose`);
	return at;
}
let bad = 0, same = 0, of = 0;
const jobs: WorldJob[] = [];
for (let s = lo; s <= (hi ?? lo); s++) jobs.push({ seed: String(s), nodes: 3, n }, { seed: String(s), nodes: 3, n, until: 900, crash: { node: 1, at: await dirty(String(s)) } }, { seed: String(s), nodes: 3, n, snap: 200 }, { seed: String(s), nodes: 3, n, snap: 200, branch: "b" });
console.log("seed  scenario                   Node ms   one DO ms  same   a DO each ms  same   windows frames  world");
for (const job of jobs) {
	const a = await time(() => inNode(job)), b = await time(() => inDO(job, "here")), c = await time(() => inDO({ ...job, parallel: true }, "apart"));
	const eq = (x: WorldResult): boolean => JSON.stringify(x) === JSON.stringify(a.r);
	for (const x of [b, c]) { of++; if (eq(x.r) && a.r.why === (job.crash ? "time" : "stop") && (!job.crash || a.r.crashes[0]!.unflushed > 0)) same++; else bad++; }
	console.log(`${job.seed.padEnd(5)} ${(job.crash ? `power cut, ${a.r.crashes[0]?.unflushed} unflushed` : job.snap ? `snapshot at ${job.snap} ms${job.branch ? ", fork" : ""}` : "boot to end").padEnd(26)} ${String(a.ms).padStart(7)} ${String(b.ms).padStart(11)}  ${eq(b.r) ? "yes " : "NO  "} ${String(c.ms).padStart(13)}  ${eq(c.r) ? "yes " : "NO  "} ${String(a.r.windows).padStart(9)} ${String(a.r.digest.frames).padStart(6)}  ${a.r.digest.hash}${a.r.why !== "exit" ? "" : `  ended: ${a.r.why} ${a.r.exit}`}`);
}
const ref = await inNode(jobs[0]!), off = await inDO({ ...jobs[0]!, plant: { node: 1, read: 3000 } }, "apart");
const caught = JSON.stringify(ref.digest) !== JSON.stringify(off.digest);
if (!caught || !of) bad++;
console.log(`${same}/${of} worlds the same as in Node; a clock read 1 ns late in one of the objects is ${caught ? "noticed" : "NOT noticed"}`);
process.exit(bad ? 1 : 0);

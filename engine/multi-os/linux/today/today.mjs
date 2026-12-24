// SPDX-License-Identifier: MIT
// The workloads of work.sh on rekernel v0.1.0's Linux, one JSON line for each.
// Needs LINUX_DIR, the folder of build.sh, and REKERNEL_KERNEL, the kernel.wasm of the package rekernel-kernel.
//   node today/today.mjs [only=awk1,sha] [jit] [events] [seed=1] [raw]
// jit:    the emulator compiles hot guest code (the library has no such option, and always interprets)
// events: watch system calls, which is the library's default and slower. Without it, `watch: { calls: false }`
// raw:    also all lines of the console, on the error output
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const here = fileURLToPath(new URL(".", import.meta.url)), args = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, v] = a.split("="); return [k, v ?? true]; }));
for (const k of Object.keys(args)) if (!["only", "jit", "events", "seed", "raw"].includes(k)) { console.error(`unknown argument ${k}`); process.exit(2); }
const engine = process.env.REKERNEL ?? `${here}../../../`, wasm = process.env.REKERNEL_KERNEL, apks = `${process.env.LINUX_DIR ?? "/tmp/rekernel-linux"}/files/`;
const { boot, loadKernel } = await import(`${engine}library/src/node.ts`), { World: Core } = await import(`${engine}machine/src/world.ts`);

// The root: the same files as in the other machine's cpio.
const tar = `${apks}../today.tar`;
if (!existsSync(tar)) {
	const f = readdirSync(apks), pick = (re) => { const x = f.filter((n) => re.test(n)); if (x.length !== 1) throw new Error(`${re}: ${x}`); return apks + x[0]; };
	execFileSync("python3", ["-I", `${here}mktar.py`, tar, pick(/^alpine-minirootfs/), ...[/^redis-/, /^sqlite-/, /^libcrypto3-/, /^libssl3-/, /^readline-/, /^libncursesw-/, /^ncurses-terminfo-base-/].map(pick)], { stdio: ["ignore", "ignore", "inherit"] });
}
if (args.jit) { const make = Core.boot; Core.boot = (o) => make.call(Core, { ...o, nodes: o.nodes.map((n) => ({ ...n, jit: true })) }); }

const say = (x) => console.log(JSON.stringify(x)), round = (x) => Math.round(x * 1e4) / 1e4;
const load0 = performance.now(), kernel = await loadKernel(wasm), load = performance.now() - load0;
say({ name: "setup", mode: args.jit ? "jit" : "interpreter", events: !!args.events, node: process.version, kernelSha256: createHash("sha256").update(readFileSync(wasm)).digest("hex"), kernelLoadSeconds: round(load / 1000) });

const root = readFileSync(tar), work = readFileSync(`${here}../guest/work.sh`), only = typeof args.only === "string" ? args.only.replaceAll(",", " ") : "";
const t0 = performance.now();
const world = await boot({ seed: args.seed ?? 1, kernel, machines: { m: { root, files: { "/work.sh": work }, run: "sh /work.sh", ...(only ? { env: { ONLY: only } } : {}) } }, watch: args.events ? {} : { calls: false } });
const lines = [];
world.on("output", (e) => { lines.push(e); if (args.raw) console.error(e.text); });
world.on("end", (e) => { console.error(`the machine ended: ${e.message}`); process.exit(1); });

// The world stands still between two calls, so what is counted here (digest() hashes all of its memory) is in nobody's time.
let at = 0, lag = 0;
/** Runs to the next marker and answers with it, the lines before it, and when it was seen. */
async function mark() {
	const from = at;
	for (;;) {
		for (; at < lines.length; at++) if (lines[at].text.startsWith("mark ")) { const now = performance.now(), e = lines[at++]; lag = Math.max(lag, world.t - e.t); return { text: e.text.slice(5), now, t: e.t, before: lines.slice(from, at - 1).map((l) => l.text) }; }
		await world.waitFor((e) => e.type === "output" && e.text.startsWith("mark "), { for: "24h" });
	}
}
const insns = async () => (await world.digests()).m.icount;

const first = await mark();
if (first.text !== "shell") throw new Error(first.text);
say({ name: "boot", seconds: round((first.now - t0) / 1000), instructions: await insns(), virtualSeconds: first.t / 1e9, output: first.before });
let start = null, other = [];
for (;;) {
	const go = performance.now(), m = await mark();
	if (m.text === "all done") { other.push(...m.before); break; }
	const [name, what] = m.text.split(" ");
	if (what === "start") { other.push(...m.before); start = { name, i: await insns(), t: m.t }; continue; }
	if (what !== "end" || start?.name !== name) throw new Error(`a marker out of order: ${m.text}`);
	const n = (await insns()) - start.i, s = (m.now - go) / 1000;
	say({ name, seconds: round(s), instructions: n, millionPerSecond: Math.round(n / s / 1e6), virtualSeconds: (m.t - start.t) / 1e9, output: m.before });
	start = null;
}
// lag: how many guest instructions (1 ns each) past a marker the world stood at most when its time was taken.
say({ name: "other", output: other, markerLagInstructions: lag });
await world.dispose();

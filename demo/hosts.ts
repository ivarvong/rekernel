// SPDX-License-Identifier: MIT
// Tries to make a demo's runs come out differently by changing the computer around it: V8's compilers and CPU features,
// garbage collection, stacks, clocks that lie, random numbers, other programs, being frozen. About a minute with 4 cores.
//
//   node demo/hosts.ts                 the first three seeds of sqlite.ts. Ends with 0 if every host gave the same states
//   node demo/hosts.ts etcd [seed=1]   the cluster of etcd.ts
//   NODES=/path/to/node26,/other/node node demo/hosts.ts        the same with other versions of Node, too
import { type ChildProcess, spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";

const etcd = process.argv.includes("etcd"), script = fileURLToPath(new URL(etcd ? "./etcd.ts" : "./sqlite.ts", import.meta.url));
const runs = etcd ? [process.argv.find((a) => a.startsWith("seed=")) ?? "seed=1"] : ["from=1", "to=3"];
const js = (code: string): string[] => ["--import", `data:text/javascript,${encodeURIComponent(code)}`];
// Each of these is a number from the host. If one reached a machine, it would end up in its memory.
const LIES = `const r = Math.random, off = r() * 1e12; let n = 0;
	Date.now = () => Math.floor(off + (n += r() * 1e6)); performance.now = () => off + (n += r() * 1e3); process.hrtime.bigint = () => BigInt(Date.now());
	Math.random = () => (n = (n * 7 + r()) % 1); crypto.getRandomValues = (a) => a.fill(Math.floor(r() * 256));`;

interface Host { name: string; args?: string[]; node?: string; flags?: string[]; env?: Record<string, string>; meanwhile?: (p: ChildProcess) => () => void }
/** Freezes the process for a moment, again and again. */
const freeze = (p: ChildProcess) => {
	let live = true;
	const next = () => setTimeout(() => { if (!live) return; p.kill("SIGSTOP"); setTimeout(() => { p.kill("SIGCONT"); next(); }, Math.random() * 60); }, Math.random() * 60);
	next();
	return () => { live = false; };
};
const busy = () => {
	const ps = Array.from({ length: availableParallelism() }, () => spawn(process.execPath, ["-e", "for (;;);"]));
	return () => ps.forEach((p) => p.kill());
};
const hosts: Host[] = [
	{ name: "as it is" }, { name: "as it is, again" },
	{ name: "V8's baseline compiler only", flags: ["--liftoff-only"] }, { name: "V8's optimizing compiler only", flags: ["--no-liftoff"] },
	{ name: "optimized from the first call", flags: ["--wasm-tiering-budget=1"] }, { name: "everything compiled at the start", flags: ["--no-wasm-lazy-compilation"] },
	{ name: "no inlining in WebAssembly", flags: ["--no-wasm-inlining"] }, { name: "no AVX, no FMA, no BMI", flags: ["--no-enable-avx", "--no-enable-avx2", "--no-enable-fma3", "--no-enable-bmi1", "--no-enable-bmi2"] },
	{ name: "garbage collected all the time", flags: ["--gc-interval=2000"] }, { name: "a small young heap", flags: ["--max-semi-space-size=1"] },
	{ name: "V8 on one thread", flags: ["--single-threaded"] }, { name: "a small stack", flags: ["--stack-size=400"] },
	{ name: "JavaScript interpreted, not compiled", flags: ["--no-opt", "--no-sparkplug", "--no-maglev"] },
	{ name: "clocks and random numbers that lie", flags: js(LIES) }, { name: "another time zone and language", env: { TZ: "Asia/Kathmandu", LANG: "tr_TR.UTF-8", LC_ALL: "tr_TR.UTF-8" } },
	{ name: "frozen again and again", meanwhile: freeze }, { name: "every core busy", meanwhile: busy },
	...(process.env.NODES ?? "").split(",").filter(Boolean).map((node) => ({ name: node, node })),
];

function run(h: Host): Promise<string> {
	return new Promise((ok) => {
		const p = spawn(h.node ?? process.execPath, [...(h.flags ?? []), script, "run", ...runs, ...(h.args ?? [])], { env: { ...process.env, ...h.env } }), stop = h.meanwhile?.(p);
		let out = "";
		p.stdout.on("data", (d) => { out += d; });
		p.stderr.on("data", (d) => { out += d; });
		p.on("close", (code) => { stop?.(); ok(out.match(/(?<=state )\w+/g)?.join(" ") ?? `ended with ${code}: ${out.trim().split("\n").pop()}`); });
	});
}

const first = await run(hosts[0]!);
console.log(`${runs.join(" ")}, state ${first}`);
let bad = 0;
const todo = hosts.slice(1);
await Promise.all(Array.from({ length: Math.max(1, Math.min(4, availableParallelism() - 1)) }, async () => {
	for (let h; (h = todo.shift());) {
		const state = await run(h);
		if (state !== first) bad++;
		console.log(`  ${state === first ? "same     " : "DIFFERENT"}  ${h.name}${state === first ? "" : `: ${state}`}`);
	}
}));
const control = await run({ name: "", args: ["late"] });
console.log(`  ${/^[\da-f ]+$/.test(control) && control !== first ? "different, as it has to be" : "THE SAME, so this test shows nothing"}: one look at the clock in one machine, 1 ns late`);
if (control === first) bad++;
console.log(bad ? `${bad} of ${hosts.length} differ. That is a bug: please report it.` : `The same state in all ${hosts.length} runs.`);
process.exitCode = bad ? 1 : 0;

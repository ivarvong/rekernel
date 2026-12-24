// SPDX-License-Identifier: MIT
// Does the same (images, seed, inputs) give the same world, whatever the host is doing? Every run is its own process.
//   replay.ts [what=mesh|etcd|redis|sqlite] [seeds=1-5] [n=<work>] [snap=300 ms] [load=4] [plants]      load: busy processes beside the runs. plants: only the planted drifts
import { fileURLToPath } from "node:url";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { arg, has } from "../bin/mesh.ts";
import { needJspi } from "../src/util.ts";

needJspi();

const what = arg("what", "mesh"), snap = `snap=${arg("snap", "300")}`;
const mesh = fileURLToPath(new URL(what === "mesh" ? "../bin/mesh.ts" : "../bin/apps.ts", import.meta.url)), dir = mkdtempSync(`${tmpdir()}/replay-`);
type Out = Record<string, any>;
const run = (args: string[], flags: string[] = []): Promise<Out> => new Promise((ok) => {
	const c = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", ...flags, mesh, ...(what === "mesh" ? [] : [`run=${what}`]), ...(arg("n") ? [`n=${arg("n")}`] : []), ...args], { stdio: ["ignore", "pipe", "pipe"] });
	let s = "", e = "";
	c.stdout.on("data", (b) => (s += b)); c.stderr.on("data", (b) => (e += b));
	c.on("close", () => { try { ok(JSON.parse(s)); } catch { ok({ error: e.slice(-400) || s }); } });
});
const queue: (() => Promise<void>)[] = [];
const all = async (): Promise<void> => { await Promise.all(Array.from({ length: availableParallelism() }, async () => { for (let f; (f = queue.shift());) await f(); })); };
/** What is compared. JIT and interpreter differ in the emulator's own tables, so not in guest memory there. */
const full = (o: Out): string => JSON.stringify([o.why, o.snap, o.hash, o.t, o.frames, o.trace, o.mem, o.said, o.insns, o.crashes, o.error]);
const trace = (o: Out): string => JSON.stringify([o.why, o.t, o.frames, o.trace, o.said, o.insns, o.error]);

const [lo, hi] = arg("seeds", "1-5").split("-").map(Number) as [number, number];
const seeds = Array.from({ length: (hi ?? lo) - lo + 1 }, (_, i) => String(lo + i));
const spin: ChildProcess[] = Array.from({ length: +arg("load", "4") }, () => spawn(process.execPath, ["-e", "for(;;);"], { stdio: "ignore" }));
let bad = 0;
const row = (name: string, same: number, of: number, note = ""): void => { if (same !== of || !of) bad++; console.log(`${name.padEnd(56)} ${`${same}/${of}`.padStart(8)}  ${note}`); };

try {
	if (!has("plants")) {
		// name, arguments, engine flags, how to compare, against which earlier row
		const f = (s: string): string => `${dir}/w${s}`;
		const plan: [string, (s: string) => string[], string[], typeof full, string][] = [
			["boot", () => [], [], full, ""],
			["again", () => [], [], full, "boot"],
			["a third time", () => [], [], full, "boot"],
			["machines run in the other order", () => ["reverse"], [], full, "boot"],
			["V8 baseline compiler only", () => [], ["--liftoff-only"], full, "boot"],
			["V8 optimizing compiler only, no threads", () => [], ["--no-liftoff", "--single-threaded"], full, "boot"],
			["guest JIT (trace only)", () => ["jit"], [], trace, "boot"],
			["snapshot, restored", (s) => [snap, `save=${f(s)}`], [], full, ""],
			["the same, again from boot", () => [snap], [], full, "snapshot, restored"],
			["from the snapshot's file", (s) => [`load=${f(s)}`], [], full, "snapshot, restored"],
			["branch a from boot", () => [snap, "branch=a"], [], full, ""],
			["branch a from the file", (s) => [`load=${f(s)}`, "branch=a"], [], full, "branch a from boot"],
			["branch a from the file, other order", (s) => [`load=${f(s)}`, "branch=a", "reverse"], [], full, "branch a from boot"],
			["branch b from boot", () => [snap, "branch=b"], [], full, ""],
			["branch b from the file", (s) => [`load=${f(s)}`, "branch=b"], [], full, "branch b from boot"],
			...(what === "mesh" ? [
				["partition, power loss, torn disk", () => ["crash"], [], full, ""],
				["the same again, other order", () => ["crash", "reverse"], [], full, "partition, power loss, torn disk"],
				["the same with the guest JIT (trace only)", () => ["crash", "jit"], [], trace, "partition, power loss, torn disk"],
			] as [string, (s: string) => string[], string[], typeof full, string][] : []),
			["the original once more, after its branches", (s) => [`load=${f(s)}`], [], full, "snapshot, restored"],
		];
		const got = new Map<string, Out>();
		for (const first of [true, false]) { // the files first
			for (const s of seeds) for (const [name, args, flags] of plan) if ((name === "snapshot, restored") === first) queue.push(async () => void got.set(`${name}/${s}`, await run([`seed=${s}`, ...args(s)], flags)));
			await all();
		}
		for (const [name, , , cmp, ref] of plan) {
			const want = name.startsWith("partition") || ref.startsWith("partition") ? "time" : "stop";
			const of = seeds.map((s) => [got.get(`${name}/${s}`)!, got.get(`${ref || name}/${s}`)!] as const);
			const same = of.filter(([x, y]) => !x.error && x.why === want && cmp(x) === cmp(y)).length;
			// A power cut with nothing to lose tests nothing.
			const lossy = !name.startsWith("partition") ? seeds.length : of.filter(([x]) => x.atStake && x.crashes?.[0]?.unflushed > 0).length;
			if (name.startsWith("partition")) row("  of these, power cuts with unflushed writes at stake", lossy, seeds.length, `${of.map(([x]) => x.crashes?.[0]?.unflushed).join(" ")} writes`);
			row(name, same, seeds.length, ref ? "" : `(reference)  ${new Set(of.map(([x]) => x.hash)).size} different worlds, ${Math.round(of.reduce((n, [x]) => n + x.insns, 0) / of.length / 1e6)}M instructions, ${of[0]![0].frames} frames`);
			for (const [i, [x]] of of.entries()) if (x.error || x.why !== want) console.log(`   seed ${seeds[i]}: ${x.error ?? `ended by "${x.why}", not "${want}": with snap=, is that later than the guest's end?`}`);
		}
		const one = (k: string, s: string): string => got.get(`${k}/${s}`)!.hash;
		row("branches a, b and the original all differ", seeds.filter((s) => new Set(["branch a from boot", "branch b from boot", "snapshot, restored"].map((k) => one(k, s))).size === 3).length, seeds.length);
	}
	// A check that can't fail proves nothing.
	if (what === "mesh") {
	const base = await run(["seed=1"]);
	const plants = ["m0", "m1", "m2"].flatMap((m) => ["clock:1", "clock:900", "clock:5000", "rand:1", "blk:3", "blk:7", "mem:100000000", "mem:200000000"].map((p) => `${p}@${m}`));
	const nulls = ["clock:99999999@m0", "rand:99@m1", "blk:9999@m2", "mem:99999999999@m2"];
	const res = new Map<string, Out>();
	for (const p of [...plants, ...nulls]) queue.push(async () => void res.set(p, await run(["seed=1", `plant=${p}`])));
	await all();
	// Two runs that failed alike prove nothing: the unplanted run, and each planted one, must have run to its end.
	const ran = (o: Out): boolean => !o.error && o.why === "stop" && o.insns > 0;
	if (!ran(base)) console.log(`   the run without a plant failed: ${base.error ?? base.why}`);
	// Caught: it did its deed, and that shows in the trace or in the guest's memory. A difference only in the host's books doesn't count.
	const guest = (o: Out): string => JSON.stringify([o.trace, o.mem]);
	const missed = plants.filter((p) => !ran(base) || res.get(p)!.error || !res.get(p)!.fired || guest(res.get(p)!) === guest(base));
	row("planted drifts caught", plants.length - missed.length, plants.length, missed.length ? `missed ${missed.join(" ")}` : "1 ns, 1 bit or 1 byte, in one machine");
	row("plants that never fire change nothing", nulls.filter((p) => ran(base) && ran(res.get(p)!) && !res.get(p)!.fired && full(res.get(p)!) === full(base)).length, nulls.length);
	}
} finally {
	for (const c of spin) c.kill();
	rmSync(dir, { recursive: true, force: true });
}
console.log(bad ? `FAILED: ${bad} rows` : "OK");
process.exit(bad ? 1 : 0);

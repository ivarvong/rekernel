// SPDX-License-Identifier: MIT
// The machine's own hard case, watched and not: three machines with racing threads, lossy TCP, fsync to ext4, seeded preemption, a
// partition and a power loss with writes at stake; and a world restored from a snapshot, watched only after it.   mesh.ts [seeds=1-4]
import { readFileSync } from "node:fs";
import { finished, meshOptions } from "../.machine/bin/mesh.ts";
import { World, type WorldOptions, type WorldSnapshot } from "../.machine/src/world.ts";
import { has, seedsOf } from "../bin/run.ts";
import { type Class, CLASS, type Known, Observer } from "../src/observer.ts";
import { loadRecorder, OBSERVER_KERNEL } from "../src/node.ts";

const kernel = new WebAssembly.Module(readFileSync(OBSERVER_KERNEL)), recorder = loadRecorder();
let recs: Observer[] = [];
const options = (seed: number, watch: boolean, known: Record<string, Known> = {}): WorldOptions => {
	const o = meshOptions({ seed, nodes: 3, n: 40 });
	for (const n of o.nodes) { n.image = { ...n.image, kernel, exact: true }; if (watch) n.observer = () => { const r = new Observer({ recorder, code: "all", classes: Object.keys(CLASS) as Class[], limit: 500, known: known[n.name], onRecords: () => {}, calls: { onCall: () => {} }, size: { sites: 14 } }); recs.push(r); return r; }; }
	return o;
};
const sum = (): { bad: number; records: number; calls: number; cut: number; boots: number } => { const r = { bad: 0, records: 0, calls: 0, cut: 0, boots: recs.length }; for (const x of recs) { x.finish(); const s = x.stats(), c = x.callStats()!; r.bad += s.gaps + s.wrongWay + s.lost; r.records += s.records; r.calls += c.calls; r.cut += c.cut + c.unknown; } recs = []; return r; };
const key = async (w: World): Promise<string> => JSON.stringify([await w.digest(), [...w.state.values()].map((x) => x.console), w.crashes]);
const crash = async (seed: number, watch: boolean): Promise<string> => {
	const w = await World.boot(options(seed, watch));
	await w.run({ until: 100e6 }); w.partition(["m0"], ["m1", "m2"]); await w.run({ until: 150e6 });
	await w.run({ until: 600e6, stop: (x) => x.nodes.get("m1")!.disks[0]!.cache.length > 0 });
	await w.crash("m1", "torn"); w.heal(); await w.run({ until: 900e6 });
	const k = await key(w); await w.dispose(); return k;
};
const from = async (s: WorldSnapshot, seed: number, watch: boolean, known?: Record<string, Known>): Promise<{ k: string; done: boolean }> => { const w = await World.restore(s, { ...options(seed, watch, known), seed: "branch" }); await w.run({ until: 20e9, stop: finished }); const r = { k: await key(w), done: finished(w) }; await w.dispose(); return r; };

const seeds = seedsOf("1-4"); let fail = 0; const rows: Record<string, [number, number]> = {};
const row = (n: string, ok: boolean): void => { const r = (rows[n] ??= [0, 0]); r[1]++; r[0] += +ok; fail += +!ok; }, total = { records: 0, calls: 0, cut: 0, boots: 0 };
const add = (s: ReturnType<typeof sum>): boolean => { total.records += s.records; total.calls += s.calls; total.cut += s.cut; total.boots += s.boots; return s.bad === 0 && s.records > 0; };
for (const seed of seeds) {
	const T = performance.now(), tick = (s: string): void => { if (has("times")) console.log(s, Math.round(performance.now() - T)); };
	const off = await crash(seed, false); tick("crash off"); const on = await crash(seed, true); tick("crash on"); row("partition and power loss: the same world, watched or not", off === on && add(sum()));
	const w = await World.boot(options(seed, true)); await w.run({ until: 200e6 }); const names = [...w.nodes.keys()], known = Object.fromEntries(recs.map((x, i) => [names[i]!, structuredClone(x.known())])); add(sum()); const s = await w.snapshot(); await w.dispose(); tick("snapshot");
	const x = await from(s, seed, false); tick("restored off"); const y = await from(s, seed, true, known); tick("restored on"); row("restored from a snapshot, watched from there: the same", x.done && x.k === y.k);
	const mesh = recs.map((r) => r.sites().filter((q) => q.file === "/bin/mesh").length); row("and it knows the programs that ran before", mesh.length === 3 && mesh.every((n) => n > 20) && add(sum()));
	const z = await from(s, seed, true); row("without being told what ran before: the same", x.k === z.k && add(sum()));
}
for (const [k, [x, y]] of Object.entries(rows)) console.log(`${x === y ? "ok  " : "FAIL"} ${x}/${y} ${k}`);
console.log(`${total.boots} machines watched, ${total.records} records, ${total.calls} calls, ${total.cut} cut or unknown`);
console.log(fail ? "FAILED" : "OK"); process.exit(fail ? 1 : 0);

// SPDX-License-Identifier: MIT
// Watching changes nothing: the same machine with the observer absent, attached but idle, recording a little, and recording
// everything. Same means Machine.digest(): all guest memory, disks and devices, the trace of every host event, time, instructions.
//   still.ts [seeds=1-6] [n=300] [plants]
import { fileURLToPath } from "node:url";
import type { ObserverHost } from "../src/observer.ts";
import { type Class, CLASS } from "../src/observer.ts";
import { arg, has, run, seedsOf } from "../bin/run.ts";

const all = Object.keys(CLASS) as Class[], here = fileURLToPath(new URL("..", import.meta.url));
const seeds = seedsOf("1-6");
const files = { "/bin/a": `${here}guest/build/branches`, "/bin/b": `${here}guest/build/branches-glibc` };
const n = +arg("n", "300"), cmd = `/bin/a 7 ${n} & /bin/b 9 ${n} | md5sum; wait; ls -lR /proc/self /bin | md5sum`;
type W = (o: any) => any;
const go = async (seed: number, observe: any, wrap?: W | object): Promise<{ key: string; insns: number; recs: number; bad: number; ms: number; ok: boolean }> => {
	const { m, rec, ms } = await run({ files, cmd, seed, observe, ...(typeof wrap === "function" ? { wrap: wrap as W } : { machine: wrap }) }), d = m.digest(), s = rec?.stats();
	const r = { key: JSON.stringify([d, m.console]), insns: m.icount, recs: s?.records ?? 0, bad: s ? s.wrongWay + s.gaps + s.lost + s.missed : 0, ms, ok: /init: done 0/.test(m.console) };
	m.dispose();
	return r;
};
const rows: [string, any][] = [
	["attached, watching nothing", { programs: [] }],
	["decisions of one program", { programs: ["/bin/a"] }],
	["every class, all code, every process, repeats too", { classes: all, code: "all", distinct: false, onRecords: () => {} }],
	["the same with a small buffer and tables", { classes: all, code: "all", size: { buffer: 4, sites: 14, repeats: 8 }, onRecords: () => {} }],
];
let fail = 0;
if (!has("plants")) {
	const same = rows.map(() => 0), recs = rows.map(() => 0); let insns = 0, off = 0; const on = rows.map(() => 0), kinds = new Set<string>();
	for (const seed of seeds) {
		const base = await go(seed, false), again = await go(seed, false);
		if (!base.ok || base.key !== again.key) throw new Error("the run itself isn't a baseline");
		kinds.add(base.key); insns += base.insns; off += base.ms;
		for (const [i, [, o]] of rows.entries()) { const r = await go(seed, o); same[i]! += +(r.key === base.key && r.bad === 0 && (i === 0 || r.recs > 0)); recs[i]! += r.recs; on[i]! += r.ms; }
	}
	rows.forEach(([name], i) => { console.log(`${same[i] === seeds.length ? "ok  " : "FAIL"} ${same[i]}/${seeds.length} ${name}: ${recs[i]} records, ${(on[i]! / off).toFixed(2)}x the time`); fail += +(same[i] !== seeds.length); });
	if (kinds.size !== seeds.length) { fail++; console.log("FAIL the seeds don't give different runs, so equal digests would say little"); }
	console.log(`${insns} user instructions a row, ${kinds.size} different runs`);
}
// Faults of the kind a tracer makes. Each must be noticed by the comparison above.
const host = (f: (h: ObserverHost, imports: any, dv: () => DataView) => void): W => (rec) => ({ attach: async (h: ObserverHost) => { const i = await rec.attach(h); f(h, i, () => new DataView(h.memory.buffer)); return i; } });
const nth = (n: number, f: () => void): (() => void) => { let k = 0; return () => { if (++k === n) f(); }; };
const plants: [string, W | object][] = [
	["one bit of guest memory, once", host((h, i, dv) => { const g = i.kw_obs_task, p = nth(400, () => { const d = dv(); d.setUint8(0x100000, d.getUint8(0x100000) ^ 1); }); i.kw_obs_task = (a: number, b: number) => { p(); g(a, b); }; })],
	["one bit of a user register, once", host((h, i, dv) => { const g = i.kw_obs_enter; let k = 0; i.kw_obs_enter = (x: bigint, cpu: bigint, c: bigint) => { if (++k === 400) { const d = dv(); d.setUint8(Number(x) + 8 * 20, d.getUint8(Number(x) + 8 * 20) ^ 1); } return g(x, cpu, c); }; })],
	["time slips by 1 ns, once, while it watches (what the old profiler did, in smaller)", { plant: { kind: "clock", n: 300, ns: 1 } }],
	["a record left in the kernel's ring", host((h, i, dv) => { const g = i.kw_obs_task, p = nth(400, () => { const t = h.telemetry(), d = dv(); d.setUint32(t + 32, d.getUint32(t + 32, true) + 1, true); }); i.kw_obs_task = (a: number, b: number) => { p(); g(a, b); }; })],
];
let caught = 0;
for (const [name, wrap] of plants) {
	const base = await go(1, false), r = await go(1, { programs: ["/bin/a"] }, wrap), hit = r.key !== base.key;
	caught += +hit; console.log(`${hit ? "ok  " : "FAIL"} caught: ${name}`);
}
fail += +(caught !== plants.length);
console.log(fail ? "FAILED" : "OK"); process.exit(fail ? 1 : 0);

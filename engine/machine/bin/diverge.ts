// SPDX-License-Identifier: MIT
// Where do two runs of the mesh part? Runs both in this process and names the first host event that differs, per machine, with what
// each guest was doing (system calls before it), and the bytes of memory that differ at the end.
//   diverge.ts [seed=1] [n=60] a=<args> b=<args>       args as mesh.ts, comma-separated: b=plant=clock:900@m1
import { EV_NAME, Machine, Trace } from "../src/machine.ts";
import { World } from "../src/world.ts";
import { arg, finished, meshOptions } from "./mesh.ts";

type Sys = { t: number; tid: number; text: string };
async function go(spec: string): Promise<{ w: World; sys: Map<string, Sys[]> }> {
	const kv = Object.fromEntries(spec.split(",").filter(Boolean).map((x) => x.split(/=(.*)/s).slice(0, 2)));
	const o = meshOptions({ seed: kv.seed ?? arg("seed", "1"), nodes: +arg("nodes", "3"), n: +arg("n", "60"), jit: "jit" in kv });
	const sys = new Map<string, Sys[]>();
	const pl = /^(\w+):(\d+)@(\w+)$/.exec(kv.plant ?? "");
	for (const n of o.nodes) {
		const list: Sys[] = [];
		sys.set(n.name, list);
		n.telemetry = { onRecords: (b) => records(b, list) };
		if (pl && n.name === pl[3]) n.plant = { kind: pl[1] as "clock", n: +pl[2]! };
	}
	const w = await World.boot(o);
	w.reverse = "reverse" in kv;
	await w.run({ until: 20e9, stop: finished });
	for (const [k, m] of w.nodes) records(m.pendingRecords(), sys.get(k)!);
	return { w, sys };
}
/** kwtel system-call and switch records (asm/kwtel.h). */
function records(b: Uint8Array, out: Sys[]): void {
	const dv = new DataView(b.buffer, b.byteOffset, b.length);
	for (let o = 0; o + 16 <= b.length;) {
		const type = dv.getUint16(o, true), len = dv.getUint16(o + 2, true);
		if (!len) break;
		const tid = dv.getUint32(o + 4, true), t = Number(dv.getBigUint64(o + 8, true));
		if (type === 5) out.push({ t, tid, text: `syscall ${dv.getUint32(o + 16, true)}(${dv.getBigUint64(o + 40, true)}, _, ${dv.getBigUint64(o + 48, true)}) = ${dv.getBigInt64(o + 24, true)}` });
		else if (type === 2) out.push({ t, tid, text: `switch to ${dv.getUint32(o + 16, true)}` });
		o += len;
	}
}
const show = (m: Machine, i: number): string => {
	if (i >= m.trace.n) return "(ended)";
	const e = m.trace.at(i);
	return `${e.kind} t=${e.t} insn=${e.icount} reads=${e.reads} a=${e.a.toString(16)} b=${e.b.toString(16)}`;
};
const a = await go(arg("a")), b = await go(arg("b"));
let parted = 0;
const firsts = [...a.w.nodes].map(([k, x]) => ({ k, x, y: b.w.nodes.get(k)!, i: Trace.diverge(x.trace, b.w.nodes.get(k)!.trace) }));
for (const { k, x, y, i } of firsts.filter((f) => f.i >= 0).sort((p, q) => (p.x.trace.at(Math.min(p.i, p.x.trace.n - 1)).t - q.x.trace.at(Math.min(q.i, q.x.trace.n - 1)).t))) {
	parted++;
	console.log(`${k}: first difference at host event ${i} of ${x.trace.n}`);
	for (let j = Math.max(0, i - 3); j < i; j++) console.log(`     ${show(x, j)}`);
	console.log(`  a: ${show(x, i)}\n  b: ${show(y, i)}`);
	const t = i < x.trace.n ? x.trace.at(i).t : Infinity;
	for (const [n, r] of [["a", a], ["b", b]] as const) console.log(`  ${n}, guest just before: ${r.sys.get(k)!.filter((s) => s.t <= t).slice(-3).map((s) => `[${s.t}] ${s.tid}: ${s.text}`).join("; ")}`);
}
for (const { k, x, y, i } of firsts) if (i < 0) {
	const p: number[] = [];
	if (x.u8.length === y.u8.length) for (let q = 0; q < x.u8.length; q++) if (x.u8[q] !== y.u8[q]) p.push(q);
	if (p.length) parted++;
	console.log(`${k}: same trace (${x.trace.n} events)${p.length ? `, but ${p.length} bytes of memory differ, first at 0x${p[0]!.toString(16)}` : ", same memory"}`);
}
void EV_NAME;
process.exit(parted ? 1 : 0);

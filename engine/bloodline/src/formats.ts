// SPDX-License-Identifier: MIT
// What was seen, in the formats that other tools read.
import type { Loc } from "./elf.ts";
import type { Line, Run } from "./line.ts";
import { allocated, type Between, cpu, curve, held } from "./reports.ts";
import { ns } from "../../library/src/time.ts";

const clean = (s: string): string => s.replace(/[;\n]/g, ":");
/** One line for each stack, "outer;inner 12": for flamegraph.pl, inferno and speedscope.app. */
export function folded(run: Run, weights: Iterable<readonly [number, number]>): string {
	const m = new Map<string, number>();
	for (const [stack, n] of weights) if (n) { const k = [clean(run.path.slice(run.path.lastIndexOf("/") + 1)), ...[...run.stacks.walk(stack)].reverse().map((l) => clean(l.fn))].join(";"); m.set(k, (m.get(k) ?? 0) + n); }
	return [...m].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, n]) => `${k} ${n}\n`).join("");
}

// ---- pprof (github.com/google/pprof, proto/profile.proto) ------------------------------------------------------------------------------------

const utf8 = new TextEncoder();
class Proto {
	#b: number[] = [];
	varint(n: number): this { let v = BigInt.asUintN(64, BigInt(Math.round(n))); do { const x = Number(v & 127n); v >>= 7n; this.#b.push(v ? x | 128 : x); } while (v); return this; }
	int(field: number, n: number): this { return n ? this.varint(field * 8).varint(n) : this; }
	bytes(field: number, b: Uint8Array): this { this.varint(field * 8 + 2).varint(b.length); for (const x of b) this.#b.push(x); return this; }
	ints(field: number, ns: number[]): this { const p = new Proto(); for (const n of ns) p.varint(n); return this.bytes(field, p.done()); }
	done(): Uint8Array { return Uint8Array.from(this.#b); }
}
/** For `go tool pprof` and whatever else reads its files. `types`: name and unit of the numbers that each stack has. */
export function pprof(run: Run, types: [string, string][], samples: Iterable<readonly [stack: number, values: number[]]>, more: { period?: [string, string, number]; duration?: number } = {}): Uint8Array {
	const strings = [""], index = new Map([["", 0]]), out = new Proto(), fns = new Map<string, number>(), locs = new Map<number, number>(), later = new Proto();
	const s = (x: string): number => { let i = index.get(x); if (i === undefined) { i = strings.length; strings.push(x); index.set(x, i); } return i; };
	const type = (t: string, u: string): Uint8Array => new Proto().int(1, s(t)).int(2, s(u)).done();
	const fn = (l: Loc): number => { const k = `${l.fn}\0${l.file ?? ""}`; let i = fns.get(k); if (i === undefined) { i = fns.size + 1; fns.set(k, i); later.bytes(5, new Proto().int(1, i).int(2, s(l.fn)).int(3, s(l.fn)).int(4, s(l.file ?? "")).done()); } return i; };
	const loc = (at: number, node: number): number => {
		let i = locs.get(at);
		if (i === undefined) { i = locs.size + 1; locs.set(at, i); const p = new Proto().int(1, i).int(2, 1).int(3, Math.max(at, 0)); for (const l of run.stacks.frames(node)) p.bytes(4, new Proto().int(1, fn(l)).int(2, l.line ?? 0).done()); later.bytes(4, p.done()); }
		return i;
	};
	for (const t of types) out.bytes(1, type(...t));
	for (const [stack, values] of samples) {
		const ids: number[] = [];
		for (let n = stack; n; n = run.stacks.parent[n]!) ids.push(loc(run.stacks.at[n]!, n));
		out.bytes(2, new Proto().ints(1, ids).ints(2, values).done());
	}
	out.bytes(3, new Proto().int(1, 1).int(2, run.stacks.program.start).int(3, run.stacks.program.end).int(5, s(run.path)).int(7, 1).int(8, 1).int(9, 1).int(10, 1).done());
	if (more.duration) out.int(10, more.duration);
	if (more.period) out.bytes(11, type(more.period[0], more.period[1])).int(12, more.period[2]);
	const tail = later.done(), a = out.done(), table = new Proto();
	for (const x of strings) table.bytes(6, utf8.encode(x));
	const b = table.done(), all = new Uint8Array(a.length + tail.length + b.length);
	all.set(a); all.set(tail, a.length); all.set(b, a.length + tail.length);
	return all;
}
export const cpuPprof = (run: Run, every: number, o: Between = {}): Uint8Array => pprof(run, [["samples", "count"], ["instructions", "count"]], [...cpu(run, o)].map(([k, n]) => [k, [n, n * every]] as const), { period: ["instructions", "count", every] });
/** As Go's heap profiles: what was allocated in a time, and what of all is held at its end. */
export function heapPprof(run: Run, o: Between = {}): Uint8Array {
	const m = new Map<number, number[]>();
	for (const [i, l] of [allocated(run, o), held(run, o.to)].entries()) for (const x of l) { let v = m.get(x.stack); if (!v) m.set(x.stack, (v = [0, 0, 0, 0])); v[2 * i] = x.count; v[2 * i + 1] = x.bytes; }
	return pprof(run, [["alloc_objects", "count"], ["alloc_space", "bytes"], ["inuse_objects", "count"], ["inuse_space", "bytes"]], m);
}

// ---- Chrome's trace format, which ui.perfetto.dev reads ---------------------------------------------------------------------------------------

/** Everything on one timeline: which thread had the processor, the functions that were followed, what they asked of the kernel, and the bytes held. In microseconds of virtual time. */
export function perfetto(line: Line, o: Between = {}): string {
	const from = o.from === undefined ? -Infinity : ns(o.from), to = o.to === undefined ? Infinity : ns(o.to), us = (t: number): number => t / 1000, e: object[] = [];
	for (const [k, r] of line.runs.entries()) {
		const pid = 100_000 * k + r.pid /* a process number is below 32,768 */, within = (t: number, end: number): boolean => end >= from && t <= to;
		e.push({ ph: "M", pid, tid: 0, name: "process_name", args: { name: `${r.path} (${r.machine}, process ${r.pid})` } });
		for (const x of r.slices) if (within(x.t, x.end)) e.push({ ph: "X", pid, tid: 1, name: `thread ${x.tid}`, cat: "processor", ts: us(x.t), dur: us(x.end - x.t) });
		e.push({ ph: "M", pid, tid: 1, name: "thread_name", args: { name: "has the processor" } });
		for (const x of r.spans) if (within(x.t, x.end)) e.push({ ph: "X", pid, tid: x.tid, name: x.fn, cat: "function", ts: us(x.t), dur: us(x.end - x.t), args: { instructions: x.instructions, args: x.args.map((a) => `0x${a.toString(16)}`), ...(x.result === undefined ? {} : { result: `0x${x.result.toString(16)}` }) } });
		for (const x of line.events) {
			if (x.machine !== r.machine || !within(x.t, x.t) || !("pid" in x) || x.pid !== r.pid || x.t < r.from || x.t > r.to) continue;
			if (x.type === "call") e.push({ ph: "X", pid, tid: x.tid, name: x.name, cat: "system call", ts: us(x.began), dur: us(x.t - x.began), args: { ...(x.file ? { file: x.file } : {}), ...(x.error ? { error: x.error } : { result: x.ret ?? null }) } });
		}
		for (const x of line.events) if (x.type === "output" && x.machine === r.machine && within(x.t, x.t)) e.push({ ph: "i", s: "p", pid, tid: 1, name: x.text, cat: "output", ts: us(x.t) });
		// Of changes that come close together only some, but always the one after which it stays as it is.
		if (r.heap) { let last = -Infinity; const c = curve(r); for (const [i, x] of c.entries()) if (within(x.t, x.t) && (x.t - last >= 100 || !(c[i + 1] && c[i + 1]!.t - x.t < 100))) { e.push({ ph: "C", pid, tid: 0, name: "bytes held", ts: us(x.t), args: { bytes: x.bytes } }); last = x.t; } }
	}
	return JSON.stringify({ displayTimeUnit: "ns", traceEvents: e });
}

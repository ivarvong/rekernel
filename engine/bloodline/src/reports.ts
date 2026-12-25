// SPDX-License-Identifier: MIT
// Questions to what was seen: where the instructions went, who allocated, what was held at a moment and what came to be held between two.
import type { Loc } from "./elf.ts";
import type { Run } from "./line.ts";
import { type Time, ns } from "../../library/src/time.ts";

export interface Between { from?: Time; to?: Time }
const span = (o: Between): [number, number] => [o.from === undefined ? -Infinity : ns(o.from), o.to === undefined ? Infinity : ns(o.to)];

/** Blood's own runtime, and what the compiler makes: who called them is the one who wants memory. */
const inside = (fn: string): boolean => fn.startsWith("std.rt.") || fn.startsWith("__blood_");
/** The place that asked, as Blood's own profiler has it too: the innermost function that isn't the runtime's. */
export function site(run: Run, stack: number): Loc {
	let first: Loc | undefined;
	for (const l of run.stacks.walk(stack)) { if (!inside(l.fn)) return l; first ??= l; }
	return first ?? { fn: "[unknown]" };
}
export const show = (l: Loc): string => (l.file ? `${l.fn} ${l.file}${l.line ? `:${l.line}` : ""}` : l.fn);

/** Of a processor profile: how many samples each stack has. */
export function cpu(run: Run, o: Between = {}): Map<number, number> {
	const [a, b] = span(o), m = new Map<number, number>();
	for (const s of run.samples) if (s.t >= a && s.t < b) m.set(s.stack, (m.get(s.stack) ?? 0) + 1);
	return m;
}
/** By function: how often it was the one that ran, and how often it was somewhere on the stack. */
export function functions(run: Run, weights: Map<number, number>): { fn: string; file?: string; self: number; total: number }[] {
	const of = new Map<string, { fn: string; file?: string; self: number; total: number }>();
	for (const [stack, n] of weights) {
		const seen = new Set<string>(); let first = true;
		for (const l of run.stacks.walk(stack)) {
			let x = of.get(l.fn);
			if (!x) of.set(l.fn, (x = { fn: l.fn, ...(l.file ? { file: l.file } : {}), self: 0, total: 0 }));
			if (first) { x.self += n; first = false; }
			if (!seen.has(l.fn)) { seen.add(l.fn); x.total += n; }
		}
	}
	return [...of.values()].sort((a, b) => b.self - a.self || b.total - a.total || (a.fn < b.fn ? -1 : 1));
}

/** Of allocations with the same stack. */
export interface Allocated { stack: number; count: number; bytes: number }
const heap = (run: Run): NonNullable<Run["heap"]> => { if (!run.heap) throw new Error("nobody has looked at the heap: attach with `heap: true`"); return run.heap; };
function gather(run: Run, want: (i: number) => boolean): Allocated[] {
	const b = heap(run).blocks, m = new Map<number, Allocated>();
	for (let i = 0; i < b.size.length; i++) if (want(i)) { const k = b.stack[i]!; let x = m.get(k); if (!x) m.set(k, (x = { stack: k, count: 0, bytes: 0 })); x.count++; x.bytes += b.size[i]!; }
	return [...m.values()].sort((a, b) => b.bytes - a.bytes || b.count - a.count || a.stack - b.stack);
}
/** All that was allocated in a time, freed since or not. */
export function allocated(run: Run, o: Between = {}): Allocated[] { const [a, b] = span(o), x = heap(run).blocks; return gather(run, (i) => x.born[i]! >= a && x.born[i]! < b); }
/** What the program holds at a moment, of all that was allocated since the look began. */
export function held(run: Run, at: Time = Infinity): Allocated[] { const t = at === Infinity ? Infinity : ns(at), x = heap(run).blocks; return gather(run, (i) => x.address[i] !== 0 && x.born[i]! <= t && (t === Infinity ? x.died[i] === Infinity : x.died[i]! > t)); }
/** What was allocated between two moments and is still held at the second: where a program grows. */
export function growth(run: Run, from: Time, to: Time): Allocated[] { const a = ns(from), b = ns(to), x = heap(run).blocks; return gather(run, (i) => x.address[i] !== 0 && x.born[i]! > a && x.born[i]! <= b && x.died[i]! > b); }
/** Bytes held, whenever it changed. */
export function curve(run: Run): { t: number; bytes: number }[] {
	const x = heap(run).blocks, e: [number, number, number][] = [];
	x.size.forEach((s, i) => { if (!x.address[i]) return; e.push([x.born[i]!, 1, s]); if (x.died[i] !== Infinity) e.push([x.died[i]!, 0, -s]); });
	e.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
	let bytes = 0;
	return e.map(([t, , d]) => ({ t, bytes: (bytes += d) }));
}
export const peak = (run: Run): { t: number; bytes: number } => curve(run).reduce((p, x) => (x.bytes > p.bytes ? x : p), { t: run.from, bytes: 0 });
/** By the place that asked, over all ways to it. */
export function sites(run: Run, of: Allocated[]): { site: Loc; count: number; bytes: number; stacks: Allocated[] }[] {
	const m = new Map<string, { site: Loc; count: number; bytes: number; stacks: Allocated[] }>();
	for (const a of of) { const s = site(run, a.stack), k = show(s); let x = m.get(k); if (!x) m.set(k, (x = { site: s, count: 0, bytes: 0, stacks: [] })); x.count += a.count; x.bytes += a.bytes; x.stacks.push(a); }
	return [...m.values()].sort((a, b) => b.bytes - a.bytes || b.count - a.count || (show(a.site) < show(b.site) ? -1 : 1));
}

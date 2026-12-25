// SPDX-License-Identifier: MIT
// Records what every decision in user code compared, for unmodified programs. The recorder (wasm/recorder.c) is called by the
// emulator before each instruction and can only read the guest; this file decides whose instructions it sees, and decodes what
// it wrote. Runs in Node and in workerd.
//
//   const rec = new Observer({ recorder: loadRecorder(), programs: ["/bin/mesh"] });
//   const m = await Machine.boot({ image: loadImage({ kernel: OBSERVER_KERNEL }), seed: 1, observer: rec });
//   await m.run({ until: 1e9 });
//   rec.finish();
//   for (const r of rec.records()) console.log(explain(r));

import { type Call, Calls, type CallStats, type Gate } from "./calls.ts";
export type { Attempt, Call, CallStats, Gate, Verdict } from "./calls.ts";

/** What to record. The numbers are the recorder's. */
export const CLASS = {
	/** B.cond, CBZ, CBNZ, TBZ, TBNZ */ branch: 1,
	/** CSEL, CSET, CINC, CSINV, CSNEG, FCSEL: what a compiler makes of a small `if` */ select: 2,
	/** CCMP, CCMN, FCCMP: the second half of `a && b` */ chain: 4,
	/** AdvSIMD compares, both vectors: how libc looks through 16 bytes at a time */ vector: 8,
	/** EOR and SUB of two registers without flags: how strcmp and constant-time code compare */ diff: 16,
	/** Loads: address, value and index */ load: 32,
	/** BR and BLR: jump tables, function pointers */ jump: 64,
	/** Division, multiply-add, high multiplication, AND: where a modulus, a hash or a mask is */ arith: 128,
	/** CAS */ cas: 256,
} as const;
export type Class = keyof typeof CLASS;
export const DECISIONS: Class[] = ["branch", "select", "chain", "vector", "cas"];

export const KIND = ["task", "sub", "add", "and", "fp", "carry", "fixed", "zero", "bit", "flags", "vec", "diff", "load", "jump", "arith", "cas"] as const;
export type Kind = (typeof KIND)[number];
export const USE = ["", "branch", "cbz", "tbz", "select", "ccmp", "fselect", "fccmp"] as const;
const COND = ["eq", "ne", "hs", "lo", "mi", "pl", "vs", "vc", "hi", "ls", "ge", "lt", "gt", "le", "al", "nv"] as const;

export interface Process { tgid: number; path: string; comm: string }
/** Part of a file, as file offsets [from, to). */
export type Span = [from: number, to: number];

export interface ObserverOptions {
	/** The compiled recorder (wasm/recorder.wasm). */
	recorder: unknown;
	/** What to record. Default: DECISIONS. []: none, and then the programs run at full speed. */
	classes?: Class[];
	/**
	 * Every system call of those programs, wherever it is made from, with its data: what they wrote, read and were told, clock
	 * reads and random bytes included, counter reads too. A call whose data isn't recorded says so (Call.noData). Kept for calls(), or given to `onCall` as each ends. `maxData`: at most
	 * this many bytes of one buffer (default: all). Default: off. To know the names behind descriptors, attach from boot.
	 */
	calls?: boolean | { maxData?: number; onCall?: (c: Call) => void };
	/** Decides about every call of every process before the kernel sees it. Only with `calls`. Unlike all else here, it changes the run. */
	gate?: Gate;
	/** Which processes: paths of their programs (as the kernel knows them, symbolic links resolved), or a function. Default: all. */
	programs?: string[] | ((p: Process) => boolean);
	/**
	 * Which code of those: "program" (the executable itself), "all" (its libraries too), or a function that gives, for a mapped
	 * file, true, false or the parts of it wanted. Default: "program".
	 */
	code?: "program" | "all" | ((file: string, p: Process) => boolean | Span[]);
	/** Leave out a record whose place, values and outcome were all seen before. Default true. Every one left out is counted. */
	distinct?: boolean;
	/** At most this many records for one instruction. Default 0: no limit. The rest is counted. */
	limit?: number;
	/** For a machine restored from a snapshot: known() of the observer that watched it before. Without it, programs that ran already have no names and no files. */
	known?: Known;
	/** A program started, a process ended (not a thread of it). In the order of the kernel's own records. */
	onProcess?: (e: ProcessEvent) => void;
	/** Start recording at once. Default true; see `on`. */
	on?: boolean;
	/** Takes the records as they come, 48 bytes each (decode()), instead of keeping them for records(). */
	onRecords?: (bytes: Uint8Array) => void;
	/** Table sizes, as powers of two: records buffered (14), decision sites (15), repeats remembered (18). About 7 MiB in all. */
	size?: { buffer?: number; sites?: number; repeats?: number };
}

/** A place in a program: file and offset don't change with address randomization, so they mean the same in every run. */
export interface Place { file: string; offset: number }
export interface Site extends Place {
	id: number;
	/** The instruction itself. */
	word: number;
	use: string; kind: Kind; cond: string;
	/** Times it ran, and times its condition held. */
	seen: number; taken: number;
	/** seen = kept + dropped */
	kept: number; dropped: number;
	/**
	 * How near the outcome was to the other one: the smallest distance seen while the condition held (`held`) and while it didn't
	 * (`not`), with the values. |a - b| for a comparison, the number of bits that would have to change for a bit test.
	 */
	near: { held?: Near; not?: Near };
}
export interface Near { distance: bigint; a: bigint; b: bigint }
export interface Rec extends Place {
	site: number; word: number;
	kind: Kind; use: string; cond: string;
	/** The condition held: the branch was taken, the select took its first operand. */
	taken: boolean;
	/** Bits compared. */
	bits: number;
	/** User instructions the machine had retired before this one (Machine.icount). */
	at: number;
	tid: number; tgid: number;
	/** The values compared, and more by kind (recorder.c). For use "ccmp": d is the second value of the next comparison in the chain, reached or not. */
	a: bigint; b: bigint; c: bigint; d: bigint;
	/** For a decision on flags: where the comparison was. */
	compared?: Place;
	/** Which operation, for kinds that cover several (recorder.c). For "load" and "cas", 1: the program threw the value it found away, so b isn't known and says 0 (of a pair's second: 2, and d). */
	op: number;
}
export interface Stats {
	/** Instructions the recorder saw. */ observed: number;
	records: number; dropped: number;
	/** Seen, but in code that wasn't asked for, or that no file is behind (a JIT's). */ outside: number;
	/** Decisions whose comparison wasn't seen, or doesn't give these flags: recorded with kind "flags". */ unknownFlags: number;
	/** Must be 0: branches that didn't go where their record says. */ wrongWay: number;
	/** Must be 0: stretches where the instructions seen are not the ones the CPU counted. */ gaps: number;
	/** Repeats written again because the table that remembers them is full. */ repeatsFull: number;
	/** Entries to user code that were watched. */ runs: number;
	sites: number;
	/** Must be 0: decisions at places the full site table had no room for. They are nowhere else (see size.sites). */ lost: number;
	/** Left out because the instruction isn't the one seen there first: the program changed its code, or mapped something else in the file's place. */ changed: number;
	/** Must be 0: bytes of the kernel's telemetry that were gone before this observer read them, so a program that started or ended then may be missing or have another's name. Then `known` was taken well before the snapshot. */ missed: number;
	/** Loads and compare-and-swaps of kinds that aren't recorded: LD1 to LD4 (class "load"), CASP (class "cas"). */ unseen: number;
}

/** What the machine gives an observer (engine/machine/src/machine.ts). */
export interface ObserverHost { memory: any; /** Address of the kernel's struct kw_tel, 0 before it runs. */ telemetry(): number; /** Virtual time, in ns. */ now(): number }

export type ProcessEvent = { what: "exec"; t: number; tgid: number; path: string; want: boolean } | { what: "exit"; t: number; tgid: number; path: string; code: number; want: boolean };
/** What an observer knows about running programs, as plain data. `seen`: how far it had read the kernel's telemetry. `ended`: the main thread has, and the `others` go on. `dead`: all have, and a child goes on. `files`: missing if that observer didn't look at calls, and then the one that goes on doesn't know the names of files that are open. */
export interface Known { procs: { tgid: number; path: string; comm: string; ended?: boolean; dead?: boolean; others?: number[]; early?: boolean; parent?: number; was?: string[]; maps: { start: number; end: number; off: number; file: string; key: string }[] }[]; files: ReturnType<Calls["known"]> | undefined; /** Calls under way. */ open?: ReturnType<Calls["underWay"]>; /** Calls that a gate has answered. */ held?: ReturnType<Calls["held"]>; seen?: number; /** Records that weren't there any more, by the kernel's count. */ dropped?: number }

interface Map1 { start: number; end: number; off: number; file: string; mod: number; key: string }
interface Proc extends Process { maps: Map1[]; space: number; version: number; want: boolean; /** The main thread has ended; */ ended?: boolean; /** these others haven't. */ others: Set<number>; /** They have, too: the number may come again. */ dead?: boolean; /** What it ended with. */ code?: number; /** It ran before the kernel said that it was made (vfork): that is still to come. */ early?: boolean; /** The process that started it. */ parent?: number; /** With a gate: all programs that this process has run, and those that led to it. */ was?: string[] }
const RING = 1 << 20, REC = 48, SITE = 96, BASE = 1n << 48n;
const text = new TextDecoder();

export class Observer {
	#o: ObserverOptions;
	#ex: any; #mem: any; #host: ObserverHost | undefined;
	#procs = new Map<number, Proc>();
	/** Calls of clone() whose child was seen before the kernel spoke of it. */ #made = new Set<number>();
	#files: string[] = [""]; #mods = new Map<string, number>();
	#spaces = 0; #loaded = -1; #seen = -1; #missed = 0; /** Records that the kernel had no room for. */ #dropped: number | undefined;
	#task = [-1, -1, -1, -1];
	#chunks: Uint8Array[] = [];
	#on: boolean;
	#calls: Calls | undefined; #kept: Call[] = [];
	/** Processes and their programs, in the order they started. */
	readonly history: { tgid: number; path: string; space: number }[] = [];

	constructor(o: ObserverOptions) { this.#o = o; this.#on = o.on ?? true; }

	/** Record from now on, or not. Change it while the machine is stopped. What runs is followed either way, so it can start late. */
	get on(): boolean { return this.#on; }
	set on(v: boolean) { this.#on = v; }

	/** The calls of programs compiled ahead of time (engine/aot), which the emulator never sees. Their comparisons aren't seen at all. */
	readonly native = {
		on: (pid: number, parent: number): void => { this.#hooks!.kw_obs_task!(pid, pid, parent); },
		enter: (pid: number, parent: number, x: number, cpu: number, icount: number, memory: (() => Uint8Array) | undefined, put?: (at: number, b: Uint8Array) => void): void => {
			this.#hooks!.kw_obs_task!(pid, pid, parent);
			const c = this.#calls;
			if (c) { c.own = memory; c.put = put; c.enter(x, cpu, icount); c.own = undefined; }
		},
		leave: (x: number, cpu: number, icount: number, memory: () => Uint8Array): void => { const c = this.#calls; if (c) { c.own = memory; c.at(x, cpu); c.leave(icount, 1); c.own = undefined; } },
	};
	#hooks: Record<string, (...a: number[]) => unknown> | undefined;

	/** The machine calls this when it is made; after a power cut the machine needs a new one. */
	async attach(h: ObserverHost): Promise<Record<string, unknown>> {
		const o = this.#o, s = o.size ?? {};
		if (!this.#ex) {
			this.#host = h;
			const c = o.calls === true ? {} : o.calls, calls = c && (this.#calls = new Calls(h.memory, c.maxData ?? Infinity, c.onCall ?? ((x) => void this.#kept.push(x)), h.now, o.gate));
			const host = {
				flush: (at: number, n: number) => this.#flush(new Uint8Array(this.#mem.buffer, at, n).slice()),
				enter: (x: number, cpu: number, n: number) => calls && calls.enter(x, cpu, n),
				leave: (n: number, ev: number) => calls && calls.leave(n, ev),
				counter: (pc: number, v: number) => calls && calls.counter(pc, v),
			};
			this.#ex = (await WebAssembly.instantiate(o.recorder as any, { host, env: { memory: h.memory } }) as any).exports;
			this.#mem = this.#ex.memory;
			if (!this.#ex.init(s.buffer ?? 14, s.sites ?? 15, s.repeats ?? 18)) throw new Error("observer: no memory");
			for (const p of o.known?.procs ?? []) this.#start({ ...p, others: new Set(p.others), maps: p.maps.map((m) => this.#map(m.start, m.end, m.off, m.file, m.key)), space: 0, version: 0, want: false });
			if (o.known) calls && calls.know(o.known.files);
			if (o.known?.open) calls && calls.goOn(o.known.open);
			if (o.known?.held) calls && calls.hold(o.known.held);
			this.#ex.config((o.classes ?? DECISIONS).reduce((n, c) => n | CLASS[c], 0), +(o.distinct ?? true), o.limit ?? 0);
		} else throw new Error("observer: one for each machine, and a new one after a power cut");
		const ex = this.#ex, insns = +!!(o.classes ?? DECISIONS).length, calls = this.#calls;
		const dv = new DataView(h.memory.buffer), u8 = new Uint8Array(h.memory.buffer);
		const read = (this.#read = (): void => {
			const tel = h.telemetry(), head = tel ? dv.getUint32(tel + 24, true) : 0;
			// In a restored machine, go on where the observer that watched it before was: applying a record twice would undo what came
			// after it. The host may have taken more since, but what it takes stays in the ring until that comes round again. Without
			// such an observer, begin with what the host hasn't taken.
			const tail = tel ? dv.getUint32(tel + 28, true) : 0;
			if (this.#seen < 0) this.#seen = o.known?.seen ?? tail;
			const dropped = tel && dv.getUint32(tel + 4, true) & 1 ? dv.getUint32(tel + 32, true) : -1, gone = (head - this.#seen) >>> 0 > RING;
			if (gone) { this.#missed += (tail - this.#seen) >>> 0; this.#seen = tail; }
			if (head !== this.#seen) this.#follow(dv, u8, dv.getUint32(tel + 16, true), head);
			if (gone || dropped < 0 || dropped !== (this.#dropped ?? o.known?.dropped ?? dropped)) calls?.unsure();
			this.#dropped = dropped;
		});
		return (this.#hooks = {
			kw_obs_task: (tid: number, tgid: number, parent: number) => {
				read();
				let p = this.#procs.get(tgid);
				// A thread that wasn't seen to start, before the observer came: the process isn't over.
				if (p?.dead && tid !== tgid) p.dead = false;
				// vfork(): the child is here before the kernel has said that there is one.
				if (!p || p.dead) {
					const q = this.#procs.get(parent);
					if (q) {
						// Who made it? Usually its parent. Otherwise one of those that wait in clone().
						const all = calls?.makers().filter((m) => !this.#made.has(m.at)) ?? [], by = all.filter((m) => m.tgid === parent), from = by.length ? by : all, one = from.length === 1 ? from[0]! : undefined, like = from.every((m) => m.tgid === from[0]!.tgid && m.flags === from[0]!.flags) ? from[0] : undefined, r = (like && this.#procs.get(like.tgid)) || q;
						if (one) this.#made.add(one.at);
						this.#start({ ...r, tgid, ended: false, dead: false, early: true, others: new Set(), code: undefined, parent: q.tgid, ...(o.gate ? { was: [...new Set([r, ...from.map((m) => this.#procs.get(m.tgid))].flatMap((x) => x?.was ?? []))] } : {}) });
						calls?.child(r.tgid, tgid, !!((like?.flags ?? 0) & 0x400), !!((like?.flags ?? 0) & 0x200)); p = this.#procs.get(tgid);
					}
				}
				if (!p) { this.#start({ tgid, path: "?", comm: "", maps: [this.#map(0, 2 ** 47, 0, `[process ${tgid}]`, `process ${tgid}`)], space: 0, version: 0, want: false, others: new Set() }); p = this.#procs.get(tgid); }
				const want = this.#on && !!p?.want, on = (want ? insns : 0) | (calls ? 2 : 0), sp = p?.space ?? 0, t = this.#task;
				calls?.task(tid, tgid, want);
				if (on & 1 && this.#loaded !== p!.version) this.#ranges(p!);
				if (t[0] === tid && t[1] === tgid && t[2] === sp && t[3] === on) return;
				this.#task = [tid, tgid, sp, on];
				if (tid !== tgid) p?.others.add(tid);
				ex.task(tid, tgid, sp, on);
			},
			// The ring comes round again after 1 MiB, and an idle kernel fills it too.
			kw_obs_drain: read,
			kw_obs_enter: ex.kw_obs_enter, kw_obs_insn: ex.kw_obs_insn, kw_obs_counter: ex.kw_obs_counter, kw_obs_leave: ex.kw_obs_leave,
		});
	}

	/**
	 * What the kernel's telemetry said since the last look: programs started, code mapped. Its ring is only read, and before the
	 * machine takes the records out, since this runs at every entry to user code.
	 */
	#follow(dv: DataView, u8: Uint8Array, ring: number, head: number): void {
		const str = (p: number, n: number): string => text.decode(u8.slice(p, p + n));
		for (let at = this.#seen; at !== head;) {
			const p = ring + (at & (RING - 1)), type = dv.getUint16(p, true), len = dv.getUint16(p + 2, true) || RING - (at & (RING - 1));
			if (type === 3) { // exec
				const tgid = dv.getUint32(p + 16, true), path = str(p + 40, dv.getUint32(p + 20, true)), comm = str(p + 24, 16).replace(/\0.*$/s, "");
				this.#start({ tgid, path, comm, maps: [], space: 0, version: 0, want: false, early: this.#procs.get(tgid)?.early, others: new Set(), parent: this.#procs.get(tgid)?.parent, was: this.#procs.get(tgid)?.was });
				this.#calls?.exec(tgid);
				this.#o.onProcess?.({ what: "exec", t: Number(dv.getBigUint64(p + 8, true)), tgid, path, want: this.#procs.get(tgid)!.want });
			} else if (type === 5) { // a call that the kernel has run
				this.#calls?.ran(dv.getUint32(p + 4, true), dv.getUint32(p + 16, true), Number(dv.getBigInt64(p + 24, true)));
			} else if (type === 4) { // executable mapping
				const q = this.#procs.get(dv.getUint32(p + 16, true));
				if (q) {
					const file = str(p + 64, dv.getUint32(p + 60, true)), n = (o: number): number => dv.getUint32(p + o, true) + dv.getUint32(p + o + 4, true) * 4294967296;
					const start = n(24), end = n(32), key = `${dv.getUint32(p + 56, true)}:${n(48)}:${file}`;
					q.maps = [...q.maps.filter((m) => m.end <= start || m.start >= end), this.#map(start, end, n(40), file, key)].sort((x, y) => x.start - y.start);
					q.version = ++this.#spaces;
				}
			} else if (type === 10) { // clone: a thread shares its process, a child starts as a copy. After vfork() the child is here first, and may be another program by now
				const q = this.#procs.get(dv.getUint32(p + 32, true)), child = dv.getUint32(p + 20, true), is = this.#procs.get(child);
				if (q && child === q.tgid) q.others.add(dv.getUint32(p + 16, true));
				if (q && child !== q.tgid && is?.early) is.early = false; // it is here, and may have started another program or ended since
				else if (q && child !== q.tgid && (!is || is.dead)) { this.#start({ ...q, tgid: child, ended: false, dead: false, code: undefined, early: false, parent: q.tgid, others: new Set() }); this.#calls?.child(q.tgid, child, !!(dv.getUint32(p + 24, true) & 0x400), !!(dv.getUint32(p + 24, true) & 0x200)); }
			} else if (type === 11) { // a thread ended. The main one may while others go on
				const q = this.#procs.get(dv.getUint32(p + 16, true)), tid = dv.getUint32(p + 4, true);
				this.#calls?.ended(tid);
				if (q) { if (tid === q.tgid) q.ended = true; else q.others.delete(tid); q.code = dv.getInt32(p + 20, true); q.dead = q.ended && !q.others.size; if (q.dead) this.#o.onProcess?.({ what: "exit", t: Number(dv.getBigUint64(p + 8, true)), tgid: q.tgid, path: q.path, code: q.code, want: q.want }); }
			}
			at = (at + len) >>> 0;
		}
		this.#seen = head;
	}
	#map(start: number, end: number, off: number, file: string, key: string): Map1 {
		let mod = this.#mods.get(key);
		if (!mod) { mod = this.#files.push(file) - 1; this.#mods.set(key, mod); }
		return { start, end, off, file, mod, key };
	}
	/** The programs that run now, for an observer of a machine restored from a snapshot taken here. */
	known(): Known {
		const live = [...this.#procs.values()].filter((p) => !p.dead), wanted = new Set(live.map((p) => p.parent)), here = new Set(live.map((p) => p.tgid));
		// One that has ended counts as long as a child of it runs: program(parent()) has an answer then.
		const procs = [...live, ...[...this.#procs.values()].filter((p) => p.dead && wanted.has(p.tgid)).map((p) => ({ ...p, maps: [] }))];
		return {
			seen: this.#seen < 0 ? undefined : this.#seen, ...(this.#dropped === undefined ? {} : { dropped: this.#dropped }),
			procs: procs.map((p) => ({ tgid: p.tgid, path: p.path, comm: p.comm, ended: !!p.ended, ...(p.dead ? { dead: true } : {}), others: [...p.others], early: !!p.early, ...(p.parent === undefined ? {} : { parent: p.parent }), ...(p.was ? { was: p.was } : {}), maps: p.maps.map(({ start, end, off, file, key }) => ({ start, end, off, file, key })) })),
			files: this.#calls?.known(here), open: this.#calls?.underWay(), ...(this.#o.gate && this.#calls ? { held: this.#calls.held() } : {}),
		};
	}
	#start(p: Proc): void {
		const w = this.#o.programs;
		p.space = p.version = ++this.#spaces;
		if (this.#o.gate && !p.was?.includes(p.path)) p.was = [...(p.was ?? []), p.path];
		p.want = !w || (typeof w === "function" ? w(p) : w.includes(p.path));
		this.#procs.set(p.tgid, p);
		this.history.push({ tgid: p.tgid, path: p.path, space: p.space });
	}
	#ranges(p: Proc): void {
		const code = this.#o.code ?? "program", out: [bigint, bigint, bigint][] = []; // sorted, as the maps are
		for (const m of p.maps) {
			const w = code === "all" || (code === "program" ? m.file === p.path || p.path === "?" : code(m.file, p));
			const spans: Span[] = w === true ? [[0, Infinity]] : w || [], base = BigInt(m.mod) * BASE;
			let at = m.start;
			const add = (to: number, want: boolean): void => {
				if (to > at && want) out.push([BigInt(at), BigInt(to), base + BigInt(m.off + at - m.start)]);
				at = Math.max(at, to);
			};
			for (const [from, to] of [...spans].sort((x, y) => x[0] - y[0])) {
				add(Math.min(m.end, m.start + from - m.off), false);
				add(Math.min(m.end, m.start + to - m.off), true);
			}
			add(m.end, false);
		}
		const t = this.#ex.ranges(out.length);
		if (!t && out.length) throw new Error(`observer: no memory for ${out.length} pieces of code`);
		const dv = new DataView(this.#mem.buffer);
		out.forEach((r, i) => r.forEach((v, k) => dv.setBigUint64(t + 24 * i + 8 * k, v, true)));
		this.#loaded = p.version;
	}
	#flush(b: Uint8Array): void { if (this.#o.onRecords) this.#o.onRecords(b); else this.#chunks.push(b); }

	/** Virtual time on the machine that it watches. */
	now(): number { return this.#host?.now() ?? 0; }
	#read: (() => void) | undefined;
	/** While the machine is stopped: read what its kernel has said about programs since the last time. It would do so when the next one gets the CPU. */
	catchUp(): void { this.#read?.(); }
	/** Hand over the records that wait in the buffer, for onRecords in the order of things. */
	flush(): void { this.#ex?.drain(); }
	/** Take what the recorder still holds. Call it while the machine is stopped, before reading records() or the last onRecords(). */
	finish(): void { this.#ex?.drain(); this.#calls?.finish(); }
	/** The system calls kept so far, in the order they ended (`at` is when they began). */
	calls(): Call[] { return this.#kept; }
	/** Is this process one of `programs`? */
	watches(tgid: number): boolean { return !!this.#procs.get(tgid)?.want; }
	callStats(): CallStats | undefined { return this.#calls?.stats; }
	/** Forget which records were seen, so that `distinct` starts afresh. */
	forget(): void { this.#ex?.forget(); }
	stats(): Stats {
		const v = new BigUint64Array(this.#mem.buffer, this.#ex.stats(), 13), n = Array.from(v, Number);
		return { observed: n[0]!, records: n[1]!, dropped: n[2]!, outside: n[3]!, unknownFlags: n[4]!, wrongWay: n[5]!, gaps: n[6]!, repeatsFull: n[7]!, runs: n[8]!, sites: n[9]!, lost: n[10]!, changed: n[11]!, unseen: n[12]!, missed: this.#missed };
	}
	place(key: bigint): Place { return { file: this.#files[Number(key >> 48n)] ?? "?", offset: Number(key & (BASE - 1n)) }; }
	#site(i: number): { key: bigint; word: number; meta: number; dv: DataView; at: number } {
		const dv = new DataView(this.#mem.buffer), at = this.#ex.sites() + SITE * i;
		return { key: dv.getBigUint64(at, true), word: dv.getUint32(at + 8, true), meta: dv.getUint32(at + 12, true), dv, at };
	}
	/** Every place where something was recorded or left out, by file and offset. */
	sites(): Site[] {
		const out: Site[] = [], n = 1 << (this.#o.size?.sites ?? 15), none = (1n << 64n) - 1n;
		for (let i = 0; i < n; i++) {
			const { key, word, meta, dv, at } = this.#site(i);
			if (!key) continue;
			const u = (o: number): bigint => dv.getBigUint64(at + o, true), near = (k: number): Near | undefined => (u(48 + 8 * k) === none ? undefined : { distance: u(48 + 8 * k), a: u(64 + 8 * k), b: u(80 + 8 * k) });
			out.push({
				id: i, ...this.place(key), word, kind: KIND[meta & 255]!, use: USE[meta >> 8 & 15]!, cond: condOf(meta),
				seen: Number(u(16)), taken: Number(u(24)), kept: Number(u(32)), dropped: Number(u(40)), near: { held: near(1), not: near(0) },
			});
		}
		return out.sort((x, y) => (x.file < y.file ? -1 : x.file > y.file ? 1 : x.offset - y.offset));
	}
	/** The records kept so far, in the order things happened. */
	*records(): Generator<Rec> { yield* this.decode(this.#chunks); }
	/** The program that a process runs, by its path. */
	program(tgid: number): string | undefined { return this.#procs.get(tgid)?.path; }
	/** With a gate: that program, those that the process ran before, and those of the processes that it comes from. */
	lineage(tgid: number): string[] { return this.#procs.get(tgid)?.was ?? []; }
	/** What it ran before counts no more. */
	afresh(tgid: number): void { const p = this.#procs.get(tgid); if (p?.was) p.was = [p.path]; }
	/** What is mapped at an address of a process: which file, and where in it. Only code. */
	where(tgid: number, address: number): Place | undefined { const m = this.#procs.get(tgid)?.maps.find((m) => address >= m.start && address < m.end); return m && m.file.startsWith("/") ? { file: m.file, offset: address - m.start + m.off } : undefined; }
	/** Which process started this one, if that was seen. */
	parent(tgid: number): number | undefined { return this.#procs.get(tgid)?.parent; }
	/** The calls that haven't ended yet. */
	get waiting(): Call[] { return (this.#calls?.underWay() ?? []).flatMap((x) => x.calls.map((o) => o.c)); }
	/** Stats.missed, also before a program has run. */
	get missed(): number { return this.#missed; }
	/** Who had the CPU last: thread and process, or -1. */
	get last(): { tid: number; tgid: number } { return { tid: this.#task[0]!, tgid: this.#task[1]! }; }
	/** Bytes from onRecords, all of them and in order. If they come in several calls, `who` carries over whose they are. */
	*decode(chunks: Iterable<Uint8Array>, who = { tid: 0, tgid: 0 }): Generator<Rec> {
		const cache = new Map<number, { p: Place; word: number }>();
		for (const b of chunks) {
			const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
			for (let at = 0; at < b.length; at += REC) {
				const site = dv.getUint32(at, true), meta = dv.getUint32(at + 4, true), u = (o: number): bigint => dv.getBigUint64(at + o, true), kind = KIND[meta & 255]!;
				if (kind === "task") { who.tid = Number(u(16)); who.tgid = Number(u(24)); continue; }
				let s = cache.get(site);
				if (!s) { const t = this.#site(site); cache.set(site, (s = { p: this.place(t.key), word: t.word })); }
				const c = u(32), use = meta >> 8 & 15, w = meta >> 13 & 7;
				yield {
					site, ...s.p, word: s.word, kind, use: USE[use]!, cond: condOf(meta), taken: !!(meta >> 12 & 1), bits: 8 << w, at: Number(u(8)), ...who,
					a: u(16), b: u(24), c, d: u(40), op: meta >>> 24, compared: use && c && (meta & 255) <= 6 ? this.place(c) : undefined,
				};
			}
		}
	}
}
const condOf = (meta: number): string => {
	const use = meta >> 8 & 15, c = meta >> 16 & 255;
	return use === 2 ? (c ? "nz" : "z") : use === 3 ? (c ? "set" : "clear") : use ? COND[c]! : "";
};

const OPS: Record<string, string> = { eq: "==", ne: "!=", hs: ">=u", lo: "<u", hi: ">u", ls: "<=u", ge: ">=", lt: "<", gt: ">", le: "<=" };
/** A record as one line: `mesh+0x1a2c  0x2a == 0x11  no`. */
export function explain(r: Rec): string {
	const x = (v: bigint): string => (v < 10n ? String(v) : `0x${v.toString(16)}`), where = `${r.file.slice(r.file.lastIndexOf("/") + 1)}+0x${r.offset.toString(16)}`, yes = r.taken ? "yes" : "no";
	const flags = (): string => (r.kind === "sub" ? `${x(r.a)} ${OPS[r.cond] ?? `- ${x(r.b)}:${r.cond}`}${OPS[r.cond] ? ` ${x(r.b)}` : ""}` : `${x(r.a)} ${{ add: "+", and: "&", fp: "fp", carry: "+c" }[r.kind as string] ?? r.kind} ${x(r.b)} : ${r.cond}`);
	const say = r.kind === "zero" ? `${x(r.a)} ${r.cond === "z" ? "==" : "!="} 0` : r.kind === "bit" ? `${x(r.a)} & ${x(r.b)} ${r.cond === "set" ? "!=" : "=="} 0` : r.kind === "vec" ? `vector ${r.c.toString(16)}:${r.a.toString(16)} with ${r.d.toString(16)}:${r.b.toString(16)}`
		: r.kind === "load" ? `[${x(r.a)}]${r.c ? ` index ${x(r.c)}` : ""} is ${r.op & 1 ? "?" : x(r.b)}` : r.kind === "jump" ? `jump to ${x(r.a)}` : r.kind === "diff" ? `${x(r.a)} ${r.op ? "-" : "^"} ${x(r.b)}` : r.kind === "arith" ? `${x(r.a)} ${r.op === 2 ? "/u" : r.op === 3 ? "/" : r.op === 32 ? "&" : "*"} ${x(r.b)}${r.c ? ` + ${x(r.c)}` : ""}`
		: r.kind === "cas" ? `swap if ${x(r.a)} == ${r.op & 1 ? "?" : x(r.b)}` : r.kind === "fixed" ? `an earlier condition of the chain failed : ${r.cond}` : r.kind === "flags" ? `flags ${x(r.a)} : ${r.cond}` : flags();
	return `${where}  ${r.use || r.kind}  ${say}${r.use ? `  ${yes}` : ""}`;
}

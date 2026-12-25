// SPDX-License-Identifier: MIT
// What Bloodline has seen of one world. It is attached to a machine's programs while they run, at any moment, and the program knows nothing of it.
import type { World, Event } from "../../library/src/api.ts";
import type { Observer } from "../../trace/src/observer.ts";
import { ns, type Time } from "../../library/src/time.ts";
import type { Program } from "./elf.ts";
import { Heap, type Layout, type Read, SLAB_HI, SLAB_LO, type Thread } from "./heap.ts";
import { ELSEWHERE, LEFT_OUT, Stacks } from "./stacks.ts";

/** What to look for. */
export interface Look {
	/** Where the program is, once in every so many instructions of the machine's programs. */
	cpu?: number;
	/** Every allocation, and when it was freed. */
	heap?: boolean;
	/** Every call of the functions with these names, "todo.*" say, with when it began and ended. One that the compiler has put into its caller doesn't show. */
	calls?: string[];
	/** @internal For the tests: after every single instruction, see whether a word that matters has changed without a word of it. Slow. */
	audit?: boolean;
}
export interface Sample { t: number; pid: number; tid: number; /** In `stacks`. */ stack: number }
export interface Span { fn: string; pid: number; tid: number; t: number; end: number; /** Instructions of this thread's between the two, those of the functions that it called included. */ instructions: number; /** The registers x0 to x7 as it was called, and x0 as it returned: undefined if it never did. What they mean is up to the function, and a value that is the same in every call the compiler doesn't pass at all. */ args: bigint[]; result: bigint | undefined; depth: number }
export interface Slice { pid: number; tid: number; t: number; end: number }
/** One run of a program: from its first instruction, or from when the look began, to its end. */
export interface Run { pid: number; path: string; machine: string; stacks: Stacks; heap: Heap | undefined; /** Virtual ns. */ from: number; /** Infinity: it goes on. */ to: number; samples: Sample[]; spans: Span[]; slices: Slice[]; /** Retired while it was looked at. */ instructions: number; /** @internal */ root: number }

export class NoFunction extends Error { override name = "NoFunction"; }
/** Far more instructions than a thread runs before the kernel has the processor again: 200,000 at most, in a program that only computes. */
const STAY = 2e7;
const CS = 9_425_344, CAP = 128, TPIDR = 280, HOST = ["malloc", "free", "calloc", "realloc", "posix_memalign", "aligned_alloc", "memalign"];
interface Open { fn: string; /** Where the function is. */ at: number; size: number; sp: number; ret: number; t: number; n: number; ran: number; args: bigint[] }
interface T extends Thread { run: R; open: Open[]; /** Instructions of its own so far. */ ran: number; slice: Slice | undefined; tp: number }
interface R extends Run { bias: number | undefined; threads: Map<number, T>; layout: Layout | undefined }
export interface Layer { attach(h: any): Promise<Record<string, unknown>> }

/** Of one kind of machine memory: the program's words, through its page table. */
class Memory {
	readonly dv: DataView; #base = 0; #tlb = new Map<number, number>();
	/** Of the program that ran last: where its page table is. */ root = 0;
	constructor(buffer: ArrayBufferLike) { this.dv = new DataView(buffer); }
	/** Another stay in user code: the kernel may have mapped something else since. */
	turn(cpu: number): void { this.#base = this.raw(cpu); this.root = this.raw(cpu + 8); if (this.#tlb.size) this.#tlb.clear(); }
	raw(at: number): number { return this.dv.getUint32(at, true) + this.dv.getUint32(at + 4, true) * 4294967296; }
	/** (kw_emu.h: Sv48, as in calls.ts) */
	place(va: number): number {
		if (!(va > 0 && va < 2 ** 48)) return 0;
		const page = Math.floor(va / 4096);
		let p = this.#tlb.get(page);
		if (p === undefined) {
			const base = this.#base;
			let table = this.root;
			p = 0;
			for (let level = 3; level >= 0; level--) {
				const e = base + table + 8 * (Math.floor(page / 512 ** level) % 512), lo = this.dv.getUint32(e, true), hi = this.dv.getUint32(e + 4, true);
				if (!(lo & 1)) return 0;
				table = ((lo >>> 10) + (hi & 0x3fffff) * 4194304) * 4096;
				if (lo & 14) { if (level) return 0; p = base + table; }
			}
			if (!p) return 0;
			this.#tlb.set(page, p);
		}
		return p + (va % 4096);
	}
	/** What a program has at an address, while the machine stands still. */
	copy(root: number, from: number, size: number): Uint8Array {
		const was = this.root, out = new Uint8Array(size);
		this.root = root; this.#tlb.clear();
		try { for (let i = 0; i < size; i++) { const p = this.place(from + i); if (!p) throw new RangeError(`the program has nothing at 0x${(from + i).toString(16)}`); out[i] = this.dv.getUint8(p); } } finally { this.root = was; this.#tlb.clear(); }
		return out;
	}
	reader(): Read { return Object.assign((va: number): number => { const p = va % 8 ? 0 : this.place(va); return p ? this.raw(p) : 0; }, { u32: (va: number): number => { const p = va % 4 ? 0 : this.place(va); return p ? this.dv.getUint32(p, true) : 0; } }); }
}

/** One machine since it was switched on. */
class Lens implements Layer {
	#line: Line; #machine: string; #of: Observer; #wasm: object;
	#ex: any; #m!: Memory; #read!: Read; #h: any; #own!: Uint8Array;
	#runs = new Map<number, R>(); #run: R | undefined; #th: T | undefined;
	#look: Look = {}; #on = false; /** Virtual ns: until then it only waits, and from then on it is over. */ #from = 0; #until = Infinity; #waits = false; #handlers = new Map<number, ((n: number) => void)[]>(); /** What the stops are set for already. */ #armed = new Map<Program, Set<number>>(); /** How much of the observer's history is known. */ #known = 0;
	#x = 0; #cpu = 0; #tid = 0; #n0 = 0; #t0 = 0; /** The thread block as the module has it now. */ #told = 0;
	#stop: { th: T; pc: number; n: number } | undefined; #sampled: R | undefined;
	constructor(line: Line, machine: string, of: Observer, wasm: object) { this.#line = line; this.#machine = machine; this.#of = of; this.#wasm = wasm; }

	async attach(h: any): Promise<Record<string, unknown>> {
		const next = (await this.#of.attach(h)) as Record<string, (...a: any[]) => any>;
		this.#h = h; this.#m = new Memory(h.memory.buffer); this.#read = this.#m.reader();
		const host = {
			enter: (x: number, cpu: number, n: number): void => this.#entered(x, cpu, n), left: (n: number): void => this.#left(n),
			sample: (pc: number, _x: number, _cpu: number, n: number): void => this.#sample(pc, n), undo: (): void => { this.#sampled?.samples.pop(); this.#sampled = undefined; },
			edge: (pc: number, n: number): void => this.#edge(pc, n), at: (pc: number, n: number): void => this.#at(pc, n), wrote: (area: number, ea: number, size: number, pc: number, n: number): void => this.#wrote(area, ea, size, pc, n),
		};
		this.#ex = ((await WebAssembly.instantiate(this.#wasm as any, { env: { memory: h.memory }, next: { enter: next.kw_obs_enter, insn: next.kw_obs_insn, leave: next.kw_obs_leave }, host } as any)) as any).exports;
		this.#own = new Uint8Array(this.#ex.own.buffer);
		if (this.#on) this.set(this.#look, true, this.#from, this.#until);
		return { ...next, kw_obs_task: (tid: number, tgid: number, parent: number) => { next.kw_obs_task!(tid, tgid, parent); this.#begun(); this.#task(tid, tgid); }, kw_obs_enter: this.#ex.enter, kw_obs_insn: this.#ex.insn, kw_obs_leave: this.#ex.leave };
	}
	/** While the machine stands still, or from inside one of its calls. */
	set(look: Look, on: boolean, from = 0, until = Infinity): void {
		const before = this.#on;
		this.#look = look; this.#on = on; this.#from = from; this.#until = until;
		if (!this.#ex) return;
		this.#waits = on && this.#h.now() < from;
		if (before) this.#close();
		this.#runs.clear(); this.#run = this.#th = undefined; this.#handlers.clear(); this.#armed.clear(); this.#own.fill(0); this.#told = 0;
		this.#aim();
		this.#ex.task(0);
		if (on && this.#tid) this.#task(this.#tid, this.#of.last.tgid);
	}
	#aim(stops = 0): void { const on = this.#on && !this.#waits; this.#ex.looks(on ? this.#look.cpu ?? 0 : 0, on ? stops : 0, on && this.#look.heap ? (this.#look.audit ? 2 : 1) : 0); }
	/** Of everything under way: it ends here. */
	#close(t?: number): void { if (!this.#runs.size) return; t ??= this.#line.world.t; for (const r of this.#runs.values()) if (r.to === Infinity) this.#ended(r, t); }
	#ended(r: R, t: number): void { r.to = Math.max(t, r.from); for (const th of r.threads.values()) while (th.open.length) this.#returned(th, th.open.pop()!, r.to, th.ran, undefined); }
	/** @internal */ copy(r: Run, from: number, size: number): Uint8Array { return this.#m.copy(r.root, from, size); }
	/** The kernel's word for it, or the machine's: a process is no more. */
	exit(pid: number | undefined, t: number): void { for (const r of this.#runs.values()) if ((pid === undefined || r.pid === pid) && r.to === Infinity) { this.#ended(r, t); this.#runs.delete(r.pid); } }

	#time(n: number): number { return this.#t0 + (n - this.#n0); }
	/** A process that has started a program anew, be it the same one, is another run. */
	#begun(): void { for (const h = this.#of.history; this.#known < h.length; this.#known++) this.exit(h[this.#known]!.tgid, this.#h.now()); }
	#task(tid: number, tgid: number, t = this.#h.now()): void {
		this.#tid = tid; this.#run = this.#th = undefined;
		if (!this.#on) return;
		const path = this.#of.program(tgid), program = path === undefined ? undefined : this.#line.programs.get(path);
		if (program && this.#waits) return this.#ex.task(1);
		if (program) {
			let r = this.#runs.get(tgid);
			if (r && r.path !== path) { this.exit(tgid, t); r = undefined; }
			if (!r) this.#runs.set(tgid, (r = this.#begin(tgid, path!, program, t)));
			this.#run = r;
			this.#th = r.threads.get(tid);
			if (!this.#th) r.threads.set(tid, (this.#th = { tid, tls: 0, tp: -1, cells: undefined, asked: undefined, owed: [], redo: 0, run: r, open: [], ran: 0, slice: undefined }));
		}
		this.#ex.task(+!!this.#run);
	}
	#begin(pid: number, path: string, program: Program, t: number): R {
		const stacks = this.#line.stacks(program), datum = (n: string): number => program.datum(n) ?? NaN;
		let layout: Layout | undefined;
		if (this.#look.heap) {
			const b = Math.max(16, program.tls?.align ?? 16); // the thread block follows two words of the C library's, whose address the register has
			layout = { rt: b + datum("__blood_rt_tls"), allocs: b + datum("__blood_heap_allocs"), bytes: b + datum("__blood_heap_bytes"), root: datum("__blood_rt_root") };
		}
		const r: R = { pid, path, machine: this.#machine, stacks, heap: layout && new Heap(this.#read, layout), layout, from: t, to: Infinity, samples: [], spans: [], slices: [], instructions: 0, root: 0, bias: undefined, threads: new Map() };
		this.#line.runs.push(r);
		return r;
	}
	/** Where the program lies in memory: from the first instruction of it that runs. */
	#settle(r: R, pc: number): boolean {
		if (r.bias !== undefined) return true;
		const at = this.#of.where(r.pid, pc), p = r.stacks.program, a = at?.file === r.path ? p.address(at.offset) : undefined;
		if (a === undefined) return false;
		const bias = (r.bias = pc - a);
		if (r.heap) { r.layout!.root += bias; r.heap.survey(); }
		// Once for all runs of this program that lie at this place, two copies at the same time or a child of fork(): whose turn it is says the thread.
		const set = this.#armed.get(p) ?? new Set<number>(); this.#armed.set(p, set);
		if (set.has(bias)) return true;
		set.add(bias);
		const stop = (at: number, f: (n: number, th: T, r: R) => void): void => this.#watch(at + bias, (n) => { const th = this.#th!, r = th.run; if (r.stacks.program === p && r.bias === bias) f(n, th, r); });
		if (this.#look.heap) {
			for (const name of HOST) { const at = p.find(name); if (at !== undefined) stop(at, (n, th, r) => { const ret = this.#x64(30); if (th.cells && r.heap!.ask(th, name, [this.#x64(0), this.#x64(1), this.#x64(2)], this.#x64(31), ret, this.#time(n), () => this.#stack(r, this.#pc))) this.#watch(ret, this.#back); }); }
		}
		for (const f of new Map((this.#look.calls ?? []).flatMap((x) => p.named(x)).map((f) => [f.at, f])).values()) stop(f.at, (n, th, r) => {
			const ret = this.#x64(30), sp = this.#x64(31);
			this.#unwound(th, sp, n);
			// From the same place on the stack, and going back elsewhere: the one before is over, but for a function that calls another before it has moved the stack pointer (sigsetjmp).
			for (let o; (o = th.open.at(-1)) && o.sp === sp && o.ret !== ret && !(ret > o.at && ret <= o.at + o.size); ) { th.open.pop(); this.#returned(th, o, this.#time(n), this.#ran(th, n), undefined); }
			th.open.push({ fn: f.name, at: f.at + r.bias!, size: f.size, sp, ret, t: this.#time(n), n, ran: this.#ran(th, n), args: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => this.#big(i)) });
			this.#watch(ret, this.#back);
		});
		return true;
	}
	#pc = 0;
	#big(i: number): bigint { return this.#m.dv.getBigUint64(this.#x + 8 * i, true); }
	#x64(i: number): number { return this.#m.raw(this.#x + 8 * i); }
	#watch(at: number, f: (n: number) => void): void {
		const k = Math.floor(at / 4) & 0xfffff, was = this.#handlers.get(at);
		if (was?.includes(f)) return;
		// An address can be more than one: malloc is the heap's and may be named too, and where one function ends its caller's call another can begin. What ends comes first.
		if (!was) this.#handlers.set(at, [f]); else if (f === this.#back) was.unshift(f); else was.push(f);
		this.#own[65536 + (k >> 3)]! |= 1 << (k & 7);
		this.#aim(1);
	}
	/** Somewhere that a call returns to. */
	#back = (n: number): void => {
		const th = this.#th!, sp = this.#x64(31), a = th.asked;
		if (a && a.ret === this.#pc && a.sp === sp) th.run.heap!.answer(th, this.#x64(0), this.#time(n));
		this.#unwound(th, sp, n);
		// More than one, if the last thing that a function did was to jump to another: that one returns for both.
		for (let o; (o = th.open.at(-1)) && o.ret === this.#pc && o.sp === sp; ) { th.open.pop(); this.#returned(th, o, this.#time(n), this.#ran(th, n), this.#big(0)); }
	};
	/** Functions that a jump out of them has ended. */
	#unwound(th: T, sp: number, n: number): void { while (th.open.length && th.open.at(-1)!.sp < sp) this.#returned(th, th.open.pop()!, this.#time(n), this.#ran(th, n), undefined); }
	#returned(th: T, o: Open, t: number, ran: number, result: bigint | undefined): void { th.run.spans.push({ fn: o.fn, pid: th.run.pid, tid: th.tid, t: o.t, end: t, instructions: ran - o.ran, args: o.args, result, depth: th.open.length }); }
	#ran(th: T, n: number): number { return th.ran + (n - this.#n0); }

	#entered(x: number, cpu: number, n: number): void {
		this.#x = x; this.#cpu = cpu; this.#n0 = n; this.#t0 = this.#h.now(); this.#m.turn(cpu);
		if (this.#waits) {
			// It may begin within this stay: then from that instruction on.
			if (this.#t0 < this.#from) { this.#ex.edge(this.#from - this.#t0 < STAY ? n + this.#from - this.#t0 : -1); return; }
			this.#waits = false; this.#aim(); this.#task(this.#tid, this.#of.last.tgid);
		}
		if (this.#t0 >= this.#until) return this.#over();
		this.#ex.edge(this.#until - this.#t0 < STAY ? n + this.#until - this.#t0 : -1);
		this.#here();
	}
	#over(): void { this.#close(this.#until); this.#runs.clear(); this.#run = this.#th = undefined; this.#on = false; this.#aim(); this.#ex.edge(-1); this.#ex.task(0); }
	/** The first instruction of the part, or the first after it, in the middle of a stay. */
	#edge(pc: number, n: number): void {
		if (!this.#waits) { this.#left(n); return this.#over(); }
		this.#t0 = this.#time(n); this.#n0 = n; this.#waits = false; this.#aim(); this.#task(this.#tid, this.#of.last.tgid, this.#t0);
		if (this.#t0 >= this.#until) return this.#over();
		this.#ex.edge(this.#until - this.#t0 < STAY ? n + this.#until - this.#t0 : -1);
		this.#here(pc);
	}
	#here(pc = this.#m.raw(this.#x + 256)): void {
		const r = this.#run!, th = this.#th!;
		r.root = this.#m.root;
		if (!this.#settle(r, pc)) return;
		this.#block(r, th);
	}
	/** Where this thread's block is, and what to be told of. */
	#block(r: R, th: T): void {
		const h = r.heap, l = r.layout;
		if (!h || !l) return;
		const tp = this.#m.raw(this.#x + TPIDR);
		// Only a thread itself writes to its counters. If they aren't what they were, this is another one that got the number of one that has ended, or its block is gone already (a detached thread's last steps).
		if (tp !== th.tp || (th.cells && !h.same(th))) { if (tp === th.tp) { th.open = []; th.owed = []; th.asked = undefined; } th.tp = tp; th.tls = tp; th.cells = undefined; if (tp && this.#m.place(tp + l.rt)) h.begin(th); }
		const words = th.cells ? Heap.words(l) : [], size = words.length ? Math.max(...words) + 8 : 0;
		if (this.#told !== size) { this.#own.fill(0, 0, 65536); for (const w of words) this.#own[16 + w / 8] = 1; this.#told = size; }
		this.#ex.tls(th.tls, size);
		this.#ex.root(l.root + SLAB_LO, SLAB_HI + 8 - SLAB_LO);
		this.#ex.slabs(...h.range());
		this.#ex.ext(...h.table(th));
	}
	#left(n: number): void {
		if (!this.#run) return;
		const th = this.#th!, r = this.#run!, t = this.#time(n);
		if (this.#stop && this.#stop.n === n) this.#stop.th.redo = this.#stop.pc;
		this.#stop = undefined;
		this.#sampled = undefined;
		r.heap?.tally(th);
		th.ran += n - this.#n0; r.instructions += n - this.#n0;
		// Two stays with less than a microsecond between them are one: the kernel had something small to do.
		const s = r.slices.at(-1);
		if (s && s.tid === th.tid && this.#t0 - s.end < 1000) s.end = t; else r.slices.push({ pid: r.pid, tid: th.tid, t: this.#t0, end: t });
		this.#n0 = n; this.#t0 = t;
	}
	#sample(pc: number, n: number): void {
		const r = this.#run!;
		if (r.bias === undefined) { this.#sampled = undefined; return; }
		r.samples.push({ t: this.#time(n), pid: r.pid, tid: this.#tid, stack: this.#stack(r, pc) });
		this.#sampled = r;
	}
	#at(pc: number, n: number): void {
		const f = this.#handlers.get(pc), th = this.#th!;
		if (!f) return;
		if (th.redo === pc) { th.redo = 0; return; }
		this.#pc = pc;
		this.#stop = { th, pc, n };
		for (const g of f.slice()) g(n);
	}
	#wrote(area: number, ea: number, size: number, pc: number, n: number): void {
		const r = this.#run!, th = this.#th!, h = r.heap;
		if (!h || !r.layout || r.bias === undefined) return;
		const t = this.#time(n);
		if (area === 6) { if (th.cells) h.audit(th); return; }
		if (area === 5) return this.#block(r, th);
		if (area === 4) return this.#ex.slabs(...h.range());
		if (!th.cells) return;
		if (area === 1) { const ext = th.cells.ext; h.tls(th, ea, size, t, () => this.#stack(r, pc)); if (th.cells.ext !== ext) this.#ex.ext(...h.table(th)); }
		else if (area === 2) h.ext(th, ea, size, t);
		else if (area === 3) h.slab(th, ea, size, t);
	}
	/** Who called whom, from the list of open calls that the kernel's emulator keeps for each thread. (As in ../../trace/src/profile.ts, which says why.) */
	#stack(r: R, pc: number): number {
		const m = this.#m, p = r.stacks, bias = r.bias!, lo = p.program.start, hi = p.program.end, place = (at: number): number => { const a = at - bias; return a >= lo && a < hi ? a : ELSEWHERE; };
		const sp = this.#x64(31), lr = this.#x64(30), cs = m.raw(this.#cpu + CS), there = cs % 8 === 0 && cs > 0 && cs < m.dv.byteLength - 32 && m.dv.getUint32(cs + 12, true) === CAP, list = there ? m.raw(cs + 16) : 0;
		if (!list) return p.push(p.push(0, LEFT_OUT), place(pc));
		let n = m.dv.getUint32(cs, true);
		if (n > CAP && m.raw(list + 16 * (CAP - 1) + 8) < sp) n = CAP;
		if (n <= CAP) while (n && m.raw(list + 16 * (n - 1) + 8) < sp) n--;
		const cut = n > CAP;
		if (cut) n = CAP;
		const calls: number[] = [];
		for (let below = sp, first = true; n--; first = false) {
			const back = m.raw(list + 16 * n), from = m.raw(list + 16 * n + 8);
			if (from < below || (from === below && !(first && back === lr))) continue;
			below = from;
			calls.push(back - 4);
		}
		let id = cut ? p.push(0, LEFT_OUT) : 0;
		for (let i = calls.length - 1; i >= 0; i--) id = p.push(id, place(calls[i]!));
		return p.push(id, place(pc));
	}
}

/** All that Bloodline has seen of a world. */
export class Line {
	readonly world: World; readonly programs: Map<string, Program>;
	readonly runs: Run[] = [];
	/** What the kernel had to do for the programs, and what they printed. */
	readonly events: Event[] = [];
	#wasm: object; #lenses = new Map<string, Lens>(); #stacks = new Map<Program, Stacks>(); #look: Look | undefined; #when: [number, number] = [0, Infinity];
	/** @internal */ constructor(world: World, programs: Map<string, Program>, wasm: object, look?: Look, o: { from?: Time; until?: Time } = {}) {
		this.world = world; this.programs = programs; this.#wasm = wasm; this.#look = look;
		if (look) { this.#look = undefined; this.attach(look, o); }
		world.on("all", (e) => this.#heard(e));
	}
	/** @internal */ lens(machine: string, observer: Observer): Layer {
		const l = new Lens(this, machine, observer, this.#wasm);
		if (this.#look) l.set(this.#look, true, ...this.#when);
		this.#lenses.set(machine, l);
		return l;
	}
	/** @internal */ stacks(p: Program): Stacks { let s = this.#stacks.get(p); if (!s) this.#stacks.set(p, (s = new Stacks(p))); return s; }
	get attached(): boolean { return !!this.#look; }

	/** From now on, or when `from` comes, look for this. The programs may be running already: they needn't start again, and nothing in them changes. */
	attach(look: Look, o: { from?: Time; until?: Time } = {}): this {
		for (const k of Object.keys(look)) if (!["cpu", "heap", "calls", "audit"].includes(k)) throw new TypeError(`attach() has no setting ${JSON.stringify(k)}. It takes cpu, heap, calls`);
		if (look.cpu !== undefined && !(Number.isSafeInteger(look.cpu) && look.cpu > 0)) throw new RangeError(`cpu: one sample in so many instructions, a whole number from 1, not ${JSON.stringify(look.cpu)}`);
		if (this.#look) throw new Error("it is attached already: detach() first");
		this.#fits(look);
		this.#look = { ...look };
		this.#when = [o.from === undefined ? 0 : ns(o.from), o.until === undefined ? Infinity : ns(o.until)];
		for (const l of this.#lenses.values()) l.set(this.#look, true, ...this.#when);
		return this;
	}
	/** What can't be had is said before anything runs. */
	#fits(look: Look): void {
		for (const pattern of look.calls ?? []) if (![...this.programs.values()].some((p) => p.named(pattern).length)) throw new NoFunction(`no program has a function ${JSON.stringify(pattern)} of its own: the compiler may have put it into its callers`);
		if (!look.heap) return;
		for (const [path, p] of this.programs) {
			if (["__blood_rt_tls", "__blood_heap_allocs", "__blood_heap_bytes", "__blood_rt_root"].some((n) => p.datum(n) === undefined)) throw new Error(`${path}: its file doesn't say where Blood's runtime keeps its lists. Give the names that belong to it (README.md, "Names")`);
			if (p.find("malloc") === undefined) throw new Error(`${path}: the C library isn't in the program, so what it gives and takes doesn't show. The heap can be seen of a static program, as Blood makes them for Linux with musl`);
		}
	}
	/** Look no more. The programs run on at full speed, and what was seen stays. */
	detach(): this { if (this.#look) { this.#look = undefined; for (const l of this.#lenses.values()) l.set({}, false); } return this; }

	/** What a program has in memory at this moment, while the world stands still: at the address of a block, say. */
	memory(run: Run, address: number, size: number): Uint8Array { if (run.to !== Infinity) throw new Error("nobody looks at this program any more, or it has ended"); return this.#lenses.get(run.machine)!.copy(run, address, size); }

	#heard(e: Event): void {
		if (e.type === "exit") this.#lenses.get(e.machine)?.exit(e.pid, e.t);
		if (e.type === "power" || e.type === "end") this.#lenses.get(e.machine)?.exit(undefined, e.t);
		if (!this.#look || e.t < this.#when[0] || e.t >= this.#when[1]) return;
		if ("program" in e && e.program !== undefined && !this.programs.has(e.program)) return;
		if (e.type === "call" || e.type === "start" || e.type === "exit" || e.type === "output" || e.type === "power" || e.type === "end") this.events.push(e);
	}
}

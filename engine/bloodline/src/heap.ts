// SPDX-License-Identifier: MIT
// The heap of one running Blood program, seen from outside.
//
// Blood's runtime (std/rt/mem.blood, buf.blood, slab.blood, of Blood 0.0.22) allocates like this:
//   - Blocks of 32 and 64 bytes, and boxes of 16, come from slabs of 16 KiB. The others of up to 4,104 bytes, in 13 sizes, and the larger ones of any size, come from the C library.
//   - Each thread keeps lists of free blocks, one for each size, whose heads are in its thread block or in a table that this leads to. To take a block is to move a head on.
//   - For every block that it hands to the program it adds 1 to one counter of the thread, and the block's size to another.
// So an allocation is a change of the second counter: there is no way past it, however much the compiler has put into the function that asked. Which block it was follows
// from what left a list, a slab or the C library just then, and a block that comes to one of these has been freed.
//
// The counters are also the check: the program itself says how much it has allocated. (check())

/** What there is to know of one allocation, by number. */
export interface Blocks { size: number[]; /** Where from: a stack. */ stack: number[]; tid: number[]; /** Virtual ns. */ born: number[]; /** Infinity: it is still held. */ died: number[]; /** 0: it isn't known which block it was, so neither when it was freed. */ address: number[] }
/** Reads the program's memory, 0 where there is nothing: 8 bytes (exact below 2 ** 53, as addresses and counters are), or 4. */
export interface Read { (address: number): number; u32(address: number): number }

/** Which words of a thread's block matter, from its beginning. */
export interface Layout { /** RtTls */ rt: number; allocs: number; bytes: number; /** RtRoot, as an address. */ root: number }
const HEAD_0 = 8, HEAD_1 = 16, EXT = 24, BOX = 320, EXT_BYTES = 256, STASH_AT = 240, STASH_N = 248, CLASSES = 15;
export const SLAB = 16384, CHUNK = 1048576, HEADER = 384, BUMP = 24, CLASS = 56, BITS = 128, RFREED = 256, SLAB_LO = 320, SLAB_HI = 328, L1 = 512;
/** Of a whole block, by class: slab.blood and buf.blood's alloc_size(). */
export const SIZES = [32, 64, ...Array.from({ length: 13 }, (_, i) => ((((i + 2) & 1) + 2) << (((i + 2) >> 1) + 4)) + 8)];
/** Of the block that a request gets: the smallest that holds it. The counters are told of the request, in most places. */
const whole = (size: number): number => SIZES.find((s) => s >= size) ?? size;
/** By what a slab's CLASS word says, less 1. */
const OF_SLAB = [32, 64, 16];

interface Cells { heads: Float64Array; box: number; ext: number; stash: number; allocs: number; bytes: number; /** The counters, as they were when the thread last left the processor. */ was: [number, number] }
interface Slab { size: number; bump: number; /** Listed as free, then freed by another thread: 32 words of 32 bits each. */ bits: Uint32Array }
interface Owed { size: number; i: number }
interface Hand { size: number; tid: number; /** From the C library: the stack that asked. */ stack: number; t: number }
/** A call of the C library's under way. */
interface Asked { ret: number; sp: number; size: number; old: number; out: number; stack: number }
export interface Thread { tid: number; tls: number; cells: Cells | undefined; asked: Asked | undefined; owed: Owed[]; /** An instruction where it stood, that will be seen again. */ redo: number }

export class Heap {
	readonly blocks: Blocks = { size: [], stack: [], tid: [], born: [], died: [], address: [] };
	/** What the program's own counters have grown by, and what was seen of it: changes of the first, and the sizes of the allocations. */
	readonly told = { allocs: 0, bytes: 0 }; readonly seen = { allocs: 0, bytes: 0 };
	/** Frees of blocks that were there before the look began. */
	before = 0;
	/** Blocks that were given out again without a free having shown: it must have come before that, at the latest just then. */
	missed = 0;
	#live = new Map<number, number>();
	/** Left its list and not charged yet, or never: what the runtime takes for itself, and other callers of the C library's. */
	#hand = new Map<number, Hand>(); /** In a list or a slab, free. */ #listed = new Set<number>(); #of = new Map<number, number[]>();
	#slabs = new Map<number, Slab>();
	#read: Read; #at: Layout; /** Where thread blocks are or were: a new thread often gets the place of one that has ended. */ #threads = new Set<number>();
	constructor(read: Read, at: Layout) { this.#read = read; this.#at = at; }

	/** The words of the thread block to be told of, from its beginning. */
	static words(at: Layout): number[] { return [at.rt + HEAD_0, at.rt + HEAD_1, at.rt + EXT, at.rt + BOX, at.allocs, at.bytes]; }
	/** Address and size of the table that the thread block leads to. */
	table(th: Thread): [number, number] { return [th.cells?.ext ?? 0, th.cells && th.cells.ext >= 8 ? EXT_BYTES : 0]; }
	/** From where to where there are slabs. */
	range(): [number, number] { const lo = this.#read(this.#at.root + SLAB_LO); return [lo, Math.max(0, this.#read(this.#at.root + SLAB_HI) - lo)]; }

	/** How it is now: of a thread that runs for the first time since the look began. */
	begin(th: Thread): void {
		const r = this.#read, b = th.tls, ext = r(b + this.#at.rt + EXT), heads = new Float64Array(CLASSES);
		heads[0] = r(b + this.#at.rt + HEAD_0); heads[1] = r(b + this.#at.rt + HEAD_1);
		if (ext >= 8) for (let k = 2; k < CLASSES; k++) heads[k] = r(ext + 8 * k);
		this.#threads.add(b);
		th.cells = { heads, ext, box: r(b + this.#at.rt + BOX), stash: ext >= 8 ? r(ext + STASH_N) : 0, allocs: r(b + this.#at.allocs), bytes: r(b + this.#at.bytes), was: [r(b + this.#at.allocs), r(b + this.#at.bytes)] };
	}
	/** Are its counters what this thread left there? */
	same(th: Thread): boolean { return this.#read(th.tls + this.#at.allocs) === th.cells!.allocs && this.#read(th.tls + this.#at.bytes) === th.cells!.bytes; }
	/** The thread leaves the processor: what do its counters say? They are read here and compared with what was seen of them, so an allocation that nobody told of shows. */
	tally(th: Thread): void {
		const c = th.cells, a = this.#read(th.tls + this.#at.allocs), b = this.#read(th.tls + this.#at.bytes);
		if (!c) return;
		this.told.allocs += a - c.was[0]; this.told.bytes += b - c.was[1]; c.was = [a, b];
	}
	/** Is this one of the pieces of 1 MiB that slabs are in? Between two of them there can be anything, blocks of the C library's too. Blood asks the same table before it takes a block for a slab's. */
	#chunk(at: number): boolean {
		const l2 = this.#read(this.#at.root + L1 + 8 * (Math.floor(at / 2 ** 42) % 64)), i = Math.floor(at / CHUNK) % (524288 * 8);
		return !!l2 && ((this.#read.u32(l2 + 4 * Math.floor(i / 32)) >>> (i % 32)) & 1) === 1;
	}
	/** The slabs that there are already. */
	survey(): void {
		const [lo, n] = this.range();
		for (let c = lo; c < lo + n; c += CHUNK) if (this.#chunk(c)) for (let s = c + SLAB; s < c + CHUNK; s += SLAB) if (this.#read(s + CLASS)) this.#slabs.set(s, this.#slab(s));
	}
	#slab(s: number): Slab {
		const bits = new Uint32Array(64);
		for (let i = 0; i < 64; i++) bits[i] = this.#read.u32(s + BITS + 4 * i);
		return { size: OF_SLAB[this.#read(s + CLASS) - 1] ?? 0, bump: this.#read(s + BUMP), bits };
	}

	/** Where a free block's first word leads. Those of boxes are plain, the others mixed with their own address. */
	#next(block: number, box: boolean): number {
		const lo = this.#read.u32(block), hi = this.#read.u32(block + 4);
		if (box) return hi * 4294967296 + lo;
		const k = Math.floor(block / 4096);
		return ((hi ^ Math.floor(k / 4294967296)) >>> 0) * 4294967296 + ((lo ^ (k % 4294967296)) >>> 0);
	}

	// ---- blocks ---------------------------------------------------------------------------------------------------------------------------

	/** The program can't use it any more. */
	idle(block: number, t: number, fromHost = false): void {
		if (this.#hand.delete(block)) return;
		const i = this.#live.get(block);
		if (i !== undefined) { this.blocks.died[i] = t; this.#live.delete(block); }
		// The C library gets a block that a list held, or one that is older than the look.
		if (!fromHost) this.#listed.add(block); else if (!this.#listed.delete(block) && i === undefined) this.before++;
	}
	/** It has left where free blocks are. */
	#taken(th: Thread, block: number, size: number, t: number, stack = 0): void {
		const i = this.#live.get(block);
		if (i !== undefined) { this.blocks.died[i] = t; this.#live.delete(block); this.missed++; }
		this.#listed.delete(block);
		// The compiler may have put the counter's change before the list's.
		const o = th.owed.findIndex((x) => x.size === size || whole(x.size) === size);
		if (o >= 0) { this.#is(th.owed.splice(o, 1)[0]!.i, block); return; }
		this.#hand.set(block, { size, tid: th.tid, stack, t });
		const l = this.#of.get(size);
		if (l) l.push(block); else this.#of.set(size, [block]);
	}
	#is(i: number, block: number): void { this.blocks.address[i] = block; this.#live.set(block, i); }
	/** The newest of that size that this thread has in hand. */
	#pick(th: Thread, size: number): number | undefined {
		const l = this.#of.get(size);
		for (let i = (l?.length ?? 0) - 1; i >= 0; i--) {
			const b = l![i]!, h = this.#hand.get(b);
			if (!h || h.size !== size) { l!.splice(i, 1); continue; }
			if (h.tid !== th.tid) continue;
			l!.splice(i, 1); this.#hand.delete(b);
			return b;
		}
		return undefined;
	}
	#charged(th: Thread, size: number, t: number, stack: () => number): void {
		const one = (size: number, block: number | undefined): void => {
			const b = this.blocks, i = b.size.length;
			b.size.push(size); b.stack.push(stack()); b.tid.push(th.tid); b.born.push(t); b.died.push(Infinity); b.address.push(0);
			this.seen.bytes += size;
			if (block !== undefined) this.#is(i, block); else th.owed.push({ size, i });
		};
		const b = this.#pick(th, size) ?? this.#pick(th, whole(size));
		if (b !== undefined) return one(size, b);
		// Two or three that the compiler has made one addition of.
		const mine = [...this.#hand].filter(([, h]) => h.tid === th.tid && h.size < size).slice(-24).reverse();
		for (const [x, p] of mine) for (const [y, q] of mine) {
			if (x === y) continue;
			const rest = size - p.size - q.size, z = rest > 0 ? mine.find(([z, h]) => z !== x && z !== y && h.size === rest) : undefined;
			if (rest && !z) continue;
			for (const [a, h] of [[x, p], [y, q], ...(z ? [z] : [])] as [number, Hand][]) { this.#hand.delete(a); one(h.size, a); }
			return;
		}
		one(size, undefined);
	}

	// ---- what the lens tells ----------------------------------------------------------------------------------------------------------------

	#moved(th: Thread, k: number, old: number, now: number, t: number): void {
		if (old === now) return;
		const box = k < 0, size = box ? 16 : SIZES[k]!, next = (b: number): number => this.#next(b, box);
		if (now >= 16 && next(now) === old) return this.idle(now, t);
		if (old >= 16) {
			const was = next(old);
			if (was === now) return this.#taken(th, old, size, t);
			if (now >= 16 && next(now) === was) { this.idle(now, t); this.#taken(th, old, size, t); return; }
		}
		// A list that was made elsewhere: of blocks from a slab, or one that was put aside.
		if (now >= 16) { const all = [now]; for (let b = next(now); b >= 16 && b !== old && all.length < 1100; b = next(b)) all.push(b); if (all.length < 1100 && !old) for (const b of all) this.idle(b, t); else this.idle(now, t); }
	}
	/** An instruction has written to `size` bytes of the thread block. */
	tls(th: Thread, from: number, size: number, t: number, stack: () => number): void {
		const c = th.cells!, r = this.#read, hit = (at: number): boolean => th.tls + at < from + size && th.tls + at + 8 > from, rt = this.#at.rt;
		if (hit(rt + EXT)) { const v = r(th.tls + rt + EXT); if (v !== c.ext) { c.ext = v; for (let k = 2; k < CLASSES; k++) c.heads[k] = v >= 8 ? r(v + 8 * k) : 0; c.stash = v >= 8 ? r(v + STASH_N) : 0; } }
		for (const k of [0, 1]) if (hit(rt + HEAD_0 + 8 * k)) { const v = r(th.tls + rt + HEAD_0 + 8 * k), old = c.heads[k]!; c.heads[k] = v; this.#moved(th, k, old, v, t); }
		if (hit(rt + BOX)) { const v = r(th.tls + rt + BOX), old = c.box; c.box = v; this.#moved(th, -1, old, v, t); }
		if (hit(this.#at.allocs)) { const v = r(th.tls + this.#at.allocs); this.seen.allocs += v - c.allocs; c.allocs = v; }
		if (hit(this.#at.bytes)) { const v = r(th.tls + this.#at.bytes), d = v - c.bytes; c.bytes = v; if (d > 0) this.#charged(th, d, t, stack); }
	}
	/** Or of the table that it leads to. */
	ext(th: Thread, from: number, size: number, t: number): void {
		const c = th.cells!, r = this.#read;
		for (let w = Math.max(0, Math.floor((from - c.ext) / 8)); w * 8 < Math.min(EXT_BYTES, from + size - c.ext); w++) {
			if (w >= 2 && w < CLASSES) { const v = r(c.ext + 8 * w), old = c.heads[w]!; c.heads[w] = v; this.#moved(th, w, old, v, t); }
			if (w === STASH_N / 8) { const v = r(c.ext + STASH_N); if (v === c.stash - 1) { const b = r(r(c.ext + STASH_AT) + 8 * v); if (b >= 16) this.#taken(th, b, 16, t); } c.stash = v; }
		}
	}
	/** Or of a slab's header. */
	slab(th: Thread, from: number, size: number, t: number): void {
		const s = from - (from % SLAB), to = from + size - s;
		if (s % CHUNK === 0 || !this.#chunk(s)) { this.#slabs.delete(s); return; }
		let x = this.#slabs.get(s);
		if (!x) this.#slabs.set(s, (x = { size: 0, bump: Math.min(HEADER, this.#read(s + BUMP)), bits: new Uint32Array(64) }));
		const at = from - s;
		if (at < CLASS + 8 && to > CLASS) x.size = OF_SLAB[this.#read(s + CLASS) - 1] ?? 0;
		if (at < BUMP + 8 && to > BUMP) {
			const v = this.#read(s + BUMP);
			if (v < x.bump) { for (let b = s + HEADER; x.size && b < s + SLAB; b += x.size) this.#hand.delete(b); } // it begins anew: its bits are cleared next, and that says nothing of blocks
			else if (x.size) for (let b = Math.max(HEADER, x.bump); b < v; b += x.size) this.#taken(th, s + b, x.size, t);
			x.bump = v;
		}
		for (let w = Math.max(0, Math.floor((at - BITS) / 4)); BITS + 4 * w < to && w < 64; w++) {
			const v = this.#read.u32(s + BITS + 4 * w), d = (v ^ x.bits[w]!) >>> 0;
			if (!d) continue;
			x.bits[w] = v;
			for (let i = 0; i < 32; i++) if (d & (1 << i)) {
				const b = s + HEADER + x.size * (32 * (w % 32) + i), on = !!(v & (1 << i));
				if (!x.size) continue;
				if (on) this.idle(b, t); else if (w < 32 && b < s + x.bump) this.#taken(th, b, x.size, t);
			}
		}
	}

	/** @internal For the tests: all that this file believes of the lists, against what they are. */
	audit(th: Thread): void {
		const c = th.cells!, r = this.#read, b = th.tls + this.#at.rt, bad = (what: string): void => { if (this.astray.length < 20) this.astray.push(what); };
		this.audits++;
		if (r(b + HEAD_0) !== c.heads[0] || r(b + HEAD_1) !== c.heads[1] || r(b + BOX) !== c.box || r(b + EXT) !== c.ext || r(th.tls + this.#at.allocs) !== c.allocs || r(th.tls + this.#at.bytes) !== c.bytes) bad("the thread block");
		if (c.ext >= 8) { for (let k = 2; k < CLASSES; k++) if (r(c.ext + 8 * k) !== c.heads[k]) bad(`list ${k}`); if (r(c.ext + STASH_N) !== c.stash) bad("the stash"); }
		// Of the slabs one, in turns: a write that was missed stays different.
		if (this.#turn.length < this.#slabs.size) this.#turn = [...this.#slabs.keys()];
		const s = this.#turn[this.audits % this.#turn.length]!, x = this.#slabs.get(s);
		if (x && this.#chunk(s) && r(s + CLASS) /* otherwise given back to the kernel, which empties it */) { if (r(s + BUMP) !== x.bump) bad(`the end of slab ${s.toString(16)}`); for (let w = 0; w < 64; w++) if (r.u32(s + BITS + 4 * w) !== x.bits[w]) bad(`word ${w} of the bits of slab ${s.toString(16)}: ${r.u32(s + BITS + 4 * w)}, not ${x.bits[w]}`); }
	}
	#turn: number[] = [];
	/** @internal */ audits = 0; /** @internal */ astray: string[] = [];

	// ---- the C library ---------------------------------------------------------------------------------------------------------------------

	/** One of its functions begins. `x`: its arguments. */
	ask(th: Thread, what: string, x: number[], sp: number, ret: number, t: number, stack: () => number): boolean {
		if (th.asked && sp <= th.asked.sp) return false; // one of them calls another
		th.asked = undefined;
		if (what === "free") { if (x[0]) { this.idle(x[0]!, t, true); th.asked = { ret, sp, size: -1, old: 0, out: 0, stack: 0 }; } return true; }
		const size = what === "calloc" ? x[0]! * x[1]! : what === "malloc" ? x[0]! : what === "posix_memalign" ? x[2]! : x[1]!;
		th.asked = { ret, sp, size, old: what === "realloc" ? x[0]! : 0, out: what === "posix_memalign" ? x[0]! : 0, stack: stack() };
		return true;
	}
	/** It has come back to where it was called from. */
	answer(th: Thread, x0: number, t: number): void {
		const a = th.asked!; th.asked = undefined;
		if (a.size < 0) return;
		const block = a.out ? (x0 ? 0 : this.#read(a.out)) : x0;
		if (!block) return;
		if (a.old) this.idle(a.old, t, true);
		this.#taken(th, block, a.size, t, a.stack);
	}

	/** What the runtime and the C library's other callers hold that the program's counters don't have. */
	uncounted(): { size: number; stack: number; born: number }[] { return [...this.#hand.values()].filter((h) => h.stack).map((h) => ({ size: h.size, stack: h.stack, born: h.t })); }
	/** What must be true of the count: the program's own counters say the same. (A thread that has counted a block and not its size yet, or the other way round, is in the middle of an allocation.) */
	agrees(): boolean { return this.told.allocs === this.seen.allocs && Math.abs(this.told.allocs - this.blocks.size.length) <= this.#threads.size && this.told.bytes === this.seen.bytes; }
	/** Of all allocations, those whose block wasn't found: how long they are held isn't known. */
	unplaced(): number { let n = 0; for (const a of this.blocks.address) if (!a) n++; return n; }
}

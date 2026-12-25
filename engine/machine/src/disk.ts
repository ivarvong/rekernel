// SPDX-License-Identifier: MIT
// A virtual disk with a write cache that can lose power. Blocks are immutable once stored, so a snapshot of a disk is a
// copy of two maps.
import { Hash64, Prng, contentId } from "./util.ts";

const BS = 4096;
const SECTOR = 512;

/** Bytes that aren't in memory: `read` fills `into` with what stands at `offset`, at once: from a file, say, or from the SQLite of a Durable Object. `id` says which bytes they are: a hash of them, or a name that no other bytes have. */
export interface Paged {
	readonly length: number; readonly id: string; read(offset: number, into: Uint8Array): void;
	/** Where the blocks go that a machine writes over it. Without one they are in memory, each up to three times. It changes no run and no digest. */
	readonly scratch?: Scratch;
}
/** A place outside of memory for blocks of 4096 bytes that never change. `put` copies one and says under which number it is there, until `drop` is called for that number. */
export interface Scratch { put(block: Uint8Array): number; get(key: number, into: Uint8Array): void; drop(key: number): void }
/** A block in a Scratch. `uses`: how often the maps and the cache of the disk have it. `of`: that disk, from its last copy on. */
interface Kept { key: number; hash: number; uses: number; of: object }
type Block = Uint8Array | Kept;
/** `blocks`, in place of `data`, if it is whole blocks and there is a scratch. */
interface Pending { off: number; data: Uint8Array; seq: number; blocks?: Kept[] }

export interface DiskSpec {
	/** The image. Never written; shared by every machine and fork. */
	base: Uint8Array | Paged;
	/** Or, of an image that is mostly holes, its pages of 4096 bytes by their number, with `id`. Then `base` is empty. */
	pages?: Map<number, Uint8Array>;
	/** Size in bytes (default: the image's). The rest reads as zeros. */
	size?: number;
	readOnly?: boolean;
	/** The write cache's size (default 64 MiB). Past it the oldest writes become durable without a flush, as in a real disk. */
	cacheBytes?: number;
	/** Byte ranges, from and to, that a power loss writes whole or not at all: for what a file system can't do without, and takes for one sector. */
	whole?: [number, number][];
	/** Which image this is (util.ts: contentId). The machine fills it in; it is in every digest. */
	id?: string;
}

const blockHash = new WeakMap<Uint8Array, number>();
const hashOf = (b: Block): number => {
	if (!(b instanceof Uint8Array)) return b.hash;
	let v = blockHash.get(b);
	if (v === undefined) blockHash.set(b, (v = new Hash64().bytes(b).num53()));
	return v;
};
const NONE = new Uint8Array(0);

export class Disk {
	base: Uint8Array | Paged;
	pages: Map<number, Uint8Array> | undefined;
	size: number;
	readOnly: boolean;
	id: string;
	cacheBytes: number;
	whole: [number, number][];
	/** What the guest reads: every completed write. */
	view = new Map<number, Block>();
	/** What survives a power loss for sure: writes a completed flush covered. */
	durable = new Map<number, Block>();
	/** Completed writes no flush has covered, oldest first. */
	cache: Pending[] = [];
	#cached = -1;
	/** Blocks in the scratch that only this disk has: those that were put there since it was last copied. */
	#own: object = {};
	seq = 0;
	stats = { reads: 0, writes: 0, flushes: 0, readBytes: 0, writeBytes: 0 };

	constructor(spec: DiskSpec) {
		this.base = spec.base;
		this.pages = spec.pages;
		this.size = Math.floor((spec.size ?? spec.base.length) / SECTOR) * SECTOR;
		this.readOnly = !!spec.readOnly;
		this.id = spec.id ?? "";
		this.cacheBytes = spec.cacheBytes ?? 64 << 20;
		this.whole = spec.whole ?? [];
	}

	get #scratch(): Scratch | undefined { return this.base instanceof Uint8Array ? undefined : this.base.scratch; }

	#read(map: Map<number, Block>, off: number, dst: Uint8Array): void {
		const base = this.base;
		for (let done = 0; done < dst.length;) {
			const at = off + done, b = Math.floor(at / BS), o = at % BS, n = Math.min(BS - o, dst.length - done);
			const blk = map.get(b) ?? this.pages?.get(b);
			if (blk instanceof Uint8Array) dst.set(blk.subarray(o, o + n), done);
			else if (blk) {
				if (n === BS) this.#scratch!.get(blk.key, dst.subarray(done, done + n));
				else { const whole = new Uint8Array(BS); this.#scratch!.get(blk.key, whole); dst.set(whole.subarray(o, o + n), done); }
			} else if (!(base instanceof Uint8Array)) {
				// As much in one go as nothing was written over.
				let m = n;
				while (done + m < dst.length && !map.has(b + Math.ceil((o + m) / BS))) m = Math.min(m + BS, dst.length - done);
				const have = Math.max(0, Math.min(m, base.length - at));
				dst.fill(0, done, done + m); // a reader may leave holes as they are, and `dst` may be a buffer that was used before
				if (have) base.read(at, dst.subarray(done, done + have));
				done += m;
				continue;
			} else {
				const src = base.subarray(at, at + n);
				dst.set(src, done);
				if (src.length < n) dst.fill(0, done + src.length, done + n);
			}
			done += n;
		}
	}
	#write(map: Map<number, Block>, off: number, src: Uint8Array): void {
		for (let done = 0; done < src.length;) {
			const at = off + done, b = Math.floor(at / BS), o = at % BS, n = Math.min(BS - o, src.length - done);
			const blk = new Uint8Array(BS);
			if (n < BS) this.#read(map, b * BS, blk);
			blk.set(src.subarray(done, done + n), o);
			this.#set(map, b, this.#scratch ? this.#keep(blk) : blk);
			done += n;
		}
	}
	#keep(blk: Uint8Array): Kept { return { key: this.#scratch!.put(blk), hash: new Hash64().bytes(blk).num53(), uses: 0, of: this.#own }; }
	#set(map: Map<number, Block>, b: number, blk: Block): void {
		const was = map.get(b);
		if (!(blk instanceof Uint8Array)) blk.uses++;
		map.set(b, blk);
		if (was && !(was instanceof Uint8Array)) this.#unuse(was);
	}
	#unuse(k: Kept): void { if (!--k.uses && k.of === this.#own) this.#scratch!.drop(k.key); }
	/** The bytes of a write. */
	#data(w: Pending): Uint8Array {
		if (!w.blocks) return w.data;
		const b = new Uint8Array(w.blocks.length * BS);
		w.blocks.forEach((k, i) => this.#scratch!.get(k.key, b.subarray(i * BS, (i + 1) * BS)));
		return b;
	}
	static #size(w: Pending): number { return w.blocks ? w.blocks.length * BS : w.data.length; }

	/** Bytes that a power cut could lose. */
	get unflushed(): number { return this.cache.reduce((n, w) => n + Disk.#size(w), 0); }
	read(off: number, dst: Uint8Array): void {
		this.stats.reads++;
		this.stats.readBytes += dst.length;
		this.#read(this.view, off, dst);
	}
	/** A write completes: visible, not yet durable. `data` is kept. */
	write(off: number, data: Uint8Array): void {
		this.stats.writes++;
		this.stats.writeBytes += data.length;
		if (this.#cached < 0) this.#cached = this.cache.reduce((n, w) => n + Disk.#size(w), 0);
		if (this.#scratch && off % BS === 0 && data.length % BS === 0) {
			// Once for the view, the cache and, later, what is durable.
			const blocks = Array.from({ length: data.length / BS }, (_, i) => this.#keep(data.subarray(i * BS, (i + 1) * BS)));
			blocks.forEach((k, i) => { k.uses++; this.#set(this.view, off / BS + i, k); });
			this.cache.push({ off, data: NONE, seq: this.seq++, blocks });
		} else {
			this.#write(this.view, off, data);
			this.cache.push({ off, data, seq: this.seq++ });
		}
		this.#cached += data.length;
		if (this.#cached > this.cacheBytes) {
			let i = 0;
			for (let left = this.#cached; left > this.cacheBytes; i++) left -= Disk.#size(this.cache[i]!);
			this.#destage(i);
		}
	}
	/** A flush completes: every write that had completed when it was issued (seq below `upto`) is durable. */
	flush(upto = this.seq): void {
		this.stats.flushes++;
		let i = 0;
		while (i < this.cache.length && this.cache[i]!.seq < upto) i++;
		this.#destage(i);
	}

	#destage(n: number): void {
		for (const w of this.cache.splice(0, n)) {
			if (w.blocks) w.blocks.forEach((k, i) => { this.#set(this.durable, w.off / BS + i, k); this.#unuse(k); });
			else this.#write(this.durable, w.off, w.data);
			if (this.#cached >= 0) this.#cached -= Disk.#size(w);
		}
	}

	clone(): Disk {
		this.#own = {}; // from here on, two have the blocks that there are
		const d = new Disk(this);
		d.view = new Map(this.view);
		d.durable = new Map(this.durable);
		d.cache = [...this.cache];
		d.seq = this.seq;
		d.stats = { ...this.stats };
		return d;
	}

	/**
	 * The disk after a power loss: what was flushed, plus a seeded choice for each unflushed write.
	 * "drop": none survive. "torn": each survives whole, not at all, or as a random set of its 512-byte sectors.
	 */
	powerLoss(seed: string | number, mode: "drop" | "torn" | "keep" = "torn"): Disk {
		this.#own = {};
		const d = new Disk(this);
		d.durable = new Map(this.durable);
		const r = new Prng(seed, "powerloss");
		for (const w of this.cache) {
			const pick = mode === "keep" ? 0 : mode === "drop" ? 1 : r.below(3);
			if (pick === 1) continue;
			const data = this.#data(w);
			if (pick === 0) d.#write(d.durable, w.off, data);
			else {
				const drawn = new Map<[number, number], number>();
				const kept = (at: number): number => {
					const one = this.whole.find(([from, to]) => at >= from && at < to);
					if (!one) return r.below(2);
					if (!drawn.has(one)) drawn.set(one, r.below(2));
					return drawn.get(one)!;
				};
				for (let o = 0; o < data.length; o += SECTOR)
					if (kept(w.off + o)) d.#write(d.durable, w.off + o, data.subarray(o, o + SECTOR));
			}
		}
		d.view = new Map(d.durable);
		d.#own = {}; // both maps have the blocks that were written here
		return d;
	}

	/** What was written, as plain bytes: for a snapshot that leaves this process. */
	written(): { view: [number, Uint8Array][]; durable: [number, Uint8Array][]; cache: { off: number; data: Uint8Array; seq: number }[] } {
		const same = new Map<Kept, Uint8Array>(), bytes = (b: Block): Uint8Array => {
			if (b instanceof Uint8Array) return b;
			let x = same.get(b);
			if (!x) { same.set(b, (x = new Uint8Array(BS))); this.#scratch!.get(b.key, x); }
			return x;
		};
		return { view: [...this.view].map(([n, b]) => [n, bytes(b)]), durable: [...this.durable].map(([n, b]) => [n, bytes(b)]), cache: this.cache.map((w) => ({ off: w.off, data: this.#data(w), seq: w.seq })) };
	}

	/** Hash of which image it is, what was written over it (visible, durable, cached) and how it is set up. Not of `stats`. */
	digest(): string {
		const h = new Hash64(1).str(this.id).num(this.size).num(this.cacheBytes).u32(+this.readOnly).num(this.seq).num(this.cache.length);
		for (const m of [this.view, this.durable]) {
			h.num(m.size);
			for (const b of [...m.keys()].sort((x, y) => x - y)) {
				h.num(b).num(hashOf(m.get(b)!));
			}
		}
		for (const w of this.cache) h.num(w.seq).num(w.off).bytes(this.#data(w));
		return h.hex();
	}
}

/** Which image it is. */
export const idOf = (b: Uint8Array | Paged, hash: any): string => (b instanceof Uint8Array ? contentId(b, hash) : `${b.length}:${b.id}`);
/** The disks of an image, unwritten. `hash`: the compiled wasm/hash.wasm. */
export const disksOf = (specs: DiskSpec[] | undefined, hash: any): Disk[] => (specs ?? []).map((d) => new Disk({ ...d, id: d.pages ? d.id : idOf(d.base, hash) }));

/** A snapshot goes on with its own disks. An image with others would be ignored without a word, so it is refused. */
export function checkDisks(took: Pick<Disk, "id" | "size" | "readOnly" | "cacheBytes">[], image: Disk[]): void {
	if (took.length !== image.length) throw new Error(`the snapshot was taken with ${took.length} disks, the image has ${image.length}`);
	for (const [i, d] of took.entries()) for (const k of ["id", "size", "readOnly", "cacheBytes"] as const)
		if (d[k] !== image[i]![k]) throw new Error(`the snapshot was taken with another disk ${i}: ${k} ${d[k]}, not ${image[i]![k]}`);
}

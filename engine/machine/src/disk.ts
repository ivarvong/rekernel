// SPDX-License-Identifier: MIT
// A virtual disk with a write cache that can lose power. Blocks are immutable once stored, so a snapshot of a disk is a
// copy of two maps.
import { Hash64, Prng, contentId } from "./util.ts";

const BS = 4096;
const SECTOR = 512;

/** Bytes that aren't in memory: `read` fills `into` with what stands at `offset`, at once: from a file, say, or from the SQLite of a Durable Object. `id` says which bytes they are: a hash of them, or a name that no other bytes have. */
export interface Paged { readonly length: number; readonly id: string; read(offset: number, into: Uint8Array): void }
interface Pending { off: number; data: Uint8Array; seq: number }

export interface DiskSpec {
	/** The image. Never written; shared by every machine and fork. */
	base: Uint8Array | Paged;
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

export class Disk {
	base: Uint8Array | Paged;
	size: number;
	readOnly: boolean;
	id: string;
	cacheBytes: number;
	whole: [number, number][];
	/** What the guest reads: every completed write. */
	view = new Map<number, Uint8Array>();
	/** What survives a power loss for sure: writes a completed flush covered. */
	durable = new Map<number, Uint8Array>();
	/** Completed writes no flush has covered, oldest first. */
	cache: Pending[] = [];
	#cached = -1;
	seq = 0;
	stats = { reads: 0, writes: 0, flushes: 0, readBytes: 0, writeBytes: 0 };

	constructor(spec: DiskSpec) {
		this.base = spec.base;
		this.size = Math.floor((spec.size ?? spec.base.length) / SECTOR) * SECTOR;
		this.readOnly = !!spec.readOnly;
		this.id = spec.id ?? "";
		this.cacheBytes = spec.cacheBytes ?? 64 << 20;
		this.whole = spec.whole ?? [];
	}

	static #read(map: Map<number, Uint8Array>, base: Uint8Array | Paged, off: number, dst: Uint8Array): void {
		for (let done = 0; done < dst.length;) {
			const at = off + done, b = Math.floor(at / BS), o = at % BS, n = Math.min(BS - o, dst.length - done);
			const blk = map.get(b);
			if (blk) dst.set(blk.subarray(o, o + n), done);
			else if (!(base instanceof Uint8Array)) {
				// As much in one go as nothing was written over.
				let m = n;
				while (done + m < dst.length && !map.has(b + Math.ceil((o + m) / BS))) m = Math.min(m + BS, dst.length - done);
				const have = Math.max(0, Math.min(m, base.length - at));
				if (have) base.read(at, dst.subarray(done, done + have));
				dst.fill(0, done + have, done + m);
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
	static #write(map: Map<number, Uint8Array>, base: Uint8Array | Paged, off: number, src: Uint8Array): void {
		for (let done = 0; done < src.length;) {
			const at = off + done, b = Math.floor(at / BS), o = at % BS, n = Math.min(BS - o, src.length - done);
			const blk = new Uint8Array(BS);
			if (n < BS) Disk.#read(map, base, b * BS, blk);
			blk.set(src.subarray(done, done + n), o);
			map.set(b, blk);
			done += n;
		}
	}

	read(off: number, dst: Uint8Array): void {
		this.stats.reads++;
		this.stats.readBytes += dst.length;
		Disk.#read(this.view, this.base, off, dst);
	}
	/** A write completes: visible, not yet durable. `data` is kept. */
	write(off: number, data: Uint8Array): void {
		this.stats.writes++;
		this.stats.writeBytes += data.length;
		Disk.#write(this.view, this.base, off, data);
		if (this.#cached < 0) this.#cached = this.cache.reduce((n, w) => n + w.data.length, 0);
		this.cache.push({ off, data, seq: this.seq++ });
		this.#cached += data.length;
		if (this.#cached > this.cacheBytes) {
			let i = 0;
			for (let left = this.#cached; left > this.cacheBytes; i++) left -= this.cache[i]!.data.length;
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
			Disk.#write(this.durable, this.base, w.off, w.data);
			if (this.#cached >= 0) this.#cached -= w.data.length;
		}
	}

	clone(): Disk {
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
		const d = new Disk(this);
		d.durable = new Map(this.durable);
		const r = new Prng(seed, "powerloss");
		for (const w of this.cache) {
			const pick = mode === "keep" ? 0 : mode === "drop" ? 1 : r.below(3);
			if (pick === 0) Disk.#write(d.durable, d.base, w.off, w.data);
			else if (pick === 2) {
				const drawn = new Map<[number, number], number>();
				const kept = (at: number): number => {
					const one = this.whole.find(([from, to]) => at >= from && at < to);
					if (!one) return r.below(2);
					if (!drawn.has(one)) drawn.set(one, r.below(2));
					return drawn.get(one)!;
				};
				for (let o = 0; o < w.data.length; o += SECTOR)
					if (kept(w.off + o)) Disk.#write(d.durable, d.base, w.off + o, w.data.subarray(o, o + SECTOR));
			}
		}
		d.view = new Map(d.durable);
		return d;
	}

	/** Hash of which image it is, what was written over it (visible, durable, cached) and how it is set up. Not of `stats`. */
	digest(): string {
		const h = new Hash64(1).str(this.id).num(this.size).num(this.cacheBytes).u32(+this.readOnly).num(this.seq).num(this.cache.length);
		for (const m of [this.view, this.durable]) {
			h.num(m.size);
			for (const b of [...m.keys()].sort((x, y) => x - y)) {
				const blk = m.get(b)!;
				let v = blockHash.get(blk);
				if (v === undefined) blockHash.set(blk, (v = new Hash64().bytes(blk).num53()));
				h.num(b).num(v);
			}
		}
		for (const w of this.cache) h.num(w.seq).num(w.off).bytes(w.data);
		return h.hex();
	}
}

/** Which image it is. */
export const idOf = (b: Uint8Array | Paged, hash: any): string => (b instanceof Uint8Array ? contentId(b, hash) : `${b.length}:${b.id}`);
/** The disks of an image, unwritten. `hash`: the compiled wasm/hash.wasm. */
export const disksOf = (specs: DiskSpec[] | undefined, hash: any): Disk[] => (specs ?? []).map((d) => new Disk({ ...d, id: idOf(d.base, hash) }));

/** A snapshot goes on with its own disks. An image with others would be ignored without a word, so it is refused. */
export function checkDisks(took: Pick<Disk, "id" | "size" | "readOnly" | "cacheBytes">[], image: Disk[]): void {
	if (took.length !== image.length) throw new Error(`the snapshot was taken with ${took.length} disks, the image has ${image.length}`);
	for (const [i, d] of took.entries()) for (const k of ["id", "size", "readOnly", "cacheBytes"] as const)
		if (d[k] !== image[i]![k]) throw new Error(`the snapshot was taken with another disk ${i}: ${k} ${d[k]}, not ${image[i]![k]}`);
}

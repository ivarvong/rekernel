// SPDX-License-Identifier: MIT
// Hashing and seeded randomness. No host entropy, no floating point surprises: 32-bit integer arithmetic only.

const rotl = (x: number, r: number): number => (x << r) | (x >>> (32 - r));
const fmix = (h: number): number => {
	h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
	h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
	return (h ^ (h >>> 16)) >>> 0;
};

/** A running 64-bit hash (two independent 32-bit murmur3-style lanes). */
export class Hash64 {
	a: number;
	b: number;
	n = 0;
	constructor(seed = 0) {
		this.a = (seed ^ 0x9e3779b9) | 0;
		this.b = (Math.imul(seed, 0x01000193) ^ 0x7f4a7c15) | 0;
	}
	u32(x: number): this {
		x |= 0;
		this.a = Math.imul(rotl(this.a ^ Math.imul(rotl(Math.imul(x, 0xcc9e2d51), 15), 0x1b873593), 13), 5) + 0xe6546b64 | 0;
		this.b = Math.imul(rotl(this.b ^ Math.imul(rotl(Math.imul(x, 0x239b961b), 16), 0xab0e9789), 17), 5) + 0x38b34ae5 | 0;
		this.n++;
		return this;
	}
	/** A non-negative integer below 2^53. */
	num(x: number): this {
		return this.u32(x >>> 0).u32(Math.floor(x / 4294967296));
	}
	bytes(u8: Uint8Array): this {
		const n = u8.length >> 2;
		if (u8.byteOffset & 3) u8 = copyOf(u8);
		const w = new Int32Array(u8.buffer, u8.byteOffset, n);
		for (let i = 0; i < n; i++) this.u32(w[i]!);
		let t = 0;
		for (let i = n << 2, s = 0; i < u8.length; i++, s += 8) t |= u8[i]! << s;
		return this.u32(t).u32(u8.length);
	}
	str(s: string): this {
		return this.bytes(new TextEncoder().encode(s));
	}
	/** Finalized lanes; the running state does not change. */
	lo(): number { return fmix(this.a ^ this.n); }
	hi(): number { return fmix(this.b ^ Math.imul(this.n, 0x9e3779b1)); }
	hex(): string { return hex32(this.hi()) + hex32(this.lo()); }
	/** 53 bits of it, as a number (event payloads). */
	num53(): number { return (this.hi() & 0x1fffff) * 4294967296 + this.lo(); }
	clone(): Hash64 {
		const h = new Hash64();
		h.a = this.a; h.b = this.b; h.n = this.n;
		return h;
	}
}

/** A copy, also of a Node Buffer, whose own slice() is a view. */
export const copyOf = (u8: Uint8Array): Uint8Array => new Uint8Array(u8);

/** JSON with its keys in order and without undefined: equal strings, equal settings. */
export const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).filter(([, y]) => y !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? "null";

/** The seed of a branch: of where it left (seed and time) and of its own name, so that "a" of one run isn't "a" of another. The name's own "/" and "@" are written otherwise, or "a@5/b" would be branch b of branch a. */
export const forkSeed = (from: string, branch: string | number, t: number): string => `${from}/${String(branch).replace(/[%/@]/g, encodeURIComponent)}@${t}`;

const ids = new WeakMap<Uint8Array, string>();
/** Which bytes these are. `hash`: the compiled wasm/hash.wasm. Computed once per array, so the array must never change. */
export function contentId(u8: Uint8Array, hash: any): string {
	let id = ids.get(u8);
	if (id !== undefined) return id;
	const W = WebAssembly as any, memory = new W.Memory({ initial: 16 }), to = new Uint8Array(memory.buffer), x = new W.Instance(hash, { env: { memory } }).exports;
	let h = 0n;
	for (let o = 0; o < u8.length; o += to.length) {
		const part = u8.subarray(o, o + to.length);
		to.set(part);
		h = BigInt.asUintN(64, x.hash(0, part.length, h));
	}
	ids.set(u8, (id = `${u8.length}:${h.toString(16).padStart(16, "0")}`));
	return id;
}

export const hex32 = (x: number): string => (x >>> 0).toString(16).padStart(8, "0");
export const hashBytes = (u8: Uint8Array): number => new Hash64().bytes(u8).num53();
export const hashHex = (u8: Uint8Array): string => new Hash64().bytes(u8).hex();

export type PrngState = [number, number, number, number];

/** sfc32, one independent stream per (seed, label). Never shared between devices or links. */
export class Prng {
	s: PrngState;
	constructor(seed: string | number, label = "") {
		const h = new Hash64(0x5eed).str(`${seed}\0${label}`);
		const h2 = new Hash64(0xfeed).str(`${label}\0${seed}`);
		this.s = [h.lo() | 0, h.hi() | 0, h2.lo() | 0, h2.hi() | 1];
		for (let i = 0; i < 15; i++) this.u32();
	}
	static from(s: PrngState): Prng {
		const p = new Prng(0);
		p.s = [...s];
		return p;
	}
	u32(): number {
		const s = this.s;
		const t = (((s[0] + s[1]) | 0) + s[3]) | 0;
		s[3] = (s[3] + 1) | 0;
		s[0] = s[1] ^ (s[1] >>> 9);
		s[1] = (s[2] + (s[2] << 3)) | 0;
		s[2] = (rotl(s[2], 21) + t) | 0;
		return t >>> 0;
	}
	/** An integer in [0, n), n below 2^32. */
	below(n: number): number {
		return n <= 1 ? (this.u32(), 0) : Math.floor((this.u32() * n) / 4294967296);
	}
	/** True with probability ppm / 1e6. */
	chance(ppm: number): boolean {
		return this.below(1_000_000) < ppm;
	}
	fill(u8: Uint8Array): void {
		for (let i = 0; i < u8.length; i += 4) {
			let x = this.u32();
			for (let j = i; j < i + 4 && j < u8.length; j++, x >>>= 8) u8[j] = x & 255;
		}
	}
	state(): PrngState { return [...this.s]; }
}

/** Host events by virtual time, ties by order of scheduling. */
export interface HostEvent { t: number; seq: number; kind: string; [k: string]: unknown }
export class EventQueue {
	h: HostEvent[] = [];
	seq = 0;
	get top(): number { return this.h.length ? this.h[0]!.t : Infinity; }
	push(t: number, kind: string, data: Record<string, unknown> = {}): HostEvent {
		const e: HostEvent = { ...data, t, seq: this.seq++, kind };
		const h = this.h;
		let i = h.length;
		h.push(e);
		while (i) {
			const p = (i - 1) >> 1;
			if (!before(e, h[p]!)) break;
			h[i] = h[p]!;
			i = p;
		}
		h[i] = e;
		return e;
	}
	pop(): HostEvent | undefined {
		const h = this.h, r = h[0], e = h.pop();
		if (!r || !e || !h.length) return r;
		let i = 0;
		for (;;) {
			let c = 2 * i + 1;
			if (c >= h.length) break;
			if (c + 1 < h.length && before(h[c + 1]!, h[c]!)) c++;
			if (!before(h[c]!, e)) break;
			h[i] = h[c]!;
			i = c;
		}
		h[i] = e;
		return r;
	}
	sorted(): HostEvent[] { return [...this.h].sort((a, b) => (before(a, b) ? -1 : 1)); }
	clone(): EventQueue {
		const q = new EventQueue();
		q.h = this.h.map((e) => ({ ...e }));
		q.seq = this.seq;
		return q;
	}
}
const before = (a: HostEvent, b: HostEvent): boolean => a.t < b.t || (a.t === b.t && a.seq < b.seq);

/** The guest waits by suspending its wasm stack (JSPI), which Node has from version 24, at first behind a flag. Say so, not "Suspending is not a constructor". */
export function needJspi(): void {
	if ("Suspending" in WebAssembly && "promising" in WebAssembly) return;
	const v = (globalThis as any).process?.versions?.node;
	throw new Error(`this engine has no WebAssembly stack suspension (JSPI): ${v && +v.split(".")[0]! >= 24 ? `Node ${v} has it behind a flag: node --experimental-wasm-jspi` : `run it with Node 24 or later${v ? `, not Node ${v}` : ""}, or in workerd`}`);
}

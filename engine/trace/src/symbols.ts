// SPDX-License-Identifier: MIT
// The functions of an arm64 ELF file, by where their code is in the file. From its symbol table, or that of its shared-library names, or from the
// table that every Go program carries, also a stripped one. That table says as well how large a function's frame is at each instruction: go().
const text = new TextDecoder("utf-8", { ignoreBOM: true });

export interface Func { name: string; /** Of its first instruction, in the file. */ offset: number }
interface Sym { at: number; end: number; name: string; rank: number }

export class Elf {
	#b: Uint8Array; #dv: DataView;
	#loads: { off: number; at: number; size: number }[] = [];
	#syms: Sym[] = [];
	#go: { text: number; funcs: number; n: number; names: number; pcs: number; flag: number } | undefined;

	/** Undefined if it isn't one. A file with a broken table is one without that table. */
	static of(b: Uint8Array): Elf | undefined { return b.length >= 64 && b[0] === 0x7f && b[1] === 0x45 && b[2] === 0x4c && b[3] === 0x46 && b[4] === 2 && b[5] === 1 ? new Elf(b) : undefined; }
	private constructor(b: Uint8Array) {
		this.#b = b; this.#dv = new DataView(b.buffer, b.byteOffset, b.length);
		try { this.#read(); } catch (e) { if (!(e instanceof RangeError)) throw e; }
	}
	#n(at: number): number { return Number(this.#dv.getBigUint64(at, true)); }
	#str(at: number): string { const end = this.#b.indexOf(0, at); return text.decode(this.#b.subarray(at, end < 0 ? undefined : end)); }
	#read(): void {
		const u32 = (o: number): number => this.#dv.getUint32(o, true), u16 = (o: number): number => this.#dv.getUint16(o, true), ph = this.#n(32), sh = this.#n(40);
		for (let i = 0, p = ph; i < u16(56); i++, p += u16(54)) if (u32(p) === 1) this.#loads.push({ off: this.#n(p + 8), at: this.#n(p + 16), size: this.#n(p + 32) });
		if (!sh) return;
		const all = Array.from({ length: u16(60) }, (_, i) => { const p = sh + i * u16(58); return { name: u32(p), type: u32(p + 4), at: this.#n(p + 16), off: this.#n(p + 24), size: this.#n(p + 32), link: u32(p + 40), flags: u32(p + 8) }; }), names = all[u16(62)]?.off ?? 0;
		const table = all.find((s) => s.type === 2) ?? all.find((s) => s.type === 11), called = new Map(all.map((s) => [this.#str(names + s.name), s])), code = called.get(".text"), go = called.get(".gopclntab") ?? called.get(".data.rel.ro.gopclntab");
		let base: number | undefined;
		const str = table && all[table.link]?.off;
		if (table && str !== undefined) for (let p = table.off, end = table.off + table.size; p + 24 <= end; p += 24) {
			const info = this.#b[p + 4]!, type = info & 15, at = this.#n(p + 8);
			// Functions, and those that choose among several when the program starts.
			if ((type !== 2 && type !== 10) || !at || !u16(p + 6)) continue;
			const name = this.#str(str + u32(p));
			if (name === "runtime.text") base = at;
			// Assembly code often doesn't say how long a function is: then up to the next one, or to the end of its section, so that .plt isn't "_init".
			const size = this.#n(p + 16), within = all[u16(p + 6)];
			this.#syms.push({ at, end: size ? at + size : within && at >= within.at && at < within.at + within.size ? within.at + within.size : Infinity, name, rank: info >> 4 });
		}
		// Several names for one place: a global one, then the first by the alphabet, whatever their order in the table.
		this.#syms.sort((x, y) => x.at - y.at || y.rank - x.rank || (x.name < y.name ? -1 : 1));
		this.#syms = this.#syms.filter((s, i, l) => !i || l[i - 1]!.at !== s.at);
		// Go 1.18 and later. (internal/abi/symtab.go, runtime/symtab.go: pcHeader)
		// Where Go's code begins: the start of .text only if no C code was linked in before it. A stripped program says it in the table (of older versions of Go) or in
		// runtime.moduledata, whose first field is the table's address and which has its first function's, `minpc`, at 160.
		if (go && !base) {
			const module = (word: (p: number) => number | undefined, p: number): number | undefined => { const min = word(p + 160); return word(p + 8) === go.at + this.#n(go.off + 32) && min ? min - u32(go.off + this.#n(go.off + 64)) : undefined; };
			base = this.#n(go.off + 24) || undefined;
			for (const s of all) {
				if (base) break;
				if (s.type === 1 && s.flags & 1) for (let p = s.off; p + 168 <= s.off + s.size && !base; p += 8) if (u32(p) === go.at % 2 ** 32 && this.#n(p) === go.at) base = module((q) => this.#n(q), p);
				// In a position-independent program the addresses are in the relocations.
				if (s.type === 4 && s.flags & 2) {
					const to = new Map<number, number>();
					for (let p = s.off; p + 24 <= s.off + s.size; p += 24) if (!u32(p + 12)) to.set(this.#n(p), this.#n(p + 16));
					for (const [p, a] of to) if (a === go.at && (base = module((q) => to.get(q), p))) break;
				}
			}
			base ??= called.has(".init") ? undefined : code?.at;
		}
		if (go && base && [0xfffffff0, 0xfffffff1].includes(u32(go.off)) && this.#b[go.off + 6] === 4 && this.#b[go.off + 7] === 8) this.#go = { text: base, n: this.#n(go.off + 8), names: go.off + this.#n(go.off + 32), pcs: go.off + this.#n(go.off + 56), funcs: go.off + this.#n(go.off + 64), flag: u32(go.off) === 0xfffffff0 ? 37 : 41 };
	}
	/** Is it a program of Go? Its goroutines have stacks of their own, so go() has to say where a caller is. */
	get isGo(): boolean { return !!this.#go; }
	#address(offset: number): number | undefined { const l = this.#loads.find((l) => offset >= l.off && offset < l.off + l.size); return l && offset - l.off + l.at; }
	#offset(at: number): number { const l = this.#loads.find((l) => at >= l.at && at < l.at + l.size); return l ? at - l.at + l.off : 0; }
	#broken<T>(f: () => T): T | undefined { try { return f(); } catch (e) { if (e instanceof RangeError) return undefined; throw e; } }
	/** The function that the instruction at `offset` belongs to. */
	func(offset: number): Func | undefined { return this.#broken(() => this.#func(offset)); }
	/** Of a Go function at `offset`: by how much it has moved the stack pointer there. The return address is at the stack pointer then, or still in x30 if it hasn't. Undefined for one that Go marks as the end of a stack (TOPFRAME): what lies beyond it is left over from something else. */
	go(offset: number): number | undefined { return this.#broken(() => this.#moved(offset)); }
	#func(offset: number): Func | undefined {
		const at = this.#address(offset);
		if (at === undefined) return undefined;
		let lo = 0, hi = this.#syms.length;
		while (lo < hi) { const m = (lo + hi) >> 1; if (this.#syms[m]!.at <= at) lo = m + 1; else hi = m; }
		const s = this.#syms[lo - 1];
		if (s && at < s.end) return { name: this.#go ? s.name.replace(/\.abi(0|internal)$/, "") : s.name, offset: this.#offset(s.at) };
		const g = this.#find(at);
		return g && { name: this.#str(this.#go!.names + this.#dv.getInt32(g.info + 4, true)), offset: this.#offset(g.entry) };
	}
	#find(at: number): { entry: number; info: number } | undefined {
		const g = this.#go, off = g ? at - g.text : -1;
		if (!g || off < 0) return undefined;
		const entry = (i: number): number => this.#dv.getUint32(g.funcs + 8 * i, true);
		let lo = 0, hi = g.n + 1; // one more: where the last one ends
		while (lo < hi) { const m = (lo + hi) >> 1; if (entry(m) <= off) lo = m + 1; else hi = m; }
		return lo < 1 || lo > g.n ? undefined : { entry: g.text + entry(lo - 1), info: g.funcs + this.#dv.getUint32(g.funcs + 8 * (lo - 1) + 4, true) };
	}
	#moved(offset: number): number | undefined {
		const at = this.#address(offset), f = at === undefined ? undefined : this.#find(at), start = f && this.#dv.getUint32(f.info + 16, true);
		if (!f || !start || this.#dv.getUint8(f.info + this.#go!.flag) & 1) return undefined;
		// Pairs of numbers: by how much the value changes, and for how many instructions it holds.
		let p = this.#go!.pcs + start, pc = f.entry, value = -1;
		const number = (): number => { let n = 0, s = 0; for (;; s += 7) { const b = this.#dv.getUint8(p++); n += (b & 127) * 2 ** s; if (b < 128) return n; } };
		for (let first = true; ; first = false) {
			const d = number();
			if (!d && !first) return undefined;
			value += d & 1 ? -((d + 1) / 2) : d / 2;
			pc += number() * 4;
			if (at! < pc) return value;
		}
	}
}

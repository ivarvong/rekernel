// SPDX-License-Identifier: MIT
// What a Blood program's file says about its code: which function an instruction belongs to, which functions the compiler has put into that one, and
// the lines. From the symbol table and the debug data of a build with `--symbols`. A release build has neither. If there is a build with
// `--symbols` of the same source beside it, then its lines are carried over, function by function: see Pair.
//
// All addresses are the file's own (p_vaddr), and `offset` is a place in the file, which is what the observer of ../../trace gives.
const text = new TextDecoder("latin1"), utf8 = new TextDecoder();

export interface Loc { fn: string; /** Of the source, as the compiler was given it. */ file?: string; line?: number }
interface Section { name: string; type: number; at: number; off: number; size: number; link: number; flags: number; entsize: number }
interface Fn { at: number; end: number; name: string }
interface Tls { at: number; image: Uint8Array; memory: number; align: number }

class Reader {
	b: Uint8Array; dv: DataView; p = 0;
	constructor(b: Uint8Array) { this.b = b; this.dv = new DataView(b.buffer, b.byteOffset, b.length); }
	u8(): number { return this.b[this.p++]!; }
	u16(): number { const v = this.dv.getUint16(this.p, true); this.p += 2; return v; }
	u32(): number { const v = this.dv.getUint32(this.p, true); this.p += 4; return v; }
	u64(): number { const v = this.dv.getUint32(this.p, true) + this.dv.getUint32(this.p + 4, true) * 4294967296; this.p += 8; return v; }
	uleb(): number { let n = 0, m = 1; for (;;) { const b = this.b[this.p++]!; n += (b & 127) * m; if (b < 128) return n; m *= 128; } }
	sleb(): number { let n = 0, m = 1; for (;;) { const b = this.b[this.p++]!; n += (b & 127) * m; m *= 128; if (b < 128) return b & 64 ? n - m : n; } }
	str(): string { const e = this.b.indexOf(0, this.p), s = utf8.decode(this.b.subarray(this.p, e)); this.p = e + 1; return s; }
}

/** "blood$bjq_bjq.regex_cache_take$398b..." is bjq.regex_cache_take. In front of a program's own functions stands its package as well. */
export function demangle(name: string): string {
	// What the compiler makes for a type: to copy it, to let go of it.
	const made = /^(__blood_\w+?)_t_(\w+)_[0-9a-f]{32}$/.exec(name);
	if (made) return `${made[1]} ${made[2]}`;
	const m = /^blood\$(.*)\$[0-9a-f]{32}$/.exec(name);
	if (!m) return name;
	// A generic function has the hash of its types at the end: enough of it to tell two of them apart isn't worth a line's width.
	const s = m[1]!.replace(/_[0-9a-f]{20,}$/, ""), dot = s.indexOf("."), first = s.slice(0, dot), half = /^(.+)_(\1)$/.exec(first);
	return half ? half[2]! + s.slice(dot) : s;
}

export class Program {
	readonly bytes: Uint8Array;
	#dv: DataView;
	#loads: { off: number; at: number; size: number; exec: boolean }[] = [];
	#sections: Section[] = [];
	#fns: Fn[] = [];
	/** Data and thread-local symbols. */ #data = new Map<string, number>();
	tls: Tls | undefined;
	#debug: Debug | undefined;
	#pair: { of: Program; map: Pair } | undefined;

	/**
	 * `names`: the same program with its symbol table still there (tools/build-blood.sh makes one). It is refused if its code is another. `lines`: a build of the same source
	 * with `--symbols`, whose code can be a little different: see Pair. A program that was built with `--symbols` needs neither.
	 */
	constructor(bytes: Uint8Array, more: { names?: Uint8Array; lines?: Uint8Array } = {}) {
		if (!(bytes.length > 64 && bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[4] === 2 && bytes[5] === 1)) throw new Error("this isn't a 64-bit ELF file");
		bytes = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length); // a Buffer's slice() isn't a copy
		this.bytes = bytes; this.#dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
		this.#read();
		if (more.names) {
			const n = new Program(more.names), x = this.code, y = n.code;
			if (x.at !== y.at || x.words.length !== y.words.length || x.words.some((w, i) => w !== y.words[i])) throw new Error("the file with the names holds other code than the program. Build both with the same compiler, from the same source, with the same settings");
			this.#fns = n.#fns; this.#aliases = n.#aliases; this.#data = n.#data;
		}
		if (more.lines) {
			const of = new Program(more.lines), there = new Set(of.#fns.map((f) => f.name)), n = this.#fns.filter((f) => there.has(f.name)).length;
			// Of one source all are there. Two programs share many of the runtime's.
			if (n < 0.98 * this.#fns.length) throw new Error(`the file with the lines is of another program or another source: it has ${n} of this one's ${this.#fns.length} functions`);
			this.#pair = { of, map: new Pair(this, of) };
		}
	}
	/** If the lines come from another build: how well its code fits. */
	fit(): Fit | undefined { return this.#pair?.map.fit(); }
	get hasNames(): boolean { return this.#fns.length > 0; }
	get hasLines(): boolean { return this.#pair ? this.#pair.of.hasLines : !!this.section(".debug_line"); }

	#read(): void {
		const d = this.#dv, n = (o: number): number => d.getUint32(o, true) + d.getUint32(o + 4, true) * 4294967296, ph = n(32), sh = n(40);
		for (let i = 0, p = ph; i < d.getUint16(56, true); i++, p += d.getUint16(54, true)) {
			const type = d.getUint32(p, true), off = n(p + 8), at = n(p + 16), size = n(p + 32);
			if (type === 1) this.#loads.push({ off, at, size, exec: !!(d.getUint32(p + 4, true) & 1) });
			if (type === 7) this.tls = { at, image: this.bytes.subarray(off, off + size), memory: n(p + 40), align: n(p + 48) };
		}
		if (!sh) return;
		const count = d.getUint16(60, true), names = n(sh + d.getUint16(62, true) * 64 + 24);
		for (let i = 0; i < count; i++) { const p = sh + 64 * i; this.#sections.push({ name: this.#str(names + d.getUint32(p, true)), type: d.getUint32(p + 4, true), flags: n(p + 8), at: n(p + 16), off: n(p + 24), size: n(p + 32), link: d.getUint32(p + 40, true), entsize: n(p + 56) }); }
		const table = this.#sections.find((s) => s.type === 2) ?? this.#sections.find((s) => s.type === 11);
		if (!table) return;
		const str = this.#sections[table.link]!.off, all: (Fn & { rank: number })[] = [];
		for (let p = table.off; p + 24 <= table.off + table.size; p += 24) {
			const info = this.bytes[p + 4]!, type = info & 15, at = n(p + 8), size = n(p + 16);
			if (!d.getUint16(p + 6, true)) continue;
			if (type === 2) all.push({ at, end: at + size, name: this.#str(str + d.getUint32(p, true)), rank: info >> 4 });
			else if (type === 1 || type === 6) { const name = this.#str(str + d.getUint32(p, true)); if (name && !this.#data.has(name)) this.#data.set(name, at); }
		}
		all.sort((x, y) => x.at - y.at || y.rank - x.rank || (x.name < y.name ? -1 : 1));
		// Assembly doesn't always say how long a function is.
		all.forEach((f, i) => { if (f.end === f.at) { let k = i + 1; while (all[k] && all[k]!.at === f.at) k++; f.end = all[k]?.at ?? f.at + 4; } });
		this.#fns = all.filter((f, i) => !i || all[i - 1]!.at !== f.at);
		this.#aliases = all;
	}
	#aliases: Fn[] = [];
	#str(at: number): string { const e = this.bytes.indexOf(0, at); return text.decode(this.bytes.subarray(at, e)); }
	section(name: string): Uint8Array | undefined { const s = this.#sections.find((s) => s.name === name && s.type !== 8); return s && this.bytes.subarray(s.off, s.off + s.size); }
	/** From where to where its instructions are. */
	get start(): number { return this.#loads.find((l) => l.exec)!.at; }
	get end(): number { const l = this.#loads.find((l) => l.exec)!; return l.at + l.size; }
	get code(): { at: number; words: Uint32Array } { const l = this.#loads.find((l) => l.exec)!; return { at: l.at, words: new Uint32Array(this.bytes.slice(l.off, l.off + (l.size & ~3)).buffer) }; }
	get functions(): readonly Fn[] { return this.#fns; }

	address(offset: number): number | undefined { const l = this.#loads.find((l) => offset >= l.off && offset < l.off + l.size); return l && offset - l.off + l.at; }
	/** Of a function, by the name that the symbol table has for it: its address in this file. */
	find(name: string): number | undefined { return this.#aliases.find((f) => f.name === name)?.at; }
	/** What a person calls it: the debug data has it as it is in the source. Without that, it can be cut short. */
	title(f: Fn): string { return this.atAddress(f.at).at(-1)?.fn ?? demangle(f.name); }
	/** All functions whose name as a person writes it fits: "todo.*" or a whole name. */
	named(pattern: string): { name: string; at: number; size: number }[] {
		const re = new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*")}$`);
		return this.#fns.flatMap((f) => { const name = this.title(f); return re.test(name) ? [{ name, at: f.at, size: f.end - f.at }] : []; });
	}
	/** Of a variable that each thread has its own of: where in the thread's block. Of any other: its address. */
	datum(name: string): number | undefined { return this.#data.get(name); }

	/** The functions that the instruction at `offset` belongs to: the innermost first, then the one that the compiler has put it into, and so on. Empty if nothing is known. */
	at(offset: number): Loc[] { const at = this.address(offset); return at === undefined ? [] : this.atAddress(at); }
	atAddress(at: number): Loc[] {
		const f = this.function(at);
		if (!f) return [];
		if (this.#pair) { const there = this.#pair.map.to(at); return there === undefined ? [{ fn: demangle(f.name) }] : this.#pair.of.atAddress(there); }
		this.#debug ??= new Debug((n) => this.section(n));
		return this.#debug.at(at, demangle(f.name));
	}
	function(at: number): Fn | undefined {
		let lo = 0, hi = this.#fns.length;
		while (lo < hi) { const m = (lo + hi) >> 1; if (this.#fns[m]!.at <= at) lo = m + 1; else hi = m; }
		const f = this.#fns[lo - 1];
		return f && at < f.end ? f : undefined;
	}
}

// ---- lines for a build without them ------------------------------------------------------------------------------------------------------

/** How well the code of the two builds fits: instructions of the program in functions that the other build has too, those that stand at the same place there or were moved a little, and calls, of which none should go to another function. */
export interface Fit { functions: number; paired: number; instructions: number; same: number; moved: number; calls: number; astray: number }
/** An instruction without the part that says where something else is: that changes when anything before it changes its length. */
const bare = (w: number): number => ((w & 0x1f000000) === 0x10000000 ? w & 0x9f00001f : (w & 0x7c000000) === 0x14000000 ? w & 0xfc000000 : (w & 0x7f800000) === 0x11000000 ? w & 0xffc003ff : (w & 0x3b000000) === 0x39000000 ? w & 0xffc003ff : w) >>> 0;
/**
 * From an address in the release build to one in the build with debug data. The two have the same functions, by the same names (which end in a hash of the source), and
 * nearly the same code: with debug data, the compiler doesn't move instructions across those that save registers.
 */
class Pair {
	#a: Program; #b: Program; #A: Uint32Array; #B: Uint32Array; #a0: number; #b0: number;
	#there = new Map<string, Fn | null>(); #maps = new Map<number, Int32Array>();
	constructor(a: Program, b: Program) {
		this.#a = a; this.#b = b; ({ at: this.#a0, words: this.#A } = a.code); ({ at: this.#b0, words: this.#B } = b.code);
		// A name that two functions share, as C's static ones can, tells nothing.
		for (const f of b.functions) this.#there.set(f.name, this.#there.has(f.name) ? null : f);
	}
	#map(f: Fn, g: Fn): Int32Array {
		let m = this.#maps.get(f.at);
		if (m) return m;
		const n = (f.end - f.at) >> 2, N = (g.end - g.at) >> 2, i = (f.at - this.#a0) >> 2, j = (g.at - this.#b0) >> 2, used = new Uint8Array(N);
		const x = Array.from({ length: n }, (_, k) => bare(this.#A[i + k]!)), y = Array.from({ length: N }, (_, k) => bare(this.#B[j + k]!));
		m = new Int32Array(n).fill(-1);
		// What stands between the same instructions before and after it, from the front: a run of 4 that is the same puts the two in step.
		const same = (k: number, q: number, len: number): boolean => { for (let c = 0; c < len; c++) if (x[k + c] !== y[q + c] || x[k + c] === undefined) return false; return true; };
		for (let k = 0, q = 0; k < n && q < N;) {
			if (x[k] === y[q]) { m[k] = q; used[q] = 1; k++; q++; continue; }
			let step: [number, number] | undefined;
			for (let d = 1; d < 48 && !step; d++) for (let c = 0; c <= d; c++) if (same(k + c, q + d - c, 4)) { step = [c, d - c]; break; }
			if (!step) { k++; q++; continue; }
			k += step[0]; q += step[1];
		}
		// The others: the nearest one that is the same and that no other stands for.
		const by = new Map<number, number[]>();
		y.forEach((w, q) => { if (!used[q]) { const l = by.get(w); if (l) l.push(q); else by.set(w, [q]); } });
		for (let k = 0, last = 0; k < n; k++) {
			if (m[k]! >= 0) { last = m[k]!; continue; }
			const l = by.get(x[k]!); let best = -1;
			for (let c = 0; c < (l?.length ?? 0); c++) if (Math.abs(l![c]! - last) < 64 && (best < 0 || Math.abs(l![c]! - last) < Math.abs(l![best]! - last))) best = c;
			m[k] = best >= 0 ? l!.splice(best, 1)[0]! : ~last;
		}
		this.#maps.set(f.at, m);
		return m;
	}
	to(at: number): number | undefined {
		const f = this.#a.function(at), g = f && this.#there.get(f.name);
		if (!f || !g) return undefined;
		const q = this.#map(f, g)[(at - f.at) >> 2]!;
		return g.at + 4 * Math.min(q < 0 ? ~q : q, ((g.end - g.at) >> 2) - 1);
	}
	fit(): Fit {
		const r: Fit = { functions: 0, paired: 0, instructions: 0, same: 0, moved: 0, calls: 0, astray: 0 }, call = (w: number): boolean => (w & 0xfc000000) >>> 0 === 0x94000000, target = (w: number, at: number): number => at + 4 * ((w << 6) >> 6);
		for (const f of this.#a.functions) {
			const g = this.#there.get(f.name), n = (f.end - f.at) >> 2;
			r.functions++; r.instructions += n;
			if (!g) continue;
			r.paired++;
			this.#map(f, g).forEach((q, k) => {
				if (q < 0) return;
				if (q === k) r.same++; else r.moved++;
				const w = this.#A[((f.at - this.#a0) >> 2) + k]!, v = this.#B[((g.at - this.#b0) >> 2) + q]!;
				if (!call(w) || !call(v)) return;
				const x = this.#a.function(target(w, f.at + 4 * k)), y = this.#b.function(target(v, g.at + 4 * q));
				if (x && y) { r.calls++; if (x.name !== y.name) r.astray++; }
			});
		}
		this.#maps.clear();
		return r;
	}
}

// ---- debug data (DWARF 4, as Blood writes it, and 5 for the lines of C) ------------------------------------------------------------------

interface Die { fn: number; ranges: [number, number][]; callFile: number; callLine: number; inner: Die[] }
interface Unit { at: number; end: number; abbrev: number; version: number; addr: number; stmt: number }
class Debug {
	#s: (name: string) => Uint8Array | undefined;
	/** All functions with code, by address, each with those put into it. */ #tops: { from: number; to: number; die: Die; unit: Unit }[] = [];
	#names = new Map<number, string>();
	#lines = new Map<number, Lines>();
	#units: Unit[] = [];
	#abbrevs = new Map<number, Map<number, { tag: number; kids: boolean; attrs: [number, number, number][] }>>();
	constructor(section: (name: string) => Uint8Array | undefined) {
		this.#s = section;
		try { this.#read(); } catch (e) { if (!(e instanceof RangeError)) throw e; }
		this.#tops.sort((x, y) => x.from - y.from);
	}
	#table(at: number): Map<number, { tag: number; kids: boolean; attrs: [number, number, number][] }> {
		let t = this.#abbrevs.get(at);
		if (t) return t;
		this.#abbrevs.set(at, (t = new Map()));
		const r = new Reader(this.#s(".debug_abbrev")!); r.p = at;
		for (let code; (code = r.uleb());) { const tag = r.uleb(), kids = !!r.u8(), attrs: [number, number, number][] = []; for (;;) { const a = r.uleb(), f = r.uleb(), c = f === 0x21 ? r.sleb() : 0; if (!a && !f) break; attrs.push([a, f, c]); } t.set(code, { tag, kids, attrs }); }
		return t;
	}
	#read(): void {
		const info = this.#s(".debug_info"), str = this.#s(".debug_str");
		if (!info) return;
		const r = new Reader(info), strings = str ? new Reader(str) : undefined, ranges = this.#s(".debug_ranges");
		while (r.p < info.length) {
			const at = r.p, end = r.u32() + r.p, version = r.u16();
			// Version 5 is C's start-up code here. Its functions have names in the symbol table.
			if (version !== 4) { r.p = end; continue; }
			const abbrev = r.u32(); r.u8();
			const unit: Unit = { at, end, abbrev, version, addr: 0, stmt: -1 }, table = this.#table(abbrev);
			this.#units.push(unit);
			const stack: (Die | undefined)[] = [];
			while (r.p < end) {
				const die = r.p, code = r.uleb();
				if (!code) { stack.pop(); if (!stack.length) break; continue; }
				const ab = table.get(code)!;
				let low = 0, high = 0, rng = -1, name: string | undefined, origin = -1, spec = -1, callFile = 0, callLine = 0;
				for (const [a, f] of ab.attrs) {
					let v = 0, s: string | undefined;
					switch (f) {
						case 0x01: v = r.u64(); break;
						case 0x0b: case 0x0c: v = r.u8(); break;
						case 0x05: v = r.u16(); break;
						case 0x06: case 0x17: v = r.u32(); break;
						case 0x07: v = r.u64(); break;
						case 0x08: s = r.str(); break;
						case 0x0d: v = r.sleb(); break;
						case 0x0f: v = r.uleb(); break;
						case 0x0e: v = r.u32(); if (a === 3 && strings) { strings.p = v; s = strings.str(); } break;
						case 0x18: { const n = r.uleb(); r.p += n; break; }
						case 0x0a: { const n = r.u8(); r.p += n; break; }
						case 0x19: v = 1; break;
						case 0x13: v = at + r.u32(); break;
						case 0x10: v = r.u32(); break;
						default: throw new Error(`debug data has the form 0x${f.toString(16)}, which this reader doesn't know`);
					}
					if (a === 0x11) low = v; else if (a === 0x12) high = f === 0x01 ? v : low + v; else if (a === 0x55) rng = v; else if (a === 0x03) name = s; else if (a === 0x31) origin = v; else if (a === 0x47) spec = v;
					else if (a === 0x58) callFile = v; else if (a === 0x59) callLine = v; else if (a === 0x10) unit.stmt = v;
				}
				if (ab.tag === 0x11) unit.addr = low;
				let d: Die | undefined;
				if (ab.tag === 0x2e || ab.tag === 0x1d) {
					if (name !== undefined) this.#names.set(die, name);
					const list: [number, number][] = [];
					if (rng >= 0 && ranges) { const q = new Reader(ranges); q.p = rng; for (let base = unit.addr; ;) { const x = q.u64(), y = q.u64(); if (!x && !y) break; if (x > 2 ** 63) { base = y; continue; } if (y > x && base + x > 0xffff) list.push([base + x, base + y]); } }
					else if (high > low && low > 0xffff) list.push([low, high]); // the linker leaves what it threw away at 0
					d = { fn: origin >= 0 ? origin : spec >= 0 ? spec : die, ranges: list, callFile, callLine, inner: [] };
					if (ab.tag === 0x2e) for (const [from, to] of list) this.#tops.push({ from, to, die: d, unit });
					else if (list.length) { for (let k = stack.length; k--;) if (stack[k]) { stack[k]!.inner.push(d); break; } }
				}
				if (ab.kids) stack.push(d); else if (!stack.length) break;
			}
			r.p = end;
		}
	}
	at(at: number, name: string): Loc[] {
		let lo = 0, hi = this.#tops.length;
		while (lo < hi) { const m = (lo + hi) >> 1; if (this.#tops[m]!.from <= at) lo = m + 1; else hi = m; }
		const top = this.#tops[lo - 1];
		if (!top || at >= top.to) return [{ fn: name }];
		if (top.unit.stmt < 0) return [{ fn: this.#names.get(top.die.fn) ?? name }];
		let lines = this.#lines.get(top.unit.stmt);
		if (!lines) this.#lines.set(top.unit.stmt, (lines = new Lines(this.#s, top.unit.stmt)));
		const chain: Die[] = [top.die];
		for (let d: Die | undefined = top.die; (d = d.inner.find((x) => x.ranges.some(([a, b]) => at >= a && at < b)));) chain.push(d);
		const here = lines.at(at), out: Loc[] = [];
		// Each of them stands at the line where it calls the next one in.
		for (let k = chain.length; k--;) { const d = chain[k]!, call = chain[k + 1], file = call ? lines.file(call.callFile) : here?.file, line = call ? call.callLine : here?.line; out.push({ fn: this.#names.get(d.fn) ?? (k ? "?" : name), ...(file ? { file } : {}), ...(line ? { line } : {}) }); }
		return out;
	}
}

class Lines {
	#files: string[] = [];
	#rows: { at: number; file: number; line: number; end: boolean }[] = [];
	#five = false;
	constructor(section: (name: string) => Uint8Array | undefined, at: number) {
		const r = new Reader(section(".debug_line")!);
		r.p = at;
		const end = r.u32() + r.p, version = r.u16();
		this.#five = version >= 5;
		if (this.#five) { r.u8(); r.u8(); }
		const program = r.u32() + r.p, min = r.u8(); r.u8();
		r.u8(); // is_stmt
		const base = (r.u8() << 24) >> 24, range = r.u8(), op = r.u8(), args = [0]; for (let i = 1; i < op; i++) args.push(r.u8());
		if (this.#five) return; // not needed: names of C functions come from the symbol table
		const dirs = [""]; for (let s; (s = r.str());) dirs.push(s);
		this.#files = [""]; for (let s; (s = r.str());) { const d = r.uleb(); r.uleb(); r.uleb(); this.#files.push(s.startsWith("/") || !dirs[d] ? s : `${dirs[d]}/${s}`); }
		r.p = program;
		let a = 0, file = 1, line = 1;
		const row = (last = false): void => void this.#rows.push({ at: a, file, line, end: last });
		while (r.p < end) {
			const o = r.u8();
			if (o >= op) { const x = o - op; a += min * Math.floor(x / range); line += base + (x % range); row(); }
			else if (o === 0) { const n = r.uleb(), next = r.p + n, what = r.u8(); if (what === 1) { row(true); a = 0; file = 1; line = 1; } else if (what === 2) a = r.u64(); r.p = next; }
			else if (o === 1) row();
			else if (o === 2) a += min * r.uleb();
			else if (o === 3) line += r.sleb();
			else if (o === 4) file = r.uleb();
			else if (o === 5) r.uleb();
			else if (o === 8) a += min * Math.floor((255 - op) / range);
			else if (o === 9) a += r.u16();
			else if (o === 12) r.uleb();
			else if (o > 12) for (let i = 0; i < args[o]!; i++) r.uleb();
		}
	}
	file(n: number): string | undefined { return this.#files[n]; }
	at(at: number): { file?: string; line: number } | undefined {
		// The last row at or before it, within its sequence.
		let best: (typeof this.rows)[number] | undefined;
		for (let i = 0; i < this.#rows.length; i++) { const x = this.#rows[i]!, y = this.#rows[i + 1]; if (!x.end && x.at <= at && y && at < y.at) { best = x; break; } }
		return best && { file: this.#files[best.file], line: best.line };
	}
	private get rows(): { at: number; file: number; line: number; end: boolean }[] { return this.#rows; }
}

// SPDX-License-Identifier: MIT
// Makes a program that was compiled to WebAssembly (toolchain/) fit for a machine whose runs can be repeated. It rewrites the module:
//
// - Time. Each stretch of code counts its instructions down in a global. Function entries and heads of loops look whether it is below zero, and
//   then the program calls out (system call -1, which no kernel has), so the machine can take the CPU from it there, or end it. What counts: every
//   instruction but constants, moves between locals and the ends of blocks. A copy or fill of memory counts one for each 16 bytes, too.
// - NaN. WebAssembly leaves the bits of a NaN that arithmetic makes to the engine, and V8's two compilers differ. Here it is always the same one.
// - The stack. How deep calls can go depends on the engine and on which of its compilers made a function. Here a count of its own ends the program first.
// - Memory. Growing past the machine's cap fails, always at the same size. Below it, only the host can fail, and that is told apart.
//
// It needs no other tool and gives the same bytes everywhere. It runs once for a program, before a machine is made of it, so also at build time.

/** Goes into the identity of every program: with another version, what a seed leads to is another run. */
export const PREPARED = 1;
export const SECTION = "rekernel.aot";
/** Exports that the host uses (native.ts). */
export const EXPORTS = { fuel: "rk_fuel", depth: "rk_depth", why: "rk_why", cap: "rk_cap" } as const;
/** In the global `why`, at a trap that isn't the program's own. */
export const WHY = { stack: 1, host: 2 } as const;

/** The module is none that can be run here, and why. */
export class NotPreparable extends Error { override name = "NotPreparable"; }
const no = (why: string): never => { throw new NotPreparable(why); };

const I32 = 0x7f, I64 = 0x7e, F32 = 0x7d, F64 = 0x7c;

class Reader {
	b: Uint8Array; p: number;
	constructor(b: Uint8Array, p = 0) { this.b = b; this.p = p; }
	u8(): number { if (this.p >= this.b.length) no("the module is cut short"); return this.b[this.p++]!; }
	u32(): number { let r = 0, s = 1; for (let i = 0; i < 5; i++) { const x = this.u8(); r += (x & 127) * s; if (x < 128) return r; s *= 128; } return no("a broken number in the module"); }
	/** Any LEB128 number, left as it is. */
	skip(): void { while (this.u8() >= 128); }
	s33(): number { let r = 0, s = 1; for (let i = 0; i < 5; i++) { const x = this.u8(); r += (x & 127) * s; s *= 128; if (x < 128) return x & 64 ? r - s : r; } return no("a broken number in the module"); }
	name(): string { const n = this.u32(), s = new TextDecoder().decode(this.b.subarray(this.p, this.p + n)); this.p += n; return s; }
	vec<T>(f: () => T): T[] { return Array.from({ length: this.u32() }, f); }
}
const leb = (x: number): number[] => { const o: number[] = []; for (;;) { const b = x % 128; x = Math.floor(x / 128); if (!x) { o.push(b); return o; } o.push(b + 128); } };
const sleb = (x: number): number[] => { const o: number[] = []; for (;;) { const b = ((x % 128) + 128) % 128; x = Math.floor(x / 128); if ((x === 0 && !(b & 64)) || (x === -1 && b & 64)) { o.push(b); return o; } o.push(b + 128); } };
const str = (s: string): number[] => { const b = new TextEncoder().encode(s); return [...leb(b.length), ...b]; };
const cat = (parts: ArrayLike<number>[]): Uint8Array<ArrayBuffer> => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };

// How many operands an instruction takes and gives, for those with a fixed number and no immediates that matter: [from, to, in, out].
const ARITY = new Map<number, [number, number]>();
for (const [a, b, i, o] of [[0x28, 0x35, 1, 1], [0x36, 0x3e, 2, 0], [0x3f, 0x3f, 0, 1], [0x40, 0x40, 1, 1], [0x41, 0x44, 0, 1], [0x45, 0x45, 1, 1], [0x46, 0x4f, 2, 1], [0x50, 0x50, 1, 1], [0x51, 0x66, 2, 1], [0x67, 0x69, 1, 1], [0x6a, 0x78, 2, 1], [0x79, 0x7b, 1, 1], [0x7c, 0x8a, 2, 1], [0x8b, 0x91, 1, 1], [0x92, 0x98, 2, 1], [0x99, 0x9f, 1, 1], [0xa0, 0xa6, 2, 1], [0xa7, 0xc4, 1, 1]] as const)
	for (let x = a; x <= b; x++) ARITY.set(x, [i, o]);
const within = (x: number, ...r: [number, number][]): boolean => r.some(([a, b]) => x >= a && x <= b);
/** Its result can be a NaN whose bits are the engine's choice. */
const makesNaN = (op: number): number => (within(op, [0x8d, 0x97]) || op === 0xb6 ? F32 : within(op, [0x9b, 0xa5]) || op === 0xbb ? F64 : 0);
/** What it does doesn't depend on which NaN it gets: arithmetic, comparisons, conversions to integers. */
const blind = (op: number): boolean => !!makesNaN(op) || within(op, [0x5b, 0x66], [0xa8, 0xab], [0xae, 0xb1]) || op === 0x1a;
/** Moves and constants, which a compiler makes nothing of, or little. */
const free = (op: number): boolean => op <= 0x07 && op !== 0 && op !== 4 || op === 0x0b || op === 0x19 || op === 0x18 || op === 0x1a || within(op, [0x20, 0x22], [0x41, 0x44]);

interface FuncType { params: number[]; results: number[] }
interface Env { types: FuncType[]; /** By function index. */ funcs: number[]; tags: number[]; extraTypes: number[][]; fuel: number; depth: number; tick: number; overflow: number; copy: number; fill: number; grow: number }

/** Fuel below zero: call out. The value is on the stack. */
const checked = (e: Env, t: number): number[] => [0x22, ...leb(t), 0x24, ...leb(e.fuel), 0x20, ...leb(t), 0x42, 0, 0x53, 0x04, 0x40, 0x10, ...leb(e.tick), 0x0b];
const spend = (e: Env, w: number): number[] => [0x23, ...leb(e.fuel), 0x42, ...sleb(w), 0x7d];

/** One function body, with its locals. */
function rewrite(b: Uint8Array, type: FuncType, e: Env): Uint8Array {
	const r = new Reader(b), locals: number[][] = [];
	let n = type.params.length;
	for (let k = r.u32(); k; k--) { const c = r.u32(), t = r.u8(); if (t === 0x7b) no("it uses SIMD. Compile it without -msimd128"); locals.push([...leb(c), t]); n += c; }
	if (n + 4 > 50_000) no("a function has too many variables for an engine");
	const T = n, D = n + 1, S = n + 2, X = n + 3; // scratch: fuel, depth, a float, a double
	const parts: ArrayLike<number>[] = [], NONE: number[] = [], returns: number[] = [];
	let from = r.p, calls = false;
	const flush = (to: number): void => { parts.push(b.subarray(from, to)); from = to; };
	/** A place to fill in later. */
	const slot = (): number => parts.push(NONE) - 1;

	// The operand stack, as far as it matters: which entries are a NaN that may need to be made the usual one, by the slot after the instruction that made it.
	type Entry = { at: number; t: number } | null;
	const stack: Entry[] = [], frames: { height: number; params: number; results: number; dead: boolean; head: number }[] = [];
	let dead = false, most = 0;
	const push = (x: Entry = null): void => { stack.push(x); if (stack.length > most) most = stack.length; };
	const usual = (x: Entry | undefined): void => {
		if (!x) return;
		const l = leb(x.t === F32 ? S : X);
		parts[x.at] = [0x22, ...l, ...(x.t === F32 ? [0x43, 0, 0, 0xc0, 0x7f] : [0x44, 0, 0, 0, 0, 0, 0, 0xf8, 0x7f]), 0x20, ...l, 0x20, ...l, x.t === F32 ? 0x5b : 0x61, 0x1b];
	};
	const pop = (k: number, see = true): void => { for (; k; k--) { if (stack.length > frames.at(-1)!.height) { const x = stack.pop(); if (see) usual(x); } } };
	/** Whatever may go along with a jump. */
	const seen = (): void => { for (let i = frames.at(-1)!.height; i < stack.length; i++) { usual(stack[i]); stack[i] = null; } };

	// Stretches of code that run as a whole.
	let weight = 0, open = -1, loop = false, first = -2, entry = 0;
	const close = (): void => { if (open === first) parts[open] = weight ? [...spend(e, (entry = weight)), 0x24, ...leb(e.fuel)] : NONE; else if (open >= 0 && (weight || loop)) parts[open] = loop ? [...spend(e, weight), ...checked(e, T)] : [...spend(e, weight), 0x24, ...leb(e.fuel)]; open = -1; weight = 0; loop = false; };
	const start = (isLoop = false): void => { close(); flush(r.p); open = slot(); loop = isLoop; };

	const blockType = (): [number, number] => { const x = r.s33(); if (x === -64) return [0, 0]; if (x < 0) { if (x === -5) no("it uses SIMD. Compile it without -msimd128"); return [0, 1]; } const t = e.types[x]!; return [t.params.length, t.results.length]; };
	const enter = (params: number, results: number): void => { seen(); frames.push({ height: Math.max(frames.at(-1)!.height, stack.length - params), params, results, dead, head: 0 }); };
	const reset = (f: { height: number }, k: number): void => { stack.length = Math.min(stack.length, f.height); while (stack.length < f.height) stack.push(null); for (; k; k--) push(); };

	const body = slot();
	frames.push({ height: 0, params: 0, results: type.results.length, dead: false, head: 0 });
	start();
	first = open;
	for (;;) {
		const at = r.p, op = r.u8();
		if (!dead && !free(op)) weight++;
		if (ARITY.has(op)) {
			if (op <= 0x3e) { r.skip(); r.skip(); } else if (op <= 0x40) { r.skip(); } else if (op === 0x41 || op === 0x42) r.skip(); else if (op === 0x43) r.p += 4; else if (op === 0x44) r.p += 8;
			if (op === 0x40) { flush(at); parts.push([0x10, ...leb(e.grow)]); from = r.p; }
			if (dead) continue;
			const [i, o] = ARITY.get(op)!, t = makesNaN(op);
			pop(i, !blind(op));
			if (t) { flush(r.p); push({ at: slot(), t }); } else if (o) push();
			continue;
		}
		switch (op) {
			case 0x00: dead = true; break;
			case 0x01: break;
			case 0x02: case 0x03: case 0x04: case 0x06: {
				const [p, q] = blockType();
				if (op === 0x04 && !dead) pop(1);
				enter(p, q);
				if (!dead && (op === 0x03 || op === 0x04)) start(op === 0x03);
				break;
			}
			case 0x05: case 0x07: case 0x19: {
				const f = frames.at(-1)!;
				if (!dead) seen();
				close();
				dead = f.dead;
				reset(f, op === 0x05 ? f.params : op === 0x07 ? e.types[e.tags[r.u32()] ?? no("a tag that isn't there")]!.params.length : 0);
				if (op !== 0x05) { flush(r.p); parts.push([0x20, ...leb(D), 0x24, ...leb(e.depth)]); calls = true; }
				if (!dead) start();
				break;
			}
			case 0x18: case 0x0b: {
				if (op === 0x18) r.skip();
				const f = frames.pop()!;
				if (!frames.length) {
					frames.push(f);
					if (!dead) seen();
					close();
					flush(at);
					if (r.p !== b.length) no("a function goes on after its end");
					return finish();
				}
				if (!dead) { frames.push(f); seen(); frames.pop(); }
				close();
				dead = f.dead;
				reset(f, f.results);
				if (!dead) start();
				break;
			}
			case 0x08: r.skip(); if (!dead) seen(); dead = true; break;
			case 0x09: r.skip(); dead = true; break;
			case 0x0c: r.skip(); if (!dead) seen(); dead = true; break;
			case 0x0d: r.skip(); if (!dead) { pop(1); seen(); start(); } break;
			case 0x0e: for (let k = r.u32() + 1; k; k--) r.skip(); if (!dead) seen(); dead = true; break;
			case 0x0f: if (!dead) seen(); flush(at); parts.push([0x0c, ...leb(frames.length - 1)]); returns.push(parts.length - 1); from = r.p; dead = true; break;
			case 0x10: case 0x11: {
				const t = op === 0x10 ? e.types[e.funcs[r.u32()] ?? no("a call of a function that isn't there")]! : e.types[r.u32()]!;
				if (op === 0x11) r.skip();
				calls = true;
				if (dead) break;
				pop(t.params.length + (op === 0x11 ? 1 : 0));
				for (const _ of t.results) push();
				break;
			}
			case 0x1a: if (!dead) pop(1, false); break;
			case 0x1b: case 0x1c: if (op === 0x1c) r.vec(() => r.u8()); if (!dead) { pop(3); push(); } break;
			case 0x20: case 0x23: r.skip(); if (!dead) push(); break;
			case 0x21: case 0x24: r.skip(); if (!dead) pop(1); break;
			case 0x22: r.skip(); if (!dead) { pop(1); push(); } break;
			case 0x25: r.skip(); if (!dead) { pop(1); push(); } break;
			case 0x26: r.skip(); if (!dead) pop(2); break;
			case 0xd0: case 0xd2: r.skip(); if (!dead) push(); break;
			case 0xd1: if (!dead) { pop(1); push(); } break;
			case 0xfc: {
				const x = r.u32();
				if (x <= 7) { if (!dead) { pop(1, false); push(); } break; }
				if (x === 8 || x === 10 || x === 12 || x === 14) { r.skip(); r.skip(); } else if (x <= 17) r.skip(); else no(`it uses an instruction that isn't known here (0xfc ${x})`);
				if (x === 10 || x === 11) { flush(at); parts.push([0x10, ...leb(x === 10 ? e.copy : e.fill)]); from = r.p; }
				if (x === 15) no("it grows a table, which can fail in one engine and not in another");
				if (!dead) { pop(x === 9 || x === 13 || x === 16 ? 0 : 3); if (x === 16) push(); }
				break;
			}
			case 0x0a: case 0x1f: no("it uses the newer kind of exceptions. Compile it without -wasm-use-legacy-eh=false"); break;
			case 0xfd: no("it uses SIMD. Compile it without -msimd128"); break;
			case 0xfe: no("it uses atomics or threads. There is one thread here"); break;
			case 0x12: case 0x13: no("it uses tail calls. Compile it without -mtail-call"); break;
			default: no(`it uses an instruction that isn't known here (0x${op.toString(16)})`);
		}
	}
	function finish(): Uint8Array {
		const out = type.results, head: number[] = [];
		// Functions that call others count how deep they stand. One that doesn't adds its own frame at most, for which there is room unless it is huge.
		const frame = 8 * (n + most) + 12 * type.params.length + 96; // what V8's compilers take, the larger of the two (test/frames.ts)
		if (calls || frame > 4096) {
			parts[first] = NONE; // it is counted at the entry
			let bt: number[];
			if (out.length < 2) bt = out.length ? [out[0]!] : [0x40]; else { bt = sleb(e.types.length + e.extraTypes.length); e.extraTypes.push([0x60, 0, ...leb(out.length), ...out]); }
			head.push(0x23, ...leb(e.depth), 0x41, ...sleb(frame), 0x6b, 0x22, ...leb(D), 0x24, ...leb(e.depth), 0x20, ...leb(D), 0x41, 0, 0x48, 0x04, 0x40, 0x10, ...leb(e.overflow), 0x0b, ...spend(e, entry), ...checked(e, T), 0x02, ...bt);
			parts.push([0x0b, 0x20, ...leb(D), 0x41, ...sleb(frame), 0x6a, 0x24, ...leb(e.depth), 0x0b]);
		} else { for (const i of returns) parts[i] = [0x0f]; parts.push([0x0b]); }
		parts[body] = head;
		const decl = [...leb(locals.length + 4), ...locals.flat(), 1, I64, 1, I32, 1, F32, 1, F64];
		return cat([decl, ...parts]);
	}
}

/** What a program that prepare() made says of itself: its identity, which a machine finds it by. */
export interface Program { version: number; /** Its memory at the start, and at most if it says so, in pages of 64 KiB. */ pages: number; most?: number; /** The first 20 bytes of a SHA-256 of all of it, as hex. */ id: string }
/** Of a module that prepare() made, compiled or as bytes; undefined for any other. */
export function programOf(m: WebAssembly.Module): Program | undefined {
	const s = WebAssembly.Module.customSections(m, SECTION)[0];
	return s && (JSON.parse(new TextDecoder().decode(s)) as Program);
}
export const isWasm = (b: Uint8Array): boolean => b.length >= 8 && b[0] === 0 && b[1] === 0x61 && b[2] === 0x73 && b[3] === 0x6d;

const digest = async (b: Uint8Array): Promise<string> => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", b as BufferSource)).subarray(0, 20), (v) => v.toString(16).padStart(2, "0")).join("");
/** The bytes of a module that rk-cc made, fit for a machine. Of one that is fit already, the same bytes. */
export async function prepare(wasm: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
	if (!isWasm(wasm)) no("it isn't a WebAssembly module");
	const r = new Reader(new Uint8Array(wasm), 8), sections: { id: number; b: Uint8Array }[] = [];
	let from = 0;
	while (r.p < r.b.length) { const at = r.p, id = r.u8(), n = r.u32(); if (r.p + n > r.b.length) no("the module is cut short"); sections.push({ id, b: r.b.subarray(r.p, (r.p += n)) }); if (id === 0 && new Reader(sections.at(-1)!.b).name() === SECTION) from = at; }
	if (from) { // Made here already, if it is whole. That says nothing about who made it.
		if (r.b.length !== from + 1 + leb(sections.at(-1)!.b.length).length + sections.at(-1)!.b.length || (JSON.parse(new TextDecoder().decode(sections.at(-1)!.b.subarray(1 + SECTION.length))) as Program).id !== (await digest(r.b.slice(0, from)))) no("it was prepared, and changed since then. Take what the compiler made");
		return r.b as Uint8Array<ArrayBuffer>;
	}
	const of = (id: number): Reader => new Reader(sections.find((s) => s.id === id)?.b ?? Uint8Array.of(0));

	const t = of(1), types = t.vec((): FuncType => { if (t.u8() !== 0x60) no("it has types that aren't functions"); return { params: t.vec(() => t.u8()), results: t.vec(() => t.u8()) }; });
	const i = of(2), imports = i.vec(() => { const from = `${i.name()} ${i.name()}`, kind = i.u8(); if (kind !== 0) no(`it needs "${from}", which isn't a function. Compile it with toolchain/`); return { from, type: i.u32() }; });
	for (const x of imports) if (x.from !== "kw syscall") no(`it needs the function "${x.from}", which nothing here has. Compile it with toolchain/, whose programs need only the kernel's`);
	if (imports.length !== 1) no("it makes no system calls through \"kw\" \"syscall\". Compile it with toolchain/");
	const f = of(3), funcs = [imports[0]!.type, ...f.vec(() => f.u32())];
	const g = of(13), tags = g.vec(() => { g.u8(); return g.u32(); });
	const m = of(5), memories = m.vec(() => { const flags = m.u8(); m.skip(); if (flags & 1) m.skip(); return flags; });
	if (memories.length !== 1 || !(memories[0]! & 4) || memories[0]! & 2) no("its memory isn't one of 64 bits for one thread. Compile it with toolchain/");
	const w = of(5);
	w.u32(); w.u8();
	const pages = w.u32(), most = memories[0]! & 1 ? w.u32() : undefined;
	if (sections.some((s) => s.id === 8)) no("it has a start function");
	const x = of(7), exports = new Map(x.vec((): [string, { kind: number; i: number }] => [x.name(), { kind: x.u8(), i: x.u32() }])), names = [...exports.keys()];
	for (const n of Object.values(EXPORTS)) if (names.includes(n)) no(`it exports "${n}", a name that is needed here`);
	for (const n of ["memory", "_start_c", "__heap_base"]) if (!names.includes(n)) no(`it doesn't export "${n}". Compile it with toolchain/`);
	const begins = exports.get("_start_c")!, how = types[funcs[begins.i]!];
	if (exports.get("memory")!.kind !== 2 || exports.get("__heap_base")!.kind !== 3 || begins.kind !== 0 || !how || `${how.params}` !== `${I64}` || how.results.length) no("its exports aren't what they should be: a memory, a function that takes an address, and a number. Compile it with toolchain/");

	const globals = of(6).u32(), nt = types.length, own: number[][] = [[0x60, 0, 0], [0x60, 3, I64, I64, I64, 0], [0x60, 3, I64, I32, I64, 0], [0x60, 1, I64, 1, I64]], nf = funcs.length;
	const e: Env = { types, funcs, tags, extraTypes: own, fuel: globals, depth: globals + 1, tick: nf, overflow: nf + 1, copy: nf + 2, fill: nf + 3, grow: nf + 4 };
	const why = globals + 2, cap = globals + 3, code = of(10), size = (b: number[]): number[] => [...leb(b.length), ...b], fuel = leb(e.fuel), stop = (w: number): number[] => [0x41, w, 0x24, ...leb(why), 0x00];
	const bodies: ArrayLike<number>[] = [];
	const nc = code.u32();
	for (let k = 0; k < nc; k++) { const n = code.u32(), b = rewrite(code.b.subarray(code.p, (code.p += n)), types[funcs[k + 1]!]!, e); bodies.push(leb(b.length), b); }
	const nothing = [0x42, 0];
	bodies.push(
		size([0, 0x42, 0x7f, ...nothing, ...nothing, ...nothing, ...nothing, ...nothing, ...nothing, 0x10, 0, 0x1a, 0x0b]),
		size([0, ...stop(WHY.stack), 0x0b]),
		// Counted when it is done: one that is out of bounds has taken no time.
		...[[0xfc, 10, 0, 0], [0xfc, 11, 0]].map((op) => size([0, 0x20, 0, 0x20, 1, 0x20, 2, ...op, 0x23, ...fuel, 0x20, 2, 0x42, 4, 0x88, 0x7d, 0x24, ...fuel, 0x0b])),
		// grow(n): -1 past the cap, by numbers that are the same everywhere; and if the host can't, the program ends
		size([1, 1, I64, 0x23, ...leb(cap), 0x3f, 0, 0x7d, 0x22, 1, 0x42, 0, 0x53, 0x20, 0, 0x20, 1, 0x56, 0x72, 0x04, 0x40, 0x42, 0x7f, 0x0f, 0x0b, 0x20, 0, 0x40, 0, 0x22, 1, 0x42, 0x7f, 0x51, 0x04, 0x40, ...stop(WHY.host), 0x0b, 0x20, 1, 0x0b]),
	);
	/** A section that is a list, with more at its end. */
	const more = (id: number, n: number, add: number[]): Uint8Array => { const s = of(id), k = s.u32(); return cat([leb(k + n), s.b.subarray(s.p), add]); };
	const changed = new Map<number, Uint8Array>([
		[1, more(1, own.length, own.flat())],
		[3, more(3, 5, [nt, nt, nt + 1, nt + 2, nt + 3].flatMap(leb))],
		[5, cat([[1, 4], leb(pages)])], // its own maximum is kept by grow(): what exec gives it comes on top
		[6, more(6, 4, [I64, 1, 0x42, 0, 0x0b, I32, 1, 0x41, 0, 0x0b, I32, 1, 0x41, 0, 0x0b, I64, 1, 0x42, 0, 0x0b])],
		[7, more(7, 4, [EXPORTS.fuel, EXPORTS.depth, EXPORTS.why, EXPORTS.cap].flatMap((n, k) => [...str(n), 3, ...leb(globals + k)]))],
		[10, cat([leb(nc + 5), ...bodies])],
	]);
	if (!sections.some((s) => s.id === 6)) no("it has no globals. Compile it with toolchain/");
	const all = cat([Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0), ...sections.flatMap((s): ArrayLike<number>[] => { const b = changed.get(s.id) ?? s.b; return [[s.id], leb(b.length), b]; })]);
	const id = await digest(all);
	const about = [...str(SECTION), ...new TextEncoder().encode(JSON.stringify({ version: PREPARED, pages, ...(most === undefined ? {} : { most }), id } satisfies Program))];
	return cat([all, [0], leb(about.length), about]);
}

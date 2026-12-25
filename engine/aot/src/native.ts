// SPDX-License-Identifier: MIT
// Programs compiled ahead of time, as processes of the machine's kernel: the host's side of kwnative.c, which is in unkernel's patches to Linux.
//
// A small arm64 ELF stands in the guest for each program (stub()), and its build id says which. When it is started, the kernel has it run here: as a WebAssembly
// instance beside the kernel, with a memory of its own. All else is as for any process. Its system calls go into the registers that an arm64 program would
// have used, and the kernel does them, copying from and to the program's memory through wasm_native_copy().
//
// Time. The program counts its instructions (prepare.ts). Before it goes on, it is told how many it has until the next event or the end of its time slice, whichever
// is first, and calls out at the first loop or function after that. That is system call -1, which does nothing, so the kernel gets a chance to do what is due.
//
// Snapshots. Nobody can read the stack of a program that waits. But the program is a function of what it is told: its arguments, and the result and data of each
// system call. So that is kept, and a copy of the machine runs the program again up to the same point. Its memory must then be what it was, or the copy is refused.
import { contentId } from "../../machine/src/util.ts";
import { EXPORTS, WHY, programOf } from "./prepare.ts";

/** A program that prepare() made, compiled. */
export interface NativeProgram { /** For messages: its path in the guest. */ name: string; /** A WebAssembly.Module. */ module: any; /** How much it may have, in MiB. Default 1024. The stub() has the same number, so that it is part of what the machine is. */ memory?: number }
/** What the machine is to this file. */
export interface Board {
	u8(): Uint8Array; dv(): DataView;
	/** Address of the kernel's struct kw_cpu. */
	cpu(): number;
	/** Instructions until the next event. */
	room(): number;
	/** Time has moved: deliver what is due, and stop here if the caller wants to. */
	passed(): Promise<unknown> | undefined;
	/** Compiled hash.wasm. */
	hash: any;
	watch?: NativeWatch;
}
/** Is told of the program's calls, as the observer is of an arm64 program's (engine/trace). */
export interface NativeWatch {
	/** It goes on, with the registers at `x`. `memory`: its own, undefined at its very start, when its arguments are still where exec put them. `put` writes there, as the kernel does for a call. */
	enter(pid: number, parent: number, x: number, cpu: number, icount: number, memory: (() => Uint8Array) | undefined, put?: (at: number, b: Uint8Array) => void): void;
	/** It goes on, and not from a call. */
	on(pid: number, parent: number): void;
	/** It makes a call, with the registers at `x`. Since the last enter() others may have run, so it says again whose they are. */
	leave(x: number, cpu: number, icount: number, memory: () => Uint8Array): void;
}
/** The host failed, or this code: not the program's doing. */
export class NativeFault extends Error { override name = "NativeFault"; }

type Write = { at: number; b: Uint8Array } | { at: number; zero: number };
/** Something that the program was told. `at`: not at a call, but after so many instructions. */
interface Told { nr: number; r: bigint; w: Write[]; at?: number }
interface Role { path: string; search: string | null; argv: string[]; envp: string[]; actions: { cmd: number; fd: number; srcfd: number; oflag: number; mode: number; path: string }[]; flags: number; pgrp: number; def: Uint8Array; mask: Uint8Array; w: number }
/** A program under way, as plain data. */
export interface NativeTaskState {
	id: number; pid: number; parent: number; /** Of its program. */ program: string;
	/** What the child of a posix_spawn does before its exec. */
	role: Role | null;
	/** What exec gave it: words and strings, and where they stand. Null: it hasn't run yet. */
	start: { at: number; b: Uint8Array } | null;
	log: Told[]; /** Written into its memory since then. */ open: Write[];
	/** Where it stands: at the system call `nr`, `since` instructions after the last that it was told. -1: at none. */
	nr: number; since: number;
	/** Size and hash of its memory. */
	memory: string;
}
export interface NativeState { next: number; tasks: NativeTaskState[]; roles: [number, Role][] }

const EV = { syscall: 1, fault: 2, illegal: 3 } as const;
/** struct kw_regs: x[31], sp, pc. struct kw_cpu: phys_base, pgd, irq, budget, icount. */
const SP = 31 * 8, PC = 32 * 8, CPU = { pgd: 8, budget: 24, icount: 32 } as const;
/** Where the program "stands" during a call. The kernel moves it back by 4 to have the call made again. */
const AT_CALL = 0x1000n;
const DIRECT = 0x10000, PAGE = 4096, WASM_PAGE = 65536, ALL = 2 ** 52;
/** Default of NativeProgram.memory. */
export const MEMORY = 1024;
/** What a machine keeps for snapshots at most, in bytes: 64 for each call, and what the kernel wrote, with 32 for each piece. */
export const LOG_MAX = 64 << 20;
const TICK = -1, SPAWN = 0x6b7700;
const NR = { fcntl: 25, close: 57, dup3: 24, chdir: 49, fchdir: 50, openat: 56, pipe2: 59, read: 63, write: 64, exit: 93, exit_group: 94, rt_sigaction: 134, rt_sigprocmask: 135, setpgid: 154, setsid: 157, clone: 220, execve: 221, wait4: 260 } as const;
const enc = new TextEncoder();
/** Names and arguments are bytes, and needn't be UTF-8: one character for each. */
const bytes = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0)), chars = (b: Uint8Array): string => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return s; };
/** Unwinds the stack of a program that is over. */
const OVER = Symbol("over");

interface Stop { nr: number; a: bigint[] }

class Task {
	readonly s: NativeTaskState;
	readonly #h: NativeHost;
	#mem: WebAssembly.Memory | null = null; #u8 = new Uint8Array(0); #ex: any = null;
	#answer: { ok: (r: bigint) => void; no: (e: unknown) => void } | null = null;
	#call: Stop | null = null; #ended = null as number | NativeFault | null; #wait: (() => void) | null = null;
	#granted = 0;
	over = false;
	/** Too much was told to be kept. */ lost = false;
	/** Bytes kept for snapshots. */ kept = 0;

	constructor(h: NativeHost, s: NativeTaskState) { this.#h = h; this.s = s; }

	get memory(): Uint8Array { if (this.#mem && this.#u8.buffer !== this.#mem.buffer) this.#u8 = new Uint8Array(this.#mem.buffer); return this.#u8; }
	get begun(): boolean { return !!this.s.start; }

	// ---- the program's side ---------------------------------------------------------------------------------------------------

	#stop(nr: number, a: bigint[]): Promise<bigint> {
		if (this.over) return Promise.reject(OVER);
		this.#call = { nr, a };
		const p = new Promise<bigint>((ok, no) => { this.#answer = { ok, no }; });
		this.#came();
		return p;
	}
	#came(): void { const w = this.#wait; this.#wait = null; w?.(); }
	/** Until the program calls or ends. */
	#next(): Promise<void> { return this.#call || this.#ended !== null ? Promise.resolve() : new Promise((r) => (this.#wait = r)); }
	#end(e: number | NativeFault): void { this.#ended = e; this.#came(); }
	/** Let it run for so many instructions. */
	#grant(n: number): void { this.#granted = n; if (this.#ex) this.#ex[EXPORTS.fuel].value = BigInt(n); }
	get #used(): number { return this.#ex ? this.#granted - Number(this.#ex[EXPORTS.fuel].value) : 0; }

	#begin(): void {
		const { start, role } = this.s, { at, b } = start!;
		if (role) {
			this.#u8 = new Uint8Array(D + PAGE); // no instance: only room for what it hands to the kernel
			this.#child(role).then(() => this.#end(EV.illegal), (e: unknown) => this.#threw(e));
			return;
		}
		const syscall = new (WebAssembly as any).Suspending((n: bigint, ...a: bigint[]) => (Number(n) === SPAWN ? this.#spawn(Number(a[0])) : this.#stop(Number(n), a)));
		const x = (this.#ex = new WebAssembly.Instance(this.#h.program(this.s.program), { kw: { syscall } }).exports as any);
		this.#mem = x.memory;
		const have = this.memory.length, need = at + b.length;
		x[EXPORTS.cap].value = BigInt(this.#h.cap(this.s.program));
		x[EXPORTS.depth].value = DEPTH;
		if (need > have) (this.#mem as any).grow(BigInt(Math.ceil((need - have) / WASM_PAGE)));
		this.memory.set(b, at);
		this.#grant(this.#granted);
		(WebAssembly as any).promising(x._start_c)(BigInt(at)).then(() => this.#end(EV.illegal), (e: unknown) => this.#threw(e));
	}
	#threw(e: unknown): void {
		if (e === OVER || this.over) return;
		const W = WebAssembly as any, why = this.#ex?.[EXPORTS.why].value;
		if (e instanceof W.RuntimeError && why !== WHY.host) return this.#end(why === WHY.stack || /memory access out of bounds/.test((e as Error).message) ? EV.fault : EV.illegal);
		if (e instanceof W.Exception) return this.#end(EV.illegal); // a longjmp to nowhere
		const m = why === WHY.host ? "no more memory for it" : (e as Error)?.message ?? String(e);
		this.#end(new NativeFault(`${this.#h.name(this.s.program)}: ${m}`, { cause: e }));
	}
	/** The kernel has dropped it, or the machine is over. */
	release(): void {
		this.over = true;
		const a = this.#answer;
		this.#answer = null;
		if (this.#ex) this.#ex[EXPORTS.fuel].value = -1n;
		a?.no(OVER); // or the engine would keep its stack, and with that its memory, for ever
		this.#ex = null; this.#mem = null; this.#u8 = new Uint8Array(0); this.forget();
	}

	// ---- the kernel's side ----------------------------------------------------------------------------------------------------

	/** One turn: the result of its last call in, the next one out. */
	async run(regs: number): Promise<number> {
		const b = this.#h.board, { s } = this, dv = b.dv(), cpu = b.cpu(), w = b.watch, first = !s.start;
		if (this.#ended !== null) return Number(this.#ended); // the kernel ends a program that trapped, so it isn't asked again
		if (first || s.nr !== TICK) w?.enter(s.pid, this.#h.pidOf(s.parent), regs, cpu, this.#icount(), first ? undefined : () => this.memory, (at, b) => { this.memory.set(b, at); this.#keep({ at, b: b.slice() }, b.length); });
		else w?.on(s.pid, this.#h.pidOf(s.parent));
		const again = !first && s.nr !== TICK && dv.getBigUint64(regs + PC, true) !== AT_CALL;
		if (!again) {
			this.#grant(Math.min(this.#budget(), b.room()));
			if (first) { s.start = this.#arguments(regs); if (!s.start) return EV.fault; this.#begin(); }
			else this.#tell(dv.getBigInt64(regs, true));
			await this.#next();
			if (typeof this.#ended === "object" && this.#ended) throw this.#ended;
			const used = this.#used;
			s.since += used;
			this.#spend(used);
		}
		const c = this.#call;
		if (c && c.nr !== TICK) this.#spend(1);
		const p = b.passed();
		if (p) await p;
		if (!c) return Number(this.#ended);
		s.nr = c.nr;
		dv.setBigUint64(regs + PC, AT_CALL, true);
		if (!again) { for (let i = 0; i < 6; i++) dv.setBigUint64(regs + 8 * i, BigInt.asUintN(64, c.a[i] ?? 0n), true); dv.setBigUint64(regs + 64, BigInt.asUintN(64, BigInt(c.nr)), true); }
		if (c.nr !== TICK) w?.leave(regs, cpu, this.#icount(), () => this.memory);
		return EV.syscall;
	}
	#icount(): number { const dv = this.#h.board.dv(), c = this.#h.board.cpu() + CPU.icount; return dv.getUint32(c, true) + dv.getUint32(c + 4, true) * 2 ** 32; }
	#budget(): number { return Number(this.#h.board.dv().getBigUint64(this.#h.board.cpu() + CPU.budget, true)); }
	#spend(n: number): void {
		const dv = this.#h.board.dv(), c = this.#h.board.cpu();
		dv.setBigUint64(c + CPU.icount, BigInt(this.#icount() + n), true);
		dv.setBigUint64(c + CPU.budget, BigInt(Math.max(0, this.#budget() - n)), true);
	}
	/** Its call has ended with `r`. */
	#tell(r: bigint): void {
		const { s } = this, a = this.#answer!, nr = this.#call!.nr;
		if (nr === TICK) r = 0n;
		if (nr !== TICK || s.open.length) { if (!this.lost) s.log.push({ nr, r, w: s.open, ...(nr === TICK ? { at: s.since } : {}) }); this.#keeps(64); s.open = []; s.since = 0; this.#h.room(); }
		this.#call = null; this.#answer = null;
		a.ok(r);
	}
	/** The kernel copies between its memory at `k` and the program's at `u`. Answers with the bytes that it couldn't. */
	copy(op: number, k: number, u: number, n: number): number {
		const m = this.memory, len = u >= m.length ? 0 : Math.min(n, m.length - u), kernel = this.#h.board.u8();
		if (!len) return n;
		if (op === 0) kernel.set(m.subarray(u, u + len), k);
		else if (op === 1) { const b = kernel.slice(k, k + len); m.set(b, u); this.#keep({ at: u, b }, len); }
		else { m.fill(0, u, u + len); this.#keep({ at: u, zero: len }, 0); }
		return n - len;
	}
	#keep(w: Write, n: number): void { if (!this.lost) { this.s.open.push(w); this.#keeps(n + 32); } }
	#keeps(n: number): void { if (!this.lost) { this.kept += n; this.#h.kept += n; } }
	/** Nothing of it is kept any more. */
	forget(): void { this.#h.kept -= this.kept; this.kept = 0; this.s.log = []; this.s.open = []; }

	/** What exec put on the stack, for the program's own memory: argc, argv, envp, the auxiliary vector and the strings. Undefined if it can't be read. */
	#arguments(regs: number): { at: number; b: Uint8Array } | null {
		const { s } = this;
		if (s.role) return { at: 0, b: new Uint8Array(0) };
		const g = this.#h.guest, at = (Number(this.#h.base(s.program)) + 15) & -16;
		let p = Number(this.#h.board.dv().getBigUint64(regs + SP, true));
		const words: (number | Uint8Array)[] = [], word = (): number => { const b = g(p, 8); if (!b) throw OVER; p += 8; return Number(new DataView(b.buffer).getBigUint64(0, true)); };
		const text = (q: number): Uint8Array => { const out: number[] = []; for (;;) { const b = g(q, Math.min(256, PAGE - (q % PAGE))); if (!b) throw OVER; const e = b.indexOf(0); out.push(...(e < 0 ? b : b.subarray(0, e + 1))); if (e >= 0) return Uint8Array.from(out); q += b.length; } };
		try {
			const argc = word();
			words.push(argc);
			for (let i = 0; i < argc; i++) words.push(text(word()));
			words.push(word());
			for (let q; (q = word());) words.push(text(q));
			words.push(0);
			// Page size, ids, clock ticks, 16 random bytes, the program's name. What speaks of the ELF or of arm64 stays behind.
			for (let k; (k = word());) { const v = word(); if ([6, 11, 12, 13, 14, 17, 23].includes(k)) words.push(k, v); else if (k === 25) { const b = g(v, 16); if (!b) throw OVER; words.push(k, b); } else if (k === 31) words.push(k, text(v)); }
		} catch (e) { if (e === OVER) return null; throw e; }
		const table = 8 * (words.length + 4), size = table + words.reduce<number>((n, w) => n + (typeof w === "number" ? 0 : w.length), 0), b = new Uint8Array(size), dv = new DataView(b.buffer);
		let to = table;
		words.push(0x6b77, Math.ceil((at + size) / PAGE) * PAGE, 0, 0); // where its heap starts
		words.forEach((w, i) => { if (typeof w === "number") dv.setBigUint64(8 * i, BigInt(w), true); else { dv.setBigUint64(8 * i, BigInt(at + to), true); b.set(w, to); to += w.length; } });
		return { at, b };
	}

	// ---- posix_spawn ----------------------------------------------------------------------------------------------------------
	// A program can't fork: nobody can copy its stack. So libc asks for all of posix_spawn at once (toolchain/overlay/src/process), and this makes the calls: a pipe
	// that closes at an exec, a clone, and in the child what is to happen before its exec. The child's errno comes back through the pipe.

	async #sys(nr: number, ...a: (number | bigint)[]): Promise<number> { for (;;) { const r = Number(await this.#stop(nr, a.map(BigInt))); if (r !== -4) return r; } }
	async #spawn(p: number): Promise<bigint> {
		const dv = (): DataView => new DataView(this.memory.buffer);
		let role: Role;
		try { role = this.#asked(p); } catch (e) { if (!(e instanceof RangeError)) throw e; return this.#segv(); }
		const pipe = await this.#sys(NR.pipe2, p + 56, 0o2000000);
		if (pipe < 0) return BigInt(pipe);
		const from = dv().getInt32(p + 56, true), to = dv().getInt32(p + 60, true);
		role.w = to;
		this.#h.roles.set(this.s.id, role);
		const pid = await this.#sys(NR.clone, 17, 0, 0, 0, 0);
		await this.#sys(NR.close, to);
		const got = pid < 0 ? 0 : await this.#sys(NR.read, from, p + 64, 4);
		await this.#sys(NR.close, from);
		this.#h.roles.delete(this.s.id);
		if (pid < 0) return BigInt(pid);
		if (got === 4) { const e = dv().getInt32(p + 64, true); await this.#sys(NR.wait4, pid, 0, 0, 0); return BigInt(-e); }
		const res = Number(dv().getBigUint64(p, true));
		if (res + 4 > this.memory.length) return this.#segv();
		if (res) dv().setInt32(res, pid, true);
		return 0n;
	}
	/** It used a pointer that leads nowhere. */
	#segv(): Promise<never> { return new Promise<never>((_, no) => { this.#answer = { ok: () => {}, no }; this.#end(EV.fault); }); }
	/** What the program wrote down for posix_spawn at `p`. A RangeError: something isn't in its memory. */
	#asked(p: number): Role {
		const u8 = this.memory, v = new DataView(u8.buffer), ptr = (o: number): number => Number(v.getBigUint64(o, true)), i32 = (o: number): number => v.getInt32(o, true), nowhere = (): never => { throw new RangeError(); };
		const str = (a: number): string => { const e = a < u8.length ? u8.indexOf(0, a) : -1; return e < 0 ? nowhere() : chars(u8.subarray(a, e)); }, list = (a: number): string[] => { const out: string[] = []; for (let q; a && (q = ptr(a)); a += 8) out.push(str(q)); return out; };
		const attr = ptr(p + 24), search = ptr(p + 48);
		const role: Role = {
			path: str(ptr(p + 8)), search: search ? str(search) : null, argv: list(ptr(p + 32)), envp: list(ptr(p + 40)), actions: [], w: -1,
			flags: attr ? i32(attr) : 0, pgrp: attr ? i32(attr + 4) : 0, def: attr ? u8.slice(attr + 8, attr + 16) : new Uint8Array(8), mask: attr ? u8.slice(attr + 136, attr + 144) : new Uint8Array(8),
		};
		// struct fdop: next, prev, cmd, fd, srcfd, oflag, mode, path. The newest is first
		for (let op = ptr(p + 16); op; op = ptr(op)) { if (role.actions.length === 1e5) nowhere(); role.actions.unshift({ cmd: i32(op + 16), fd: i32(op + 20), srcfd: i32(op + 24), oflag: i32(op + 28), mode: v.getUint32(op + 32, true), path: str(op + 36) }); }
		return role;
	}
	async #child(r: Role): Promise<void> {
		const put = (at: number, b: Uint8Array): number => { this.#u8.set(b, at); return at; }, path = (s: string): number => put(P, bytes(`${s.slice(0, D - P - 1)}\0`)); // longer than any that the kernel takes
		let w = r.w, e = 0;
		const fail = async (e: number): Promise<void> => { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, -e, true); await this.#sys(NR.write, w, put(D, b), 4); await this.#sys(NR.exit_group, 127); };
		const exec = async (file: string): Promise<number> => {
			const texts = [...r.argv, ...r.envp].map((s) => bytes(`${s}\0`)), table = 8 * (texts.length + 2), size = table + texts.reduce((n, t) => n + t.length, 0);
			if (size > D_MAX) return -7;
			if (D + size > this.#u8.length) { const u = new Uint8Array(D + size); u.set(this.#u8); this.#u8 = u; }
			const b = new Uint8Array(size), dv = new DataView(b.buffer);
			let to = table;
			texts.forEach((t, i) => { dv.setBigUint64(8 * (i + (i >= r.argv.length ? 1 : 0)), BigInt(D + to), true); b.set(t, to); to += t.length; });
			put(D, b);
			return this.#sys(NR.execve, path(file), D, D + 8 * (r.argv.length + 1));
		};
		if (r.flags & 128 && (e = await this.#sys(NR.setsid)) < 0) return fail(e);
		if (r.flags & 2 && (e = await this.#sys(NR.setpgid, 0, r.pgrp)) < 0) return fail(e);
		if (r.flags & 4) { put(D, new Uint8Array(32)); for (let i = 1; i <= 64; i++) if (r.def[(i - 1) >> 3]! & (1 << ((i - 1) & 7))) await this.#sys(NR.rt_sigaction, i, D, 0, 8); }
		if (r.flags & 8) await this.#sys(NR.rt_sigprocmask, 2, put(D, r.mask), 0, 8);
		for (const a of r.actions) {
			if (a.fd === w) { e = await this.#sys(NR.fcntl, w, 1030, 0); if (e < 0) return fail(e); await this.#sys(NR.close, w); w = e; }
			e = 0;
			if (a.cmd === 1) await this.#sys(NR.close, a.fd);
			else if (a.cmd === 2) {
				if (a.srcfd === a.fd) { e = await this.#sys(NR.fcntl, a.fd, 1); if (e >= 0) e = await this.#sys(NR.fcntl, a.fd, 2, e & ~1); } else e = await this.#sys(NR.dup3, a.srcfd, a.fd, 0);
			} else if (a.cmd === 3) {
				const fd = (e = await this.#sys(NR.openat, -100, path(a.path), a.oflag, a.mode));
				if (fd >= 0 && fd !== a.fd) { e = await this.#sys(NR.dup3, fd, a.fd, 0); await this.#sys(NR.close, fd); }
			} else if (a.cmd === 4) e = await this.#sys(NR.chdir, path(a.path));
			else if (a.cmd === 5) e = await this.#sys(NR.fchdir, a.fd);
			if (e < 0) return fail(e);
		}
		if (!r.path) return fail(-2);
		if (r.search === null || r.path.includes("/")) return fail(await exec(r.path));
		let seen = -2;
		for (const dir of r.search.split(":")) { e = await exec(`${dir || "."}/${r.path}`); if (e === -13) seen = e; else if (e !== -2 && e !== -20) return fail(e); }
		return fail(seen);
	}

	// ---- snapshots ------------------------------------------------------------------------------------------------------------

	state(): NativeTaskState { return { ...this.s, log: this.s.log.slice(), open: this.s.open.slice(), memory: this.s.start ? contentId(this.memory.subarray(0), this.#h.board.hash) : "" }; }
	/** Bring a new instance to where the state says that the old one stood. */
	async goOn(): Promise<void> {
		const { s } = this, log = s.log, where = (): string => `${this.#h.name(s.program)}[${s.pid}]`;
		if (!s.start) return;
		const write = (w: Write[]): void => { for (const x of w) if ("b" in x) this.memory.set(x.b, x.at); else this.memory.fill(0, x.at, x.at + x.zero); };
		const to = async (nr: number, at: number | undefined, i: number): Promise<void> => {
			await this.#next();
			const c = this.#call;
			if (!c || c.nr !== nr || (at !== undefined && this.#used !== at)) throw new NativeFault(`${where()} ran again for a copy of the machine, and at step ${i} it did something else: ${c ? `call ${c.nr}` : `it ended (${this.#ended})`} after ${this.#used} instructions, not call ${nr}${at === undefined ? "" : ` after ${at}`}. That is a bug in rekernel, or a computer that computes wrongly`);
		};
		// It stops at the first look at the count that finds less than nothing, so with one less than it had used, at the same.
		const until = (nr: number, at: number | undefined): number => (nr === TICK ? at! - 1 : ALL);
		const plan = [...log.map((t) => ({ nr: t.nr, at: t.at })), { nr: s.nr, at: s.since }];
		this.#granted = until(plan[0]!.nr, plan[0]!.at);
		this.#begin();
		for (let i = 0; i < plan.length; i++) {
			await to(plan[i]!.nr, plan[i]!.at, i);
			if (i === log.length) break;
			const t = log[i]!, a = this.#answer!;
			write(t.w);
			this.#grant(until(plan[i + 1]!.nr, plan[i + 1]!.at));
			this.#call = null; this.#answer = null;
			a.ok(t.r);
		}
		write(s.open);
		const got = contentId(this.memory.subarray(0), this.#h.board.hash);
		if (got !== s.memory) throw new NativeFault(`${where()} ran again for a copy of the machine, and its memory isn't what it was (${got}, not ${s.memory}). That is a bug in rekernel, or a computer that computes wrongly`);
	}
}
/** Where the child of a posix_spawn puts a path, and all else, for the kernel to read. */
const P = 4096, D = 16384, D_MAX = 2 << 20;
/** Bytes of the engine's stack that a program may use, by prepare()'s count, which is more than what V8 takes. */
export const DEPTH = 900_000;

/** The kernel's wasm_native_* imports, for one machine. */
export class NativeHost {
	readonly board: Board;
	readonly #programs = new Map<string, NativeProgram>(); #ids: string[] = [];
	readonly #tasks = new Map<number, Task>(); #pids = new Map<number, number>(); #next = 1;
	readonly roles = new Map<number, Role>();
	/** Bytes kept for snapshots. */
	kept = 0;

	constructor(programs: NativeProgram[], board: Board) {
		this.board = board;
		for (const p of programs) { const about = programOf(p.module); if (!about) throw new Error(`${p.name} isn't made for this: prepare() it first`); if (about.pages > (p.memory ?? MEMORY) * 16) throw new Error(`${p.name} needs ${Math.ceil(about.pages / 16)} MiB before it does anything, and its memory is ${p.memory ?? MEMORY}`); if (!this.#programs.has(about.id)) this.#ids.push(about.id); this.#programs.set(about.id, p); }
	}
	program(id: string): any { return this.#programs.get(id)!.module; }
	/** In pages. */
	cap(id: string): number { const p = this.#programs.get(id)!; return Math.min((p.memory ?? MEMORY) * 16, programOf(p.module)!.most ?? ALL); }
	name(id: string): string { return this.#programs.get(id)?.name ?? id; }
	pidOf(id: number): number { return this.#pids.get(id) ?? 0; }
	#bases = new Map<string, bigint>();
	/** Where the program's data ends. An export of a number, but only an instance says it. */
	base(id: string): bigint {
		let b = this.#bases.get(id);
		if (b === undefined) this.#bases.set(id, (b = BigInt((new WebAssembly.Instance(this.program(id), { kw: { syscall: () => 0n } }).exports.__heap_base as WebAssembly.Global).value)));
		return b;
	}
	/** `n` bytes of the current process's arm64 memory, through its page table (Sv48), all on one page or not. */
	readonly guest = (va: number, n: number): Uint8Array<ArrayBuffer> | undefined => {
		const dv = this.board.dv(), base = Number(dv.getBigUint64(this.board.cpu(), true)), out = new Uint8Array(n);
		for (let k = 0; k < n;) {
			const off = (va + k) % PAGE, m = Math.min(PAGE - off, n - k);
			let table = Number(dv.getBigUint64(this.board.cpu() + CPU.pgd, true)), at = -1;
			for (let level = 3; level >= 0; level--) {
				const e = dv.getBigUint64(base + table + 8 * (Math.floor((va + k) / 2 ** (12 + 9 * level)) % 512), true);
				if (!(e & 1n)) break;
				table = Number((e >> 10n) & 0xfffffffffffn) * PAGE;
				if (e & 14n) { if (!level) at = base + table; break; }
			}
			if (at < 0) return undefined;
			out.set(this.board.u8().subarray(at + off, at + off + m), k);
			k += m;
		}
		return out;
	};
	/** Too much to keep: then there are no snapshots while these programs run. */
	/** Whoever has taken in the most can't be copied any more. */
	room(): void { while (this.kept > LOG_MAX) { const t = [...this.#tasks.values()].reduce((a, b) => (b.kept > a.kept ? b : a)); t.lost = true; t.forget(); } }

	imports(): Record<string, unknown> {
		return {
			wasm_native_lookup: (id: number | bigint, len: number | bigint): number => {
				const hex = Array.from(this.board.u8().subarray(Number(id), Number(id) + Number(len)), (x) => x.toString(16).padStart(2, "0")).join(""), i = this.#ids.indexOf(hex);
				return i < 0 ? 0 : (i + 1) | DIRECT;
			},
			wasm_native_start: (handle: number, pid: number, _u: unknown, _p: unknown, _n: unknown, parent: number): number => {
				const id = this.#next++, program = this.#ids[(handle & (DIRECT - 1)) - 1]!;
				this.#pids.set(id, pid);
				this.#tasks.set(id, new Task(this, { id, pid, parent, program, role: parent ? this.roles.get(parent) ?? null : null, start: null, log: [], open: [], nr: TICK, since: 0, memory: "" }));
				return parent && !this.roles.has(parent) ? 0 : id; // a fork that posix_spawn didn't make has nothing to go on with
			},
			wasm_native_run: new (WebAssembly as any).Suspending((id: number, regs: number | bigint): Promise<number> => this.#tasks.get(id)!.run(Number(regs))),
			wasm_native_copy: (id: number, op: number, k: number | bigint, u: number | bigint, n: number): number => this.#tasks.get(id)?.copy(op, Number(k), Number(u), n) ?? n,
			wasm_native_release: (id: number): void => { this.#tasks.get(id)?.release(); this.#tasks.delete(id); },
		};
	}

	/** Why there can be no snapshot now, if there can't. */
	refuses(): string | undefined {
		for (const t of this.#tasks.values()) if (t.lost) return `${this.name(t.s.program)}[${t.s.pid}] is compiled ahead of time, and the answers of the kernel to it take more than is kept for snapshots: ${LOG_MAX >> 20} MiB for all such programs together, where each call counts 64 bytes and what it writes. End it first, or take the snapshot sooner`;
		return undefined;
	}
	state(): NativeState | undefined { return this.#ids.length ? { next: this.#next, tasks: [...this.#tasks.values()].map((t) => t.state()), roles: [...this.roles] } : undefined; }
	/** Go on from a snapshot: each program runs again up to where it stood. */
	async restore(s: NativeState): Promise<void> {
		this.#next = s.next;
		for (const t of s.tasks) {
			if (!this.#programs.has(t.program)) throw new Error(`the snapshot has a program running that this machine doesn't have: ${t.program}`);
			const task = new Task(this, { ...t, log: t.log.slice(), open: t.open.slice() });
			this.#tasks.set(t.id, task); this.#pids.set(t.id, t.pid);
			for (const x of [...t.log.flatMap((l) => l.w), ...t.open]) task.kept += ("b" in x ? x.b.length : 0) + 32;
			this.kept += task.kept += 64 * t.log.length;
			await task.goOn();
		}
		this.roles.clear();
		for (const [k, v] of s.roles) this.roles.set(k, v);
	}
	dispose(): void { for (const t of this.#tasks.values()) t.release(); this.#tasks.clear(); }
}

/** The arm64 program that stands in the guest for one compiled ahead of time. By itself it says that it is that, and ends with 126. */
export function stub(id: string, memory = MEMORY): Uint8Array<ArrayBuffer> {
	const say = enc.encode("rekernel: this program is compiled ahead of time, and this machine wasn't given it\n"), tail = enc.encode(`${memory} MiB\n`), note = 64 + 3 * 56, code = note + 36, text = code + 32;
	const b = new Uint8Array(text + say.length + tail.length), dv = new DataView(b.buffer), u16 = (o: number, v: number): void => dv.setUint16(o, v, true), u32 = (o: number, v: number): void => dv.setUint32(o, v, true), u64 = (o: number, v: number): void => dv.setBigUint64(o, BigInt(v), true);
	const VA = 0x400000;
	b.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]); u16(16, 2); u16(18, 183); u32(20, 1); u64(24, VA + code); u64(32, 64); u16(52, 64); u16(54, 56); u16(56, 3);
	const segment = (i: number, type: number, flags: number, off: number, size: number, align: number): void => { const o = 64 + 56 * i; u32(o, type); u32(o + 4, flags); u64(o + 8, off); u64(o + 16, type === 0x6474e551 ? 0 : VA + off); u64(o + 24, type === 0x6474e551 ? 0 : VA + off); u64(o + 32, size); u64(o + 40, size); u64(o + 48, align); };
	segment(0, 1, 5, 0, b.length, 65536); segment(1, 4, 4, note, 36, 4); segment(2, 0x6474e551, 6, 0, 0, 16);
	u32(note, 4); u32(note + 4, 20); u32(note + 8, 3); b.set(enc.encode("GNU\0"), note + 12); b.set(id.match(/../g)!.map((x) => parseInt(x, 16)), note + 16);
	// write(2, say, length); exit_group(126)
	const at = text - (code + 4);
	[0xd2800040, (0x10000001 | ((at & 3) << 29) | ((at >> 2) << 5)) >>> 0, 0xd2800002 | (say.length << 5), 0xd2800808, 0xd4000001, 0xd2800fc0, 0xd2800bc8, 0xd4000001].forEach((x, i) => u32(code + 4 * i, x));
	b.set(say, text); b.set(tail, text + say.length);
	return b;
}

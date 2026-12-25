// SPDX-License-Identifier: MIT
// Where a program's instructions go: the functions that it is in, at one instruction of every so many. It sits between the machine and an observer of it,
// and like that one it only reads: the guest doesn't change, so a run is the same with it and without.
//
// Which instructions are looked at is in wasm/sampler.wat. Who called whom comes from the list of open calls that the kernel's emulator keeps for each
// thread (kwtel, struct kw_tel_cs), so it needs no frame pointers. That list is about one stack. Go moves its threads from stack to stack, so for its
// programs the return addresses are read from the stack itself, with the table of frame sizes that every Go program has (symbols.ts).
import type { Observer, ObserverHost, Place } from "./observer.ts";
import type { Elf } from "./symbols.ts";

export interface ProfilerOptions {
	/** wasm/sampler.wasm, compiled. */ sampler: object;
	/** One sample in so many instructions of the machine's programs. */ every: number;
	/** Is this process one to look at? Asked each time that it gets the CPU. */ want: (tgid: number) => boolean;
	/** The file at a path, if it is known. */ file: (path: string) => Elf | undefined;
	/** `stack`: the instruction that is about to run, then the call that it is in, and so on. */ onSample: (program: string, stack: Place[]) => void;
}
/** Instead of callers that aren't known: deeper than what the emulator keeps, or than what we follow. */
export const LEFT_OUT = "[left out]";
/** Code that no file is behind, such as a JIT's. */
export const NO_FILE = "[no file]";
const PAGE = 4096, /** Of Cpu.priv.a64.tel_cs in kwemu's Cpu (src/a64/state.zig). */ CS = 9_425_344, /** Calls that the kernel keeps for a thread (KW_TEL_CS_CAP). */ CAP = 128, DEEP = 512;
/** Of struct task_struct, as our kernel is configured: the thread's list, the thread that made this one, and whether that one waits (vfork). */
const TASK = { list: 0x850, parent: 0x418, vfork: 0x4c8 };

/** The callers of a Go function, from its stack, with the table of frame sizes. `stack` has where it is, and gets the others. */
export function goStack(stack: Place[], go: Elf, at: (pc: number) => Place, sp: number, lr: number, read: (va: number) => number): Place[] {
	for (let p = stack[0]!, file = p.file; ;) {
		const size = p.file === file ? go.go(p.offset) : undefined;
		if (size === undefined) break;
		// A function that calls nothing may leave its return address in the register. One further out can't have.
		const back = size ? read(sp) : stack.length === 1 ? lr : 0;
		if (!back) break;
		sp += size;
		// The call is the instruction before the one that it returns to.
		p = at(back - 4);
		if (p.file === NO_FILE || go.func(p.offset)?.name === "runtime.goexit") break; // where Go lets every goroutine begin
		if (stack.length === DEEP) { stack.push({ file: LEFT_OUT, offset: 0 }); break; }
		stack.push(p);
	}
	return stack;
}

export class Profiler {
	#o: ProfilerOptions; #of: Observer;
	#dv!: DataView;
	#held: { program: string; stack: Place[] } | undefined;
	constructor(of: Observer, o: ProfilerOptions) { this.#of = of; this.#o = o; }

	async attach(h: ObserverHost): Promise<Record<string, unknown>> {
		const next = (await this.#of.attach(h)) as Record<"kw_obs_task" | "kw_obs_enter" | "kw_obs_insn" | "kw_obs_leave", (...a: any[]) => any>;
		this.#dv = new DataView(h.memory.buffer);
		// A sample counts once its instruction has run, and that shows when the next one comes or the stay in user code ends.
		const ex = (await WebAssembly.instantiate(this.#o.sampler as any, {
			next: { enter: next.kw_obs_enter, insn: next.kw_obs_insn, leave: next.kw_obs_leave },
			host: { sample: (pc: number, x: number, cpu: number) => { this.flush(); const { tgid } = this.#of.last; this.#held = { program: this.#of.program(tgid) ?? "?", stack: this.#stack(tgid, pc, x, cpu) }; }, undo: () => { this.#held = undefined; } },
		}) as any).exports;
		ex.every(this.#o.every);
		return { ...next, kw_obs_task: (tid: number, tgid: number, parent: number) => { next.kw_obs_task(tid, tgid, parent); ex.task(+this.#o.want(tgid)); }, kw_obs_enter: ex.enter, kw_obs_insn: ex.insn, kw_obs_leave: ex.leave };
	}
	/** Hand over what is held back, while the machine is stopped. */
	flush(): void { const s = this.#held; this.#held = undefined; if (s) this.#o.onSample(s.program, s.stack); }

	#u64(at: number): number { return this.#dv.getUint32(at, true) + this.#dv.getUint32(at + 4, true) * 4294967296; }
	#stack(tgid: number, pc: number, x: number, cpu: number): Place[] {
		const none = { file: NO_FILE, offset: 0 }, at = (pc: number): Place => this.#of.where(tgid, pc) ?? none, out = [at(pc)], go = this.#o.file(out[0]!.file);
		let sp = this.#u64(x + 8 * 31);
		if (go?.isGo) return goStack(out, go, at, sp, this.#u64(x + 8 * 30), (va) => this.#user(cpu, va));
		const cs = this.#u64(cpu + CS), list = this.#list(cs);
		// Another kernel than the one that this was written for, or no memory for the list.
		if (!list) return [...out, { file: LEFT_OUT, offset: 0 }];
		const entry = (i: number): number => list + 16 * i;
		// As the kernel does when it samples (kwtel.c): calls whose frame is gone, after a longjmp say, are still in the list.
		let n = this.#dv.getUint32(cs, true), outer = sp;
		if (n > CAP && this.#u64(entry(CAP - 1) + 8) < sp) n = CAP;
		if (n <= CAP) while (n && this.#u64(entry(n - 1) + 8) < sp) n--;
		if (n > CAP) { out.push({ file: LEFT_OUT, offset: 0 }); n = CAP; }
		let first = n ? list : 0;
		// Each call moves the stack pointer down, so of two with the same one the older is over: a longjmp, or an exception, went back to the function that had
		// made it. And a function that hasn't moved it, or has moved it back, has its return address in the register.
		for (let top = true; n--; top = false) {
			const back = this.#u64(entry(n)), from = this.#u64(entry(n) + 8);
			if (from < outer || (from === outer && !(top && back === this.#u64(x + 8 * 30)))) continue;
			outer = from;
			out.push(at(back - 4));
		}
		// After vfork() the child runs on its parent's stack, or on a new one, while the parent waits. Its list begins empty if it was told where its stack is, as
		// glibc's vfork() does, so the calls around it are in the parent's. It has a copy of them if not, as after a fork().
		for (let task = cs - TASK.list; this.#u64(task + TASK.vfork);) {
			task = this.#u64(task + TASK.parent);
			const list = this.#list(task + TASK.list);
			if (!list) { out.push({ file: LEFT_OUT, offset: 0 }); break; }
			const copied = first && this.#u64(first) === this.#u64(list) && this.#u64(first + 8) === this.#u64(list + 8);
			let n = this.#dv.getUint32(task + TASK.list, true), top = n <= CAP;
			first = n ? list : 0;
			if (copied) continue;
			if (n > CAP) { out.push({ file: LEFT_OUT, offset: 0 }); n = CAP; }
			let below = 0;
			for (; n--; top = false) {
				const p = at(this.#u64(list + 16 * n) - 4), from = this.#u64(list + 16 * n + 8);
				if (from <= below) continue;
				below = from;
				// The parent is still inside vfork(), and the child is back from it.
				if (!top || !this.#same(out.at(-1)!, p, from === outer)) out.push(p);
			}
			outer = below || outer;
		}
		return out;
	}
	/** The calls in a thread's list: 0 if there is none. */
	#list(cs: number): number { return cs % 8 === 0 && cs > 0 && cs < this.#dv.byteLength - 32 && this.#dv.getUint32(cs + 12, true) === CAP ? this.#u64(cs + 16) : 0; }
	/** Are two places in one function? `or`: if nobody knows where it begins. */
	#same(a: Place, b: Place, or: boolean): boolean {
		const [f, g] = [a, b].map((p) => this.#o.file(p.file)?.func(p.offset)?.offset);
		return a.file === b.file && (f === undefined || g === undefined ? or : f === g);
	}
	/** 8 bytes of the program's memory, 0 if they aren't there. (kw_emu.h: Sv48, as in calls.ts) */
	#user(cpu: number, va: number): number {
		if (va % 8 || !(va > 0 && va < 2 ** 48)) return 0;
		const base = this.#u64(cpu);
		let table = this.#u64(cpu + 8);
		for (let level = 3; level >= 0; level--) {
			const e = this.#dv.getBigUint64(base + table + 8 * (Math.floor(va / 2 ** (12 + 9 * level)) % 512), true);
			if (!(e & 1n)) return 0;
			table = Number((e >> 10n) & 0xfffffffffffn) * PAGE;
			if (e & 14n) return level ? 0 : this.#u64(base + table + (va % PAGE));
		}
		return 0;
	}
}

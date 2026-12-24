// SPDX-License-Identifier: MIT
// Where programs spend their instructions, as counts of stacks.
import type { Elf } from "../../trace/src/symbols.ts";

/** A function on a stack. `file`: the program or a library, and `offset`: the instruction in it, or the call. `name`: if the file says it. */
export interface Frame { file: string; offset: number; name?: string }
export interface Sample { machine: string; program: string; /** The outermost function first, and last the one that was running. */ stack: Frame[]; /** How often it was seen so. */ count: number }
/** It counts instructions of programs, and no real time: neither what the kernel does nor waiting is in it. */
export interface Profile { /** One sample in so many instructions. */ every: number; /** The most frequent first. */ samples: Sample[] }

/** @internal */
export class Tally {
	#every: number; #elf: (machine: string, file: string) => Elf | undefined;
	#of = new Map<string, Sample>();
	constructor(every: number, elf: (machine: string, file: string) => Elf | undefined) { this.#every = every; this.#elf = elf; }
	/** `stack`: the running one first. */
	add(machine: string, program: string, stack: { file: string; offset: number }[]): void {
		const k = `${machine}\0${program}\0${stack.map((f) => `${f.offset} ${f.file}`).join("\0")}`, s = this.#of.get(k);
		if (s) s.count++; else this.#of.set(k, { machine, program, stack: stack.toReversed(), count: 1 });
	}
	profile(): Profile {
		const named = (machine: string, { file, offset }: Frame): Frame => { const name = this.#elf(machine, file)?.func(offset)?.name; return name === undefined ? { file, offset } : { file, offset, name }; };
		return { every: this.#every, samples: [...this.#of].sort(([a, x], [b, y]) => y.count - x.count || (a < b ? -1 : 1)).map(([, s]) => ({ ...s, stack: s.stack.map((f) => named(s.machine, f)) })) };
	}
}

const base = (p: string): string => p.slice(p.lastIndexOf("/") + 1);
/** One line for each stack, "program;outer;inner 12": what flame graph tools read (flamegraph.pl, inferno, speedscope.app). A function without a name shows as its file, in brackets. With several machines, a line begins with the machine. */
export function folded(p: Profile): string {
	const several = new Set(p.samples.map((s) => s.machine)).size > 1, lines = new Map<string, number>();
	for (const s of p.samples) {
		const k = [...(several ? [s.machine] : []), base(s.program), ...s.stack.map((f) => f.name ?? (f.file.startsWith("[") ? f.file : `[${base(f.file)}]`))].map((x) => x.replace(/[;\n]/g, ":")).join(";");
		lines.set(k, (lines.get(k) ?? 0) + s.count);
	}
	return [...lines].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, n]) => `${k} ${n}\n`).join("");
}

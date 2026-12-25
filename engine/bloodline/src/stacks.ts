// SPDX-License-Identifier: MIT
// Stacks of a program, each kept once: a tree of the places that called one another. A stack is the number of its innermost place.
//
// A place is an address as the program's file has it, so what one process, one world or one replay says of a program can be set beside what another says.
import type { Loc, Program } from "./elf.ts";

/** Outermost, for a stack that is deeper than what the kernel's emulator keeps of it. */
export const LEFT_OUT = -1;
/** Code outside the program's file. */
export const ELSEWHERE = -2;

export class Stacks {
	readonly program: Program;
	/** By number. 0 is the empty stack. */
	readonly parent: number[] = [0]; readonly at: number[] = [0];
	#under: (Map<number, number> | undefined)[] = [undefined];
	#frames: (Loc[] | undefined)[] = [];
	constructor(program: Program) { this.program = program; }
	/** The place `at`, called from the stack `parent`. */
	push(parent: number, at: number): number {
		const m = (this.#under[parent] ??= new Map());
		let id = m.get(at);
		if (id === undefined) { id = this.at.length; m.set(at, id); this.parent.push(parent); this.at.push(at); this.#under.push(undefined); }
		return id;
	}
	/** The functions at one place, the innermost first: with those that the compiler put into others. */
	frames(id: number): Loc[] {
		return (this.#frames[id] ??= this.at[id] === LEFT_OUT ? [{ fn: "[left out]" }] : this.at[id] === ELSEWHERE ? [{ fn: "[elsewhere]" }] : ((l) => (l.length ? l : [{ fn: `0x${this.at[id]!.toString(16)}` }]))(this.program.atAddress(this.at[id]!)));
	}
	/** All of a stack, the innermost first. */
	*walk(id: number): Generator<Loc> { for (; id; id = this.parent[id]!) yield* this.frames(id); }
}

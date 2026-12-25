// SPDX-License-Identifier: MIT
// Bloodline: look into a Blood program while it runs in rekernel, without a change to it.
//
//   const blood = bloodline({ "/bin/server": { file, names, lines } });
//   const world = await boot({ machines, watch: { layer: blood.layer } });
//   await world.run({ for: "10s" });                             // it runs, and nobody looks
//   const line = blood.on(world).attach({ cpu: 1000, heap: true });
//   await world.run({ for: "1s" });
//   line.detach();
import type { Time } from "../../library/src/time.ts";
import type { World } from "../../library/src/api.ts";
import type { Observer } from "../../trace/src/observer.ts";
import { Program } from "./elf.ts";
import { type Layer, Line, type Look } from "./line.ts";
import { lens } from "./lens.ts";

export { Line, type Look, type Run, type Sample, type Slice, type Span } from "./line.ts";
export { type Fit, type Loc, Program, demangle } from "./elf.ts";
export { Stacks } from "./stacks.ts";
export { Heap } from "./heap.ts";

/** The files that say what a program is. */
export interface Files {
	/** The program itself: the bytes that the machine has. */ file: Uint8Array;
	/** The same with its symbol table, if it was stripped. */ names?: Uint8Array;
	/** The same source built with `--symbols`. */ lines?: Uint8Array;
}
export interface Bloodline {
	/** For `watch: { layer }` of boot(), branch(), rewind() and replay(). As long as nobody attaches, it costs next to nothing. */ layer: (of: { world: World; machine: string; observer: Observer }) => Layer;
	/** The same, for a world that is to be looked at from its start, or from when `from` comes. */ layerFor(look: Look, o?: { from?: Time; until?: Time }): Bloodline["layer"];
	/** What there is of a world that has the layer: each has its own. */ on(world: World): Line;
	/**
	 * Another world that does what this one did, with every moment of it to be seen: the same run again, up to where this one is now or `at`, and looked at from `from` until `until`. This one stays as it is, and needn't have a layer.
	 */
	again(world: World, look: Look, o?: { at?: Time; from?: Time; until?: Time }): Promise<{ world: World; line: Line }>;
}
const compiled = new WeakMap<Uint8Array, Program>();
/** `programs`: by their path in the machine. */
export function bloodline(programs: Record<string, Files | Program>): Bloodline {
	const of = new Map(Object.entries(programs).map(([path, p]) => {
		if (p instanceof Program) return [path, p] as const;
		let x = compiled.get(p.file);
		if (!x) compiled.set(p.file, (x = new Program(p.file, p)));
		return [path, x] as const;
	}));
	const lines = new WeakMap<World, Line>();
	const layer = (look?: Look, when?: { from?: Time; until?: Time }): Bloodline["layer"] => ({ world, machine, observer }) => {
		let l = lines.get(world);
		if (!l) lines.set(world, (l = new Line(world, of, lens(), look, when)));
		return l.lens(machine, observer);
	};
	const on = (world: World): Line => { const l = lines.get(world); if (!l) throw new Error("this world has no Bloodline layer: give boot() `watch: { layer: blood.layer }`, or ask for the same run again with again()"); return l; };
	return { layer: layer(), layerFor: layer, on, again: async (world, look, o = {}) => { const w = await world.rewind(o.at ?? world.t, { watch: { layer: layer(look, o) } }); return { world: w, line: on(w) }; } };
}
export { allocated, type Allocated, type Between, cpu, curve, functions, growth, held, peak, show, site, sites } from "./reports.ts";
export { cpuPprof, folded, heapPprof, perfetto, pprof } from "./formats.ts";
export { type About, page } from "./view.ts";

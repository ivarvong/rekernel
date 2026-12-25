// SPDX-License-Identifier: MIT
// One page with everything on one timeline: the processor, the functions, the system calls and the memory. A part of it is chosen with the pointer, and the flame graph and the table
// below are of that part. The page is one file, it loads nothing, and what programs named or printed is only ever put into it as text.
import { readFileSync } from "node:fs";
import type { Loc } from "./elf.ts";
import type { Line } from "./line.ts";

export interface About { title: string; /** One sample in so many instructions. */ every?: number; /** The command that makes this run again, up to the choice of the moment. */ command?: string }
/** What the page draws, as data. */
export function data(line: Line, about: About): object {
	return {
		...about,
		runs: line.runs.map((r) => {
			const frames: (string | number)[][] = [], index = new Map<string, number>(), f = (l: Loc): number => { const k = `${l.fn}\0${l.file ?? ""}\0${l.line ?? 0}`; let i = index.get(k); if (i === undefined) { i = frames.length; frames.push([l.fn, l.file ?? "", l.line ?? 0]); index.set(k, i); } return i; };
			const end = r.to === Infinity ? line.world.t : r.to, b = r.heap?.blocks, mine = line.events.filter((e) => e.machine === r.machine && e.t >= r.from && e.t <= end), at = (t: number): number => Math.round(t - r.from);
			return {
				name: r.path, machine: r.machine, pid: r.pid, from: r.from, to: end, ended: r.to !== Infinity, instructions: r.instructions, frames,
				parent: r.stacks.parent, places: r.stacks.parent.map((_, id) => (id ? r.stacks.frames(id).map(f) : [])),
				samples: { t: r.samples.map((s) => at(s.t)), s: r.samples.map((s) => s.stack) },
				slices: r.slices.map((s) => [at(s.t), at(s.end), s.tid]),
				spans: r.spans.map((s) => [at(s.t), at(s.end), s.tid, s.depth, s.fn, s.instructions]),
				calls: mine.flatMap((e) => (e.type === "call" && e.pid === r.pid ? [[at(e.began), at(e.t), e.tid, e.name, e.file ?? "", e.error ?? (e.ret === undefined ? "" : String(e.ret))]] : [])),
				output: mine.flatMap((e) => (e.type === "output" ? [[at(e.t), e.text.slice(0, 200)]] : [])),
				...(r.heap && b ? { blocks: { born: b.born.map(at), died: b.died.map((d, i) => (!b.address[i] ? at(b.born[i]!) /* held() leaves it out, too */ : d === Infinity ? -1 : at(d))), size: b.size, stack: b.stack }, told: r.heap.told, agrees: r.heap.agrees(), unplaced: r.heap.unplaced(), before: r.heap.before } : {}),
			};
		}),
	};
}
export function page(line: Line, about: About): string {
	const read = (f: string): string => readFileSync(new URL(f, import.meta.url), "utf8"), json = JSON.stringify(data(line, about)).replaceAll("<", "\\u003c").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
	return read("./page.html").replace("/*SCRIPT*/", () => read("./page.js")).replace("/*DATA*/", () => json);
}

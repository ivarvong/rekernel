// SPDX-License-Identifier: MIT
// From the events of a world to what the page shows. It only looks.
import { type CallEvent, type Event, explain, seeWrites, unflushed, type Writes, writes } from "rekernel";
import { type AtRisk, type Lane, LANES, type Line, type Row, type Shown, type Tell } from "./protocol.ts";

/** Our own program in the machine that holds a terminal (guest/pty.c), and how the shell commands begin that serve it. */
export const PTY = "/usr/lib/panel/pty", MINE = ": panel;", KEYS = "/tmp/.keys";
/** At most so many rows go to the page at a time: nobody reads more. */
const ROWS = 150;

const taken = (e: CallEvent): string => {
	const d = new TextDecoder();
	let left = e.ret ?? 0, s = "";
	for (const b of e.got) { if (left <= 0) break; s += d.decode(b.subarray(0, left), { stream: true }); left -= b.length; }
	return s;
};
/** A fault, or an error that isn't part of ordinary work. */
const bad = (e: Event): boolean => e.type === "power" || e.type === "interrupt" || (e.type === "disk" && !!e.error) || (e.type === "frame" && e.fate !== "ok") || (e.type === "call" && !!e.error && !/^(EAGAIN|ENOENT|EINTR|ENOTTY)$/.test(e.error));
type News = Extract<Tell, { say: "news" }>;

export class Telemetry {
	#marks = Object.fromEntries(LANES.map((l) => [l, []])) as unknown as Record<Lane, number[]>;
	#rows: Event[] = [];
	#skipped = 0;
	#lines: Line[] = [];
	#shown: Shown[] = [];
	#log: Writes = writes();
	/** By machine: files on the disk that were written to. */
	#files = new Map<string, Set<string>>();
	/** Processes that only serve the terminal. */
	#mine = new Set<string>();
	events = 0;

	/** Whether the event is of the programs, and not of what the page itself does in the machine. */
	#theirs(e: Event): boolean {
		if (e.type !== "call" && e.type !== "start" && e.type !== "exit") return true;
		if (e.program === PTY) return false;
		const pid = `${e.machine} ${e.pid}`;
		if (e.type === "start" && (e.argv?.some((a) => a.startsWith(MINE)) || (e.parent !== undefined && this.#mine.has(`${e.machine} ${e.parent}`)))) this.#mine.add(pid);
		const mine = this.#mine.has(pid);
		if (mine && e.type === "exit") this.#mine.delete(pid);
		return !mine;
	}
	/** Answers whether it is one that a reader would see. */
	see(e: Event): boolean {
		if (e.type === "call" && e.program === PTY && e.name === "read" && e.file === "/dev/ptmx" && !e.error) this.#shown.push({ t: e.t, machine: e.machine, text: taken(e) });
		if (e.type === "power") { this.#shown.push({ t: e.t, machine: e.machine }); for (const p of this.#mine) if (p.startsWith(`${e.machine} `)) this.#mine.delete(p); }
		if (!this.#theirs(e)) return false;
		seeWrites(this.#log, e);
		if (e.type === "call" && /^p?write/.test(e.name) && e.file?.startsWith("/data/")) { let f = this.#files.get(e.machine); if (!f) this.#files.set(e.machine, (f = new Set())); f.add(e.file); }
		// A file that got its name by a rename is at risk under that name.
		if (e.type === "call" && e.name.startsWith("renameat") && !e.error && e.files[1]?.startsWith("/data/")) this.#files.get(e.machine)?.add(e.files[1]);
		if (e.type === "power") this.#files.delete(e.machine);
		const m = this.#marks;
		switch (e.type) {
			case "call": m.call.push(e.t); break;
			case "disk": if (e.state === "done") { if (e.error) m.fault.push(e.t); else if (e.op === "write") m.write.push(e.t); else if (e.op === "flush") m.flush.push(e.t); } break;
			case "frame": (e.fate === "ok" ? m.frame : m.fault).push(e.t); break;
			case "interrupt": case "power": m.fault.push(e.t); break;
			case "output": this.#lines.push({ t: e.t, machine: e.machine, text: e.text }); break;
		}
		this.events++;
		this.#rows.push(e);
		if (this.#rows.length > 4 * ROWS) this.#trim();
		return true;
	}
	/** The newest, and what went wrong before them. */
	#trim(): void {
		const n = this.#rows.length, old = this.#rows.slice(0, n - ROWS).filter(bad).slice(-ROWS);
		this.#rows = [...old, ...this.#rows.slice(n - ROWS)];
		this.#skipped += n - this.#rows.length;
	}
	/** The library's list has every write since the start, with its text. Of those that are safe, the newest is enough here. */
	#prune(): void { for (const f of Object.values((this.#log as unknown as { files: Record<number, { writes: { text: string; flushed: boolean }[] }> }).files)) { if (f.writes.length > 64) f.writes = f.writes.filter((w, i, a) => !w.flushed || i === a.length - 1); for (const w of f.writes) w.text = ""; } }
	/** Files with writes that a power cut could lose now. */
	atRisk(machine?: string): AtRisk[] {
		this.#prune();
		return [...this.#files].filter(([m]) => machine === undefined || m === machine).flatMap(([m, files]) => [...files].map((file) => ({ machine: m, file, writes: unflushed(this.#log, m, file).length }))).filter((x) => x.writes);
	}
	/** What came since the last time. */
	news(t: number): News {
		this.#trim();
		const rows = this.#rows.map((e): Row => ({ t: e.t, kind: e.type, machine: e.machine, text: explain(e).slice(16).trimStart().replace(/^\S+ {2}/, ""), ...(bad(e) ? { bad: true } : {}) }));
		const n: News = { say: "news", t, marks: Object.fromEntries(LANES.filter((l) => this.#marks[l].length).map((l) => [l, this.#marks[l]])), rows, skipped: this.#skipped, lines: this.#lines, shown: this.#shown, atRisk: this.atRisk(), events: this.events };
		for (const l of LANES) this.#marks[l] = [];
		this.#rows = []; this.#skipped = 0; this.#lines = []; this.#shown = [];
		return n;
	}
}

// SPDX-License-Identifier: MIT
// The machine's side of the page, driven as the page drives it, in Node.     PROGRAMS: the folder that tools/programs.ts made
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { boot, replay } from "rekernel";
import { unpack } from "../src/pack.ts";
import type { Ask, Mark, Tell } from "../src/protocol.ts";
import { Session } from "../src/session.ts";
import { type Verdict, scenario } from "../src/scenarios.ts";

export const programs = process.env.PROGRAMS ?? "out/programs";
export const host = { boot, replay, pack: async (name: string) => unpack(new Uint8Array(gunzipSync(readFileSync(`${programs}/${name}.pack.gz`)))) };
type Of<S extends Tell["say"]> = Extract<Tell, { say: S }>;
/** A page without a page: it keeps what a page would show. */
export class Page {
	all: Tell[] = []; lines: Of<"news">["lines"] = []; rows: Of<"news">["rows"] = []; marks: Mark[] = []; screen = ""; t = 0; state = ""; options: Record<string, string> = {}; id = ""; events = 0; atRisk: Of<"news">["atRisk"] = []; folded = "";
	#waits: { f: () => boolean; ok: () => void }[] = [];
	readonly session = new Session(host, (m) => { this.all.push(m); this.#hear(m); this.#waits = this.#waits.filter((w) => !(w.f() && (w.ok(), true))); });
	#hear(m: Tell): void {
		if (m.say === "state") this.state = m.state;
		if (m.say === "begin") { this.lines = []; this.rows = []; this.marks = []; this.screen = ""; this.options = m.options; this.id = m.scenario; }
		if (m.say === "news") { this.t = m.t; this.lines.push(...m.lines); this.rows.push(...m.rows); this.events = m.events; this.atRisk = m.atRisk; for (const s of m.shown) this.screen = s.text === undefined ? "" : this.screen + s.text; }
		if (m.say === "mark") { this.marks.push(m.mark); if (m.mark.what === "power") this.screen = ""; }
		if (m.say === "back") { this.marks = [...m.marks]; this.lines = []; this.rows = []; this.screen = ""; }
		if (m.say === "profile") this.folded = m.folded;
	}
	ask(a: Ask): void { this.session.ask(a); }
	async until(f: () => boolean, what: string, ms = 25_000): Promise<void> {
		if (f()) return;
		await new Promise<void>((ok, no) => { const timer = setTimeout(() => no(new Error(`waited in vain for ${what}. State ${this.state}, last: ${JSON.stringify([this.screen.slice(-300), this.all.slice(-2)]).slice(0, 700)}`)), ms); this.#waits.push({ f, ok: () => { clearTimeout(timer); ok(); } }); });
	}
	/** Asks, and waits for the answer of a kind. */
	async get<S extends Tell["say"]>(a: Ask, say: S): Promise<Of<S>> { const n = this.all.length, got = (): Tell | undefined => this.all.slice(n).find((m) => m.say === say || m.say === "no" || (m.say === "state" && m.state === "failed")); this.ask(a); await this.until(() => !!got(), `${say} after ${a.do}`); const m = got()!; if (m.say !== say) throw new Error(JSON.stringify(m)); return m as Of<S>; }
	get verdict(): Verdict | undefined { return !this.id ? undefined : scenario(this.id).verdict(this.lines, this.marks, this.options); }
	figure(label: string): number { return Number(this.verdict?.figures.find((f) => f.label === label)?.value); }
}

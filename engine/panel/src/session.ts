// SPDX-License-Identifier: MIT
// The machine's side of the page: one world, run at a pace that people can follow, and changed as the page asks. It uses only what `rekernel` exports,
// and knows neither a Worker nor a page, so it can run wherever rekernel does: messages go in by ask(), and come out by the function it is made with.
import { type Event, ExecFailed, type File, HostFailure, type Recipe, SnapshotRefused, type World, type WorldSpec, folded, sometimes } from "rekernel";
import type { boot, replay } from "rekernel";
import { type Machines, OPEN, type Past, branchOf, cutLabel, label, nothing, past, powerLabel, typing } from "./history.ts";
import type { Ask, Conditions, Mark, State, Tell } from "./protocol.ts";
import { type Scenario, SYSTEMS, scenario, settled } from "./scenarios.ts";
import { Telemetry } from "./telemetry.ts";

export interface Host {
	boot: typeof boot; replay: typeof replay;
	/** The files of a pack of programs, by their paths in the machine. */
	pack(name: string): Promise<Record<string, File>>;
}
/** What was done to the run isn't here, since the recipe has it. */
interface Shared { panel: 2; scenario: string; options: Record<string, string>; recipe: Recipe }

/** One sample in so many instructions. */
const EVERY = 10_000;
/** How much of your time one slice of a run should take, in ms. */
const SLICE = 40;
/** The longest run that is made again: a day of the machine's time. */
const DAY = 86_400e9;
/** The events go to the telemetry as they come, so no world has to keep any. */
const WATCH = { data: 1024, profile: EVERY, keep: 0 } satisfies WorldSpec["watch"];
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const count = (f: string): number => Number(f.slice(f.lastIndexOf(" ") + 1));

export class Session {
	#host: Host; #tell: (m: Tell) => void;
	#asks: Ask[] = [];
	#busy = false;
	#wake: (() => void) | undefined;
	#world: World | undefined;
	#scenario!: Scenario; #options: Record<string, string> = {}; #spec!: WorldSpec; #seed = "1"; #machines: Machines = { names: [], disks: [] };
	#pace = 1; #state: State = "loading";
	#seen = new Telemetry();
	/** What was done to the run up to now. */ #past: Past = nothing();
	/** Of moments just before something was done: the hash of everything, and what was done. */ #digests: { t: number; what: Mark["what"]; digest: string }[] = [];
	/** The library's profile is of one world since it was made, and a change of conditions makes another one. So here is what came before each, or null if nobody looked, in a run that was shared. */ #profiles: ({ folded: Map<string, number>; since: number } | null)[] = [];
	/** Virtual time for one slice, so that it takes about SLICE ms. */ #slice = 5e6;
	#profiled = 0;
	/** The time up to which a run is being made again. */ #goal = 0;
	#told = 0;
	#over = false;

	constructor(host: Host, tell: (m: Tell) => void) { this.#host = host; this.#tell = tell; }

	ask(a: Ask): void {
		// Keys that come while the machine is busy go in together, and of several settings only the last counts.
		const last = this.#asks.at(-1);
		if (a.do === "type" && last?.do === "type" && last.machine === a.machine) last.keys += a.keys;
		else if (a.do === "conditions" && last?.do === "conditions") last.conditions = a.conditions;
		else this.#asks.push({ ...a });
		this.#wake?.();
		if (!this.#busy) void this.#loop();
	}
	/** Ends the world and the loop. */
	async close(): Promise<void> { this.#over = true; this.#wake?.(); while (this.#busy) await wait(5); await this.#world?.dispose(); this.#world = undefined; }

	async #loop(): Promise<void> {
		this.#busy = true;
		let before = performance.now();
		while (!this.#over) {
			const a = this.#asks.shift();
			if (a) { await this.#act(a); before = performance.now(); continue; }
			if (this.#state !== "running" || !this.#world) break;
			// What the reader's clock did since the last slice, at this pace. After a pause of the tab, not all of it.
			const now = performance.now(), due = this.#pace ? Math.min(now - before, 250) * 1e6 * this.#pace : Infinity;
			before = now;
			const t = this.#world.t, budget = Math.round(Math.min(due, this.#slice));
			try {
				if (budget >= 1) {
					const r = await this.#world.run({ for: budget });
					this.#slice = Math.min(Math.max((this.#slice * SLICE) / Math.max(performance.now() - now, 4), 1e5), 2e9);
					if (r.why === "ended") this.#set("ended");
				}
			} catch (e) { this.#fail(e); }
			this.#report(t !== this.#world?.t);
			const left = 33 - (performance.now() - now);
			if (left > 1 && !this.#asks.length) await new Promise<void>((r) => { this.#wake = r; setTimeout(r, left); });
			this.#wake = undefined;
		}
		this.#busy = false;
	}
	#set(state: State, why?: string): void { this.#state = state; this.#tell({ say: "state", state, ...(why ? { why } : {}) }); }
	#fail(e: unknown): void { console.error(e); this.#set("failed", plainly(e)); }
	#report(moved = true): void {
		if (!this.#world) return;
		if (moved) this.#tell(this.#seen.news(this.#world.t));
		if (performance.now() - this.#profiled > 700 || this.#state !== "running") this.#profile();
	}
	#total(): Map<string, number> {
		const all = new Map(this.#profiles.at(-1)?.folded), many = this.#machines.names.length > 1 ? 1 : 0;
		// Not our own program that holds the terminal.
		for (const l of folded(this.#world!.profile()).split("\n")) if (l && l.split(";", 2)[many]?.split(" ")[0] !== "pty") { const k = l.slice(0, l.lastIndexOf(" ")); all.set(k, (all.get(k) ?? 0) + count(l)); }
		return all;
	}
	/** When the profile begins. */
	get #since(): number { const p = this.#profiles.at(-1); return p === null ? this.#past.changed : p?.since ?? 0; }
	#profile(): void { this.#profiled = performance.now(); this.#tell({ say: "profile", t: this.#world!.t, folded: [...this.#total()].map(([k, n]) => `${k} ${n}`).join("\n"), every: EVERY, since: this.#since }); }

	/** Every event of this run, in whichever world it happens: a property is with a world, its branches and its replays. Its state begins anew with a boot, and goes along into branches. */
	#see(e: Event, run: { begun: boolean }): void {
		if (!run.begun) { run.begun = true; this.#seen = new Telemetry(); }
		this.#seen.see(e);
		if (this.#goal && performance.now() - this.#told > 250) { this.#told = performance.now(); this.#tell({ say: "progress", t: e.t, of: this.#goal }); }
	}
	async #adopt(w: World): Promise<void> { const old = this.#world; this.#world = w; await old?.dispose(); }
	async #act(a: Ask): Promise<void> {
		const was = this.#state;
		try {
			if (a.do === "open") return await this.#open(a);
			if (a.do === "openShared") return await this.#openShared(a.text);
			if (a.do === "pace") { this.#pace = a.pace; return; }
			const w = this.#world;
			if (!w || (was === "failed" && a.do !== "back") || (was === "ended" && !["back", "power", "again", "share"].includes(a.do))) return;
			switch (a.do) {
				case "play": if (was === "paused") this.#set("running"); return;
				case "pause": if (was === "running") { this.#set("paused"); this.#report(); } return;
				case "step": {
					if (was === "running") this.#set("paused");
					let seen = false;
					const n = this.#seen.events;
					await w.run({ for: "10s", stop: () => (seen ||= this.#seen.events > n) });
					this.#report();
					return;
				}
				case "shell": await this.#shell(a.machine); return this.#report();
				case "type": {
					await this.#shell(a.machine);
					for (let i = 0; i < a.keys.length; i += 200) await w.exec(a.machine, typing(a.keys.slice(i, i + 200)));
					if (was === "paused") this.#set("running");
					return this.#report();
				}
				case "power": {
					const shell = this.#past.shells.delete(a.machine);
					await this.#mark("power", powerLabel(a.machine, w.machines.length > 1), { machine: a.machine, atRisk: this.#seen.atRisk(a.machine).reduce((n, x) => n + x.writes, 0) });
					await w.powerCut(a.machine);
					// A machine that had shut down starts again as well.
					if (was === "ended") this.#set("running");
					if (shell) await this.#shell(a.machine);
					return this.#report();
				}
				case "cut": {
					if (a.cut === this.#past.cut || w.machines.length < 2) return;
					const [one, ...others] = w.machines;
					await this.#mark("cut", cutLabel(a.cut));
					if (a.cut) await w.partition(one!, others); else await w.heal();
					this.#past.cut = a.cut;
					return this.#conditions();
				}
				case "conditions": return await this.#change(a.conditions);
				case "back": return await this.#back(a.t);
				case "again": return await this.#again();
				case "share": {
					const s: Shared = { panel: 2, scenario: this.#scenario.id, options: this.#options, recipe: await w.recipe() }, text = await squeeze(JSON.stringify(s));
					return this.#tell({ say: "shared", text, bytes: text.length });
				}
			}
		} catch (e) {
			this.#goal = 0;
			// Those leave no run to go on with.
			if (a.do === "open" || a.do === "openShared" || a.do === "back" || mount(e)) this.#fail(e);
			else { console.error(e); this.#tell({ say: "no", why: plainly(e) }); if (this.#state === "busy") this.#set(was); this.#conditions(); }
		}
	}
	/** Something is about to be done. */
	async #mark(what: Mark["what"], text: string, more: Partial<Mark> = {}): Promise<void> {
		const t = this.#world!.t, digest = await this.#world!.digest(), mark: Mark = { t, what, label: text, digest, ...more };
		this.#digests.push({ t, what, digest }); this.#past.marks.push(mark);
		this.#tell({ say: "mark", mark });
	}
	#conditions(): void { if (this.#world) this.#tell({ say: "conditions", t: this.#world.t, conditions: this.#past.conditions, cut: this.#past.cut }); }

	// ---- starting ---------------------------------------------------------------------------------------------------------------------------

	async #make(id: string, options: Record<string, string> | undefined): Promise<void> {
		await this.#world?.dispose(); this.#world = undefined;
		this.#set("loading", "Loading the programs");
		this.#scenario = scenario(id); this.#options = settled(this.#scenario, options);
		const packs = Object.fromEntries(await Promise.all([...this.#scenario.packs, "panel"].map(async (p) => [p, await this.#host.pack(p)] as const)));
		const machines = this.#scenario.machines(packs, this.#options);
		for (const m of Object.values(machines)) m.files = { ...m.files, ...packs.panel };
		this.#machines = { names: Object.keys(machines), disks: Object.keys(machines).filter((n) => machines[n]!.disk) };
		this.#seen = new Telemetry(); this.#past = nothing(); this.#digests = []; this.#profiles = []; this.#slice = 5e6;
		this.#spec = { machines, watch: WATCH, properties: [sometimes("the page looks", { begun: false }, (e, run) => { this.#see(e, run); return false; })], ...(this.#scenario.network ? { network: this.#scenario.network } : {}) };
		this.#set("loading", "Starting Linux");
	}
	#begin(): void { this.#tell({ say: "begin", scenario: this.#scenario.id, options: this.#options, seed: this.#seed, machines: this.#machines.names, disk: this.#machines.disks, memory: Object.values(this.#spec.machines).reduce((n, x) => n + (x.memory ?? 96), 0), pace: this.#pace, system: SYSTEMS[0]!.label }); }
	async #open(a: Extract<Ask, { do: "open" }>): Promise<void> {
		await this.#make(a.scenario, a.options);
		this.#seed = a.seed ?? "1"; this.#pace = a.pace ?? this.#scenario.pace;
		await this.#adopt(await this.#host.boot({ ...this.#spec, seed: this.#seed }));
		this.#begin();
		if (this.#scenario.shell) await this.#shell(this.#world!.machines[0]!);
		this.#set(a.paused ? "paused" : "running");
		this.#report();
	}
	async #openShared(text: string): Promise<void> {
		let s: Shared, p: Past;
		try {
			s = JSON.parse(await unsqueeze(text)) as Shared;
			if (s.panel !== 2) throw new Error("another version");
			if (typeof s.recipe?.seed !== "string" || !Array.isArray(s.recipe.steps) || !(s.recipe.t >= 0 && s.recipe.t <= DAY)) throw new Error("no recipe");
			await this.#make(s.scenario, s.options);
			p = past(s.recipe, this.#machines);
		} catch (e) { throw new Error("This isn't a run that this page can open.", { cause: e }); }
		this.#seed = s.recipe.seed; this.#pace = this.#scenario.pace; this.#goal = s.recipe.t;
		const w = await this.#host.replay(s.recipe, this.#spec).catch((e: unknown) => { throw new Error("This run doesn't come out as it says. It may be from another version of this page.", { cause: e }); }); // it compares the state at the end
		this.#goal = 0; this.#past = p; this.#profiles = p.marks.filter((m) => m.what === "conditions").map(() => null);
		await this.#adopt(w);
		this.#begin();
		for (const mark of p.marks) this.#tell({ say: "mark", mark });
		this.#conditions();
		this.#tell(this.#seen.news(w.t));
		this.#tell({ say: "again", same: true, t: w.t, events: this.#seen.events, digest: s.recipe.digest, ms: 0 });
		this.#set("paused"); this.#report();
	}

	/** Opens a shell, unless one lives there. */
	async #shell(machine: string): Promise<void> { if (!this.#past.shells.has(machine)) { await this.#world!.exec(machine, OPEN); this.#past.shells.add(machine); } }

	/** A world can't change its conditions, but a branch can have others. So the run goes on in a branch, and the recipe has it as a step. */
	async #change(c: Conditions): Promise<void> {
		const w = this.#world!, from = w.t, digest = await w.digest();
		for (let i = 0; ; i++) {
			try {
				const s = await w.snapshot(), profile = { folded: this.#total(), since: this.#since };
				await this.#adopt(await s.branch(branchOf(c, this.#machines)));
				this.#profiles.push(profile);
				break;
			} catch (e) {
				// A program that waits for a slow disk can't be stopped now. A little later it can.
				if (!(e instanceof SnapshotRefused) || i === 20) throw e;
				await w.run({ for: "3ms" });
			}
		}
		const mark: Mark = { t: from, what: "conditions", label: label(c, this.#machines.names.length > 1), digest };
		this.#digests.push({ t: from, what: "conditions", digest }); this.#past.marks.push(mark); this.#past.conditions = c; this.#past.changed = this.#world!.t;
		this.#tell({ say: "mark", mark });
		this.#conditions(); this.#report();
	}

	async #back(t: number): Promise<void> {
		const w = this.#world!, t0 = performance.now();
		this.#set("busy", "Going back");
		this.#goal = Math.min(t, w.t); this.#seen = new Telemetry();
		const old = await w.rewind(this.#goal);
		this.#goal = 0;
		// It may stand a little before `t`, or beside something that was done. The recipe says what has happened.
		const recipe = await old.recipe(), is = recipe.digest, was = this.#digests.find((d) => d.t === t && old.t === t)?.digest;
		this.#past = past(recipe, this.#machines);
		for (const m of this.#past.marks) { const d = this.#digests.find((d) => d.t === m.t && d.what === m.what)?.digest; if (d) m.digest = d; }
		this.#profiles.length = this.#past.marks.filter((m) => m.what === "conditions").length;
		await this.#adopt(old);
		this.#tell({ say: "back", t: old.t, ...(was ? { was } : {}), is, ms: performance.now() - t0, marks: this.#past.marks });
		this.#conditions();
		this.#set("paused"); this.#report();
	}
	async #again(): Promise<void> {
		const w = this.#world!, was = this.#state, t0 = performance.now(), recipe = await w.recipe();
		this.#set("busy", "Running it again");
		try {
			const b = await this.#host.replay(recipe, { machines: this.#spec.machines, ...(this.#spec.network ? { network: this.#spec.network } : {}) }, { watch: { calls: false, keep: 0 } }), digest = await b.digest();
			await b.dispose();
			this.#tell({ say: "again", same: digest === recipe.digest, t: w.t, events: this.#seen.events, digest, ms: performance.now() - t0 });
		} catch (e) { this.#tell({ say: "again", same: false, t: w.t, events: this.#seen.events, digest: "", ms: performance.now() - t0, why: e instanceof Error ? e.message : String(e) }); }
		this.#set(was === "running" ? "paused" : was);
	}
}
const mount = (e: unknown): boolean => e instanceof Error && /doesn't mount/.test(e.message);
/** What a reader can do something with. */
function plainly(e: unknown): string {
	if (mount(e)) return "The disk failed while the machine was starting. Go back to before the cut, and turn the disk faults down.";
	if (e instanceof SnapshotRefused) return "The machine is waiting for its disk, so this can't change now. Try again in a moment.";
	if (e instanceof ExecFailed) return "The shell doesn't answer.";
	if (e instanceof HostFailure || (e instanceof RangeError && /memory/i.test(e.message))) return "This browser gave the machine no memory. Close other tabs, and load the page again.";
	return e instanceof Error ? e.message : String(e);
}
const MOST = 4e6; // bytes that a shared run may unpack to: a small text can hold gigabytes
const through = async (b: BlobPart, s: ReadableWritablePair, most = Infinity): Promise<Uint8Array> => {
	let n = 0;
	const limit = new TransformStream<Uint8Array, Uint8Array>({ transform(x, c) { if ((n += x.length) > most) c.error(new Error("too long")); else c.enqueue(x); } });
	return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(s as never).pipeThrough(limit as never)).arrayBuffer());
};
/** Text that fits into an address: deflated, in base64 with - and _. */
export async function squeeze(s: string): Promise<string> { let b = ""; for (const c of await through(s, new CompressionStream("deflate-raw") as never)) b += String.fromCharCode(c); return btoa(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
export async function unsqueeze(s: string): Promise<string> { if (s.length > MOST) throw new Error("too long"); return new TextDecoder().decode(await through(Uint8Array.from(atob(s.trim().replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)), new DecompressionStream("deflate-raw") as never, MOST)); }

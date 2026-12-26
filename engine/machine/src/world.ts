// SPDX-License-Identifier: MIT
// Several machines on one simulated switch, as one pure function of (specs, seed, inputs).
//
// Each machine has its own virtual clock. They run one at a time in windows no longer than the shortest link latency: a frame
// sent in a window can't arrive before the window ends, so nothing a machine does in it depends on what the others do in it,
// and the order they are run in can't matter (test/replay.ts runs them in both orders). Frames are handed over between windows.
//
// Every directed link has a random stream of its own, keyed by (seed, from, to), and draws a fixed number of values per frame:
// the fate of a frame depends on its link and its number on it, never on traffic elsewhere.
//
// A machine can be anywhere (member.ts): in this isolate, or in a Durable Object or thread of its own. The machines of a window can
// then run at the same time, and the result is the same.
import { type Digest, type Exit, type Machine as Patched, type PowerMode, SNAPSHOT, SnapshotRefused } from "./machine.ts";
import { type Crash, type Inbound, LocalMember, type Machine, type Member, type MemberSnapshot, type NodeSpec, type Report, type Start } from "./member.ts";
import { Hash64, Prng, type PrngState, canon, copyOf, forkSeed, hashBytes } from "./util.ts";

export interface LinkFaults {
	/** One-way latency: base + below(jitter), ns. Jitter above the spacing of frames reorders them. */
	latencyNs?: number; jitterNs?: number;
	/** Per million frames. A frame is up to 64 KiB: the guest leaves cutting and checksums to its network card. */
	lossPpm?: number; dupPpm?: number;
	/** One flipped bit that no checksum catches, so programs see it. Real networks drop nearly all of these: use lossPpm for that. */
	corruptPpm?: number;
	/** Per million frames: held back by up to delayNs more. */
	delayPpm?: number; delayNs?: number;
}
export interface WorldOptions {
	seed: string | number;
	nodes: NodeSpec[];
	/** For every link without an entry of its own in `links`. */
	link?: LinkFaults;
	/** By "from>to". */
	links?: Record<string, LinkFaults>;
	trace?: boolean;
	onConsole?: (node: string, text: string, t: number) => void;
	onFrame?: (f: Frame) => void;
	/** Where machine `i` runs. Default: here. */
	place?: (i: number, n: NodeSpec, s: Start) => Promise<Member>;
	/** For a world of one machine: one window up to `until`, which ends where it is stopped, and stopping it changes nothing. Its run is another one than without. */
	alone?: boolean;
	/** Run the machines of a window at the same time (worth it only if they are in other isolates). */
	parallel?: boolean;
}
export interface Frame { n: number; from: string; to: string; t: number; arrives: number; fate: "ok" | "lost" | "cut"; copies: number; corrupt: boolean; bytes: Uint8Array }
/** A world at a point where it is all data. */
export interface WorldSnapshot extends Wire {
	version: typeof SNAPSHOT;
	/** By name, in the order of `names`. */
	nodes: Record<string, MemberSnapshot>;
	/** Where each machine stands: a little past `t` or before it. */
	at: Record<string, number>;
	digest: string;
}
/** Everything about a world that isn't inside a machine. */
export interface Wire {
	t: number; frames: number; seed: string; names: string[];
	/** The options of the links. Part of the world: a restore goes on with them unless it is given others. */
	link: LinkFaults; links: Record<string, LinkFaults>;
	/** The random streams of the links used so far. */
	streams: Record<string, PrngState>;
	cuts: string[]; inflight: Flying[]; trace: string;
}
const wireDigest = (w: Wire): string => {
	const h = new Hash64(6).num(w.t).num(w.frames).str(w.seed).str(w.trace).str(canon([w.names, w.link, w.links, w.streams, w.cuts]));
	for (const f of w.inflight) h.str(f.to).num(f.at).bytes(f.bytes);
	return h.hex();
};
export const worldSnapshotDigest = (s: WorldSnapshot): string => {
	const h = new Hash64(5).num(s.version).str(wireDigest(s)).str(canon(s.at));
	for (const n of s.names) h.str(n).str(s.nodes[n]!.digest);
	return h.hex();
};
/** `wire`: of everything between the machines. A world restored without a new seed has the wire of the original that stands at the snapshot. */
export interface WorldDigest { hash: string; wire: string; t: number; frames: number; nodes: Record<string, Digest> }

export interface Flying { to: string; bytes: Uint8Array; at: number }
/** What the world knows of a machine between windows. */
export interface NodeState { console: string; vtime: number; next: number; exit: Exit | null }

/** `M`: which kind of machines it has. This folder's own scripts and tests only make the patched one. The library makes both, and says so. */
export class World<M extends Machine = Patched> {
	readonly opts: WorldOptions;
	readonly members = new Map<string, Member>();
	readonly state = new Map<string, NodeState>();
	/** Every machine has reached this vtime, and some are past it: by the kernel's work at that moment, by a clock jump (`faults.preempt`) of milliseconds, or because they took longer to park for a snapshot. now() says how far one is. */
	t = 0;
	frames = 0;
	windows = 0;
	/** Every power cut so far. */
	readonly crashes: (Crash & { name: string })[] = [];
	#names: string[];
	#links = new Map<string, Prng>();
	#cuts = new Set<string>();
	/** Frames that go to a machine at the start of its next window. */
	#in = new Map<string, Inbound[]>();
	#out: { from: number; t: number; bytes: Uint8Array }[] = [];
	#trace = new Hash64(0x3014d);
	#link: LinkFaults;
	#linkOf: Record<string, LinkFaults>;
	#lookahead: number;
	/** What run(), snapshot() or a crash died of. The reports of the machines that had run are lost with it, so the world is no function of its inputs any more: it stays failed. */
	#failed: { e: unknown } | null = null;
	#busy = false;
	/** Test only: run the machines of a window last to first. */
	reverse = false;

	private constructor(o: WorldOptions) {
		this.opts = o;
		this.#names = o.nodes.map((n) => n.name);
		if (new Set(this.#names).size !== this.#names.length) throw new Error("node names must differ");
		if (this.#names.length > 250) throw new RangeError("at most 250 machines");
		this.#link = o.link ?? {};
		this.#linkOf = o.links ?? {};
		for (const k of Object.keys(this.#linkOf)) { const [a, b, c] = k.split(">"); this.#known(a!, b ?? ""); if (c !== undefined || a === b) throw new Error(`links are "from>to": ${k}`); }
		for (const l of [this.#link, ...Object.values(this.#linkOf)]) for (const [k, v] of Object.entries(l)) if (v !== undefined && !(Number.isSafeInteger(v) && v >= 0)) throw new RangeError(`a link's ${k} is a whole number, not ${v}`);
		this.#lookahead = Math.min(...[this.#link, ...Object.values(this.#linkOf)].map((l) => l.latencyNs ?? 200_000));
		if (o.alone && this.#names.length !== 1) throw new Error("alone: a world of one machine");
		if (!(this.#lookahead >= 1000)) throw new RangeError("a link's latency is at least 1000 ns");
	}
	#known(...names: string[]): void { for (const n of names) if (!this.#names.includes(n)) throw new Error(`no node ${n}`); }
	async #start(i: number, s: Start, t: number): Promise<void> {
		const n = this.opts.nodes[i]!;
		this.members.set(n.name, await (this.opts.place ?? ((j, x, y) => LocalMember.start(j, x, y, this.opts.trace)))(i, n, s));
		this.state.set(n.name, { console: "", vtime: t, next: t, exit: null });
	}
	static async boot<M extends Machine = Patched>(o: WorldOptions): Promise<World<M>> {
		const w = new World<M>(o);
		for (const i of o.nodes.keys()) await w.#start(i, { seed: o.seed }, 0);
		return w;
	}
	/**
	 * Go on from a snapshot, with the snapshot's links and cuts. `link` and `links` replace its settings. With `seed`, every machine and
	 * link draws from new streams from here on, keyed by the snapshot's seed and time and by this one.
	 */
	static async restore<M extends Machine = Patched>(s: WorldSnapshot, o: Omit<WorldOptions, "seed"> & { seed?: string | number }): Promise<World<M>> {
		if (s.version !== SNAPSHOT) throw new Error(`snapshot: version ${s.version}, this host takes ${SNAPSHOT}`);
		const names = o.nodes.map((n) => n.name);
		if (names.join("\0") !== s.names.join("\0")) throw new Error(`the snapshot is of ${s.names}, in this order; not of ${names}`);
		const w = new World<M>({ ...o, link: o.link ?? s.link, links: o.links ?? s.links, seed: o.seed === undefined ? s.seed : forkSeed(s.seed, o.seed, s.t) });
		for (const [i, n] of o.nodes.entries()) await w.#start(i, { from: s.nodes[n.name]!, seed: o.seed }, s.at[n.name]!);
		w.t = s.t;
		w.frames = s.frames;
		w.#cuts = new Set(s.cuts);
		w.#trace = new Hash64(0x3014d).str(s.trace);
		for (const f of s.inflight) w.#deliver(f);
		if (o.seed === undefined) for (const [k, v] of Object.entries(s.streams)) w.#links.set(k, Prng.from(v));
		return w;
	}
	/** Everything that moves the machines, or asks them, goes through here: one at a time, and nothing after a failure. */
	async #do<T>(f: () => Promise<T>): Promise<T> {
		if (this.#failed) throw this.#failed.e;
		if (this.#busy) throw new Error("the world is running");
		this.#busy = true;
		try { return await f(); } catch (e) { this.#failed = { e }; throw e; } finally { this.#busy = false; }
	}
	/** Where machine `name` stands: the earliest vtime at which something can still happen to it. */
	now(name: string): number {
		this.#known(name);
		return Math.max(this.t, this.state.get(name)!.vtime);
	}
	/** The last moment before `t` at which the world could have stopped. */
	before = 0;
	/** The machines in this isolate. */
	get nodes(): Map<string, M> {
		return new Map([...this.members].flatMap(([k, m]) => (m instanceof LocalMember ? [[k, m.machine as M] as const] : [])));
	}

	/** Cut every link between two groups (both ways), or only frames from `a` to `b`: those handed over from now on, not those in flight. */
	partition(a: string[], b: string[], oneWay = false): void {
		this.#known(...a, ...b);
		for (const x of a) for (const y of b) { this.#cuts.add(`${x}>${y}`); if (!oneWay) this.#cuts.add(`${y}>${x}`); }
		this.#trace.str(`cut ${[...this.#cuts].sort().join()}`);
	}
	/** New luck for every machine and link from here on. See Machine.reseed(). */
	reseed(seed: string | number): void {
		this.opts.seed = forkSeed(String(this.opts.seed), seed, this.t);
		this.#links.clear();
		for (const m of this.nodes.values()) m.reseed(seed);
		this.#trace.str(`seed ${this.opts.seed}`);
	}
	heal(): void { this.#cuts.clear(); this.#trace.str("heal"); }

	/**
	 * Run every machine up to vtime `until`, or until `stop` says so. Both are looked at between windows, and where windows end
	 * follows from the machines alone: the world may stand up to one link latency past `until`, and stopping it changes nothing.
	 *
	 * If it throws, the host failed (HostFailure) or a callback of the caller's did, and the world stays failed: every later call throws the same.
	 */
	run(o: { until: number; stop?: (w: World<M>) => boolean }): Promise<"time" | "stop" | "exit"> { return this.#do(() => this.#run(o)); }
	async #run(o: { until: number; stop?: (w: World<M>) => boolean }): Promise<"time" | "stop" | "exit"> {
		while (this.t < o.until) {
			// Nothing can be sent before the first machine that has something to do: with all of them idle the window grows by that.
			let next = Infinity;
			// A machine in this isolate may have been given input since its report.
			for (const [k, m] of this.members) if (m instanceof LocalMember) this.state.get(k)!.next = m.machine.nextActivity;
			for (const [k, s] of this.state) if (!s.exit) next = Math.min(next, s.next, ...(this.#in.get(k) ?? []).map((f) => f.at));
			if (next === Infinity && [...this.state.values()].every((s) => s.exit)) return "exit";
			if (next >= o.until && !this.opts.alone) { this.t = o.until; break; } // all idle until later
			const from = Math.max(this.t, next);
			// `from`, and not `next`: a frame that was sent while the machines parked can be due before all of them stand.
			await this.#window(this.opts.alone ? o.until : from + this.#lookahead);
			this.before = this.opts.alone ? this.nodes.get(this.#names[0]!)!.before : from;
			if (o.stop?.(this)) return "stop";
			if ([...this.state.values()].every((s) => s.exit)) return "exit";
		}
		return "time";
	}
	async #window(end: number): Promise<void> {
		this.windows++;
		const names = this.#names.filter((k) => !this.state.get(k)!.exit), reports = new Map<string, Report>();
		if (this.reverse) names.reverse();
		const one = async (k: string): Promise<void> => void reports.set(k, await this.members.get(k)!.window(end, this.#takeIn(k), this.opts.alone));
		if (this.opts.parallel) await Promise.all(names.map(one));
		else for (const k of names) await one(k);
		for (const k of this.#names) if (reports.has(k)) this.#note(k, reports.get(k)!);
		this.t = Math.max(this.t, this.opts.alone ? this.state.get(this.#names[0]!)!.vtime : end);
		this.#exchange();
	}
	#takeIn(k: string): Inbound[] { const f = this.#in.get(k) ?? []; this.#in.delete(k); return f; }
	#deliver(f: Flying): void {
		const l = this.#in.get(f.to);
		if (l) l.push({ bytes: f.bytes, at: f.at }); else this.#in.set(f.to, [{ bytes: f.bytes, at: f.at }]);
	}
	#note(k: string, r: Report): void {
		const s = this.state.get(k)!, from = this.#names.indexOf(k);
		s.console += r.text; s.vtime = r.vtime; s.next = r.next; s.exit = r.exit;
		for (const f of r.out) this.#out.push({ from, t: f.t, bytes: f.bytes });
		for (const c of r.crashes) { this.crashes.push({ name: k, ...c }); this.#trace.str(`crash ${k} ${c.mode}`).num(c.at).num(c.unflushed); }
		if (r.text) this.opts.onConsole?.(k, r.text, r.vtime);
	}
	/** Hand over the window's frames in an order that depends on nothing but the frames. */
	#exchange(): void {
		// Stable: a machine's own frames stay in the order it sent them.
		const out = this.#out.sort((a, b) => a.t - b.t || a.from - b.from);
		this.#out = [];
		for (const f of out) {
			const to = f.bytes[0]! & 1 ? -1 : f.bytes[0] === 2 && f.bytes[4] === 0 ? f.bytes[5]! - 1 : -2;
			for (let i = 0; i < this.#names.length; i++) if (i !== f.from && (to === -1 || to === i)) this.#carry(f.from, i, f.t, f.bytes);
		}
	}
	#carry(from: number, to: number, t: number, bytes: Uint8Array): void {
		const a = this.#names[from]!, b = this.#names[to]!, k = `${a}>${b}`;
		const l = this.#linkOf[k] ?? this.#link;
		let r = this.#links.get(k);
		if (!r) this.#links.set(k, (r = new Prng(this.opts.seed, `link/${k}`)));
		// Always the same number of draws.
		const jitter = r.below((l.jitterNs ?? 0) + 1), lost = r.chance(l.lossPpm ?? 0), dup = r.chance(l.dupPpm ?? 0), dupBy = r.below(1_000_000);
		const corrupt = r.chance(l.corruptPpm ?? 0), bit = r.u32(), slow = r.chance(l.delayPpm ?? 0), slowBy = r.below(l.delayNs ?? 100_000_000);
		const arrives = t + (l.latencyNs ?? 200_000) + jitter + (slow ? slowBy : 0);
		const fate = this.#cuts.has(k) ? "cut" : lost ? "lost" : "ok";
		const n = this.frames++;
		this.#trace.num(n).u32(from).u32(to).num(t).num(arrives).num(hashBytes(bytes)).str(fate).u32(+dup).u32(+corrupt);
		if (corrupt && fate === "ok") {
			bytes = bytes.slice();
			const at = 14 + (bit >>> 3) % Math.max(1, bytes.length - 14);
			if (at < bytes.length) bytes[at]! ^= 1 << (bit & 7);
		}
		this.opts.onFrame?.({ n, from: a, to: b, t, arrives, fate, copies: fate === "ok" ? 1 + +dup : 0, corrupt, bytes: copyOf(bytes) }); // the caller may write to it
		if (fate !== "ok" || this.state.get(b)!.exit) return;
		this.#deliver({ to: b, bytes, at: arrives });
		if (dup) this.#deliver({ to: b, bytes, at: arrives + dupBy });
	}

	/**
	 * The power of a machine goes now, and it boots again at once on what its disks kept (Disk.powerLoss). It loses the frames it hadn't read. Those
	 * still on their way arrive when they would have, at the machine that is there then: it may get answers meant for the one before.
	 * "Now" is between two windows, where a machine is often idle and its disk clean: to hit it in the middle of its work, use crashAt().
	 */
	async crash(name: string, mode: PowerMode = "torn"): Promise<void> {
		const at = this.now(name);
		await this.#do(async () => {
			this.#in.set(name, this.#takeIn(name).filter((f) => f.at >= at));
			this.#note(name, await this.members.get(name)!.crash(at, mode));
			this.#exchange(); // what it had sent until then
		});
	}
	/** The same at vtime `at`, not before now(name): run() cuts the power at that instruction, wherever windows end. If the machine has ended by then, it stays so. */
	async crashAt(name: string, at: number, mode: PowerMode = "torn"): Promise<void> {
		const now = this.now(name), s = this.state.get(name)!;
		if (s.exit) throw new Error(`${name} has ended: ${s.exit.message}`);
		if (!Number.isSafeInteger(at) || at < now) throw new RangeError(`crashAt(${at}): ${name} is past that, at ${now}`);
		await this.#do(async () => {
			await this.members.get(name)!.powerCut(at, mode);
			s.next = Math.min(s.next, at);
		});
	}

	/**
	 * Every machine parks and is captured in turn; frames sent meanwhile are kept as in flight. The world stands there afterwards.
	 * As with one machine: compare restored worlds with restored worlds. Parking takes a guest up to some ms, and each its own time, so a machine that
	 * parked longer takes in the frames that came to it meanwhile when it goes on.
	 *
	 * It throws SnapshotRefused, and the world goes on, when a machine has ended or a guest won't park.
	 */
	async snapshot(): Promise<WorldSnapshot> {
		for (const [k, s] of this.state) if (s.exit) throw new SnapshotRefused(`${k} has ended: ${s.exit.message}`);
		const r = await this.#do(() => this.#snapshot());
		if (typeof r === "string") throw new SnapshotRefused(r);
		return r;
	}
	async #snapshot(): Promise<WorldSnapshot | string> {
		const nodes: Record<string, MemberSnapshot> = {}, refused: string[] = [];
		for (const k of this.#names) {
			const r = await this.members.get(k)!.snapshot(this.#takeIn(k));
			if (r.snapshot) nodes[k] = r.snapshot; else refused.push(`${k}: ${r.refused}`);
			this.#note(k, r);
		}
		// Where the last of them stands: the others are ahead, and what they do next comes after what it does until then.
		const on = [...this.state.values()].filter((s) => !s.exit).map((s) => s.vtime);
		if (on.length) this.t = Math.max(this.t, Math.min(...on));
		this.#exchange();
		this.#trace.str("snapshot");
		if (refused.length) return refused.join("; ");
		const s: WorldSnapshot = { ...this.#wire(), version: SNAPSHOT, nodes, at: Object.fromEntries(this.#names.map((k) => [k, this.state.get(k)!.vtime])), digest: "" };
		s.digest = worldSnapshotDigest(s);
		// As restore() begins: what comes after is a hash of the snapshot's and of what follows, in the original too.
		this.#trace = new Hash64(0x3014d).str(s.trace);
		return s;
	}
	#wire(): Wire {
		return {
			t: this.t, frames: this.frames, seed: String(this.opts.seed), names: this.#names, link: this.#link, links: this.#linkOf, streams: Object.fromEntries([...this.#links].sort(byKey).map(([k, v]) => [k, v.state()])),
			cuts: [...this.#cuts].sort(), inflight: [...this.#in].sort(byKey).flatMap(([to, l]) => l.map((f) => ({ to, bytes: f.bytes, at: f.at }))), trace: this.#trace.hex(),
		};
	}

	digest(): Promise<WorldDigest> { return this.#do(() => this.#digest()); }
	async #digest(): Promise<WorldDigest> {
		const nodes: Record<string, Digest> = {};
		for (const k of this.#names) nodes[k] = await this.members.get(k)!.digest();
		const wire = wireDigest(this.#wire()), h = new Hash64(7).str(wire);
		for (const n of this.#names) h.str(JSON.stringify(nodes[n]));
		return { hash: h.hex(), wire, t: this.t, frames: this.frames, nodes };
	}
	async dispose(): Promise<void> { for (const m of this.members.values()) await m.dispose(); }
}
const byKey = ([a]: [string, unknown], [b]: [string, unknown]): number => (a < b ? -1 : a > b ? 1 : 0);

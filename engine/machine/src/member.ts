// SPDX-License-Identifier: MIT
// One machine of a world, behind an interface that can cross a process or network boundary: everything in and out is data.
import { type Digest, type Exit, type Faults, type Image, Machine as Patched, type MachineOptions, type PowerMode, type Snapshot, SnapshotRefused } from "./machine.ts";
import { WholeMachine, type WholeSnapshot } from "./whole.ts";

/** Either kind of machine: they do the same for a world. */
export type Machine = Patched | WholeMachine;
const boot = (o: MachineOptions): Promise<Machine> => (o.image.whole ? WholeMachine.boot(o) : Patched.boot(o));
const restore = (s: Snapshot, o: Omit<MachineOptions, "seed"> & { seed?: string | number }): Promise<Machine> => (o.image.whole ? WholeMachine.restore(s as WholeSnapshot, o) : Patched.restore(s, o));

export interface Inbound { bytes: Uint8Array; at: number }
export interface Outbound { bytes: Uint8Array; t: number }
export interface Report {
	/** Frames sent since the last report, in order. */
	out: Outbound[];
	/** Console output since the last report. */
	text: string;
	vtime: number;
	/** It does nothing before this vtime unless a frame arrives. */
	next: number;
	exit: Exit | null;
	/** Power cuts since the last report. */
	crashes: Crash[];
}
/** What a power cut found. `unflushed`: writes the disks had taken and not flushed, so all that `mode` could decide on. `underWay`: writes that hadn't completed, which are lost. */
export interface Crash { at: number; mode: PowerMode; unflushed: number; bytes: number; underWay: number }
/** What identifies a member's snapshot to the world. Where the rest is kept is the member's business. */
export interface MemberSnapshot { digest: string }

export interface Member {
	/** Take `frames`, then run up to vtime `until`, and no further than the kernel's own work at that instruction takes. `alone`: there is no other machine, so it may go a little further, which leaves no trace in the guest. */
	window(until: number, frames: Inbound[], alone?: boolean): Promise<Report>;
	/** Take `frames`, park, capture. The machine stands there afterwards. If the guest can't be captured now, there is no snapshot, and `refused` says why. */
	snapshot(frames: Inbound[]): Promise<Report & { snapshot?: MemberSnapshot; refused?: string }>;
	/** The power will go at vtime `at`, not in the past: at that instruction, inside a window. The machine boots again there, on what its disks kept. */
	powerCut(at: number, mode: PowerMode): Promise<void>;
	/** The power goes now, at vtime `at`. Works on a machine that has ended, too, but not on one whose host failed. */
	crash(at: number, mode: PowerMode): Promise<Report>;
	digest(): Promise<Digest>;
	dispose(): Promise<void>;
}

/** How to make machine `i` of a world. */
export interface NodeSpec { name: string; image: Image; faults?: Faults; telemetry?: MachineOptions["telemetry"]; jit?: boolean; plant?: MachineOptions["plant"]; observer?: MachineOptions["observer"]; onDevice?: MachineOptions["onDevice"]; onConsole?: MachineOptions["onConsole"]; memory?: any }
export type Start = { seed: string | number } | { from: MemberSnapshot; seed?: string | number };

const macOf = (i: number): Uint8Array => Uint8Array.of(2, 0, 0, 0, 0, i + 1);

/** A machine in this isolate. */
export class LocalMember implements Member {
	machine!: Machine;
	#opts: Omit<MachineOptions, "seed">;
	#out: Outbound[] = [];
	#text = "";
	#crashes: Crash[] = [];

	private constructor(i: number, n: NodeSpec, trace?: boolean) {
		this.#opts = {
			image: n.image, name: n.name, faults: n.faults, telemetry: n.telemetry, jit: n.jit, plant: n.plant, observer: n.observer, onDevice: n.onDevice, memory: n.memory, trace,
			net: { mac: macOf(i), send: (bytes, t) => void this.#out.push({ t, bytes }) },
			onConsole: (s, t) => { this.#text += s; n.onConsole?.(s, t); },
		};
	}
	static async start(i: number, n: NodeSpec, s: Start, trace?: boolean): Promise<LocalMember> {
		const m = new LocalMember(i, n, trace);
		m.machine = "from" in s ? await restore(s.from as Snapshot, { ...m.#opts, seed: s.seed }) : await boot({ ...m.#opts, seed: s.seed });
		return m;
	}
	#take(frames: Inbound[]): void { if (!this.machine.exit) for (const f of frames) this.machine.receive(f.bytes, f.at); }
	#report(): Report {
		const m = this.machine, r = { out: this.#out, text: this.#text, vtime: m.vtime, next: m.nextActivity, exit: m.exit, crashes: this.#crashes };
		this.#out = [];
		this.#text = "";
		this.#crashes = [];
		return r;
	}
	async window(until: number, frames: Inbound[], alone = false): Promise<Report> {
		this.#take(frames);
		await this.#alive((m) => m.run({ until, exact: !alone, named: alone }));
		return this.#report();
	}
	async snapshot(frames: Inbound[]): Promise<Report & { snapshot?: Snapshot; refused?: string }> {
		this.#take(frames);
		const got = await this.#alive((m) => m.snapshot().catch((e: unknown) => { if (e instanceof SnapshotRefused) return e; throw e; }));
		return { ...this.#report(), ...(got instanceof Error ? { refused: got.message } : { snapshot: got }) };
	}
	/** Everything that runs the machine goes through here: when its power goes meanwhile, it boots again, and `f` is asked of the one that comes back. */
	async #alive<T>(f: (m: Machine) => Promise<T>): Promise<T> {
		for (;;) {
			const r = await f(this.machine), off = this.machine.off;
			if (!off) return r;
			await this.#reboot(off.at, off.mode);
		}
	}
	async #reboot(at: number, mode: PowerMode): Promise<void> {
		const old = this.machine, m: Machine = await old.reboot(at, mode);
		// What it sent after that instant, it didn't: the kernel's own work isn't cut short.
		this.#out = this.#out.filter((f) => f.t <= at);
		this.#crashes.push({
			at, mode, unflushed: old.disks.reduce((n, d) => n + d.cache.length, 0), bytes: old.disks.reduce((n, d) => n + d.unflushed, 0),
			underWay: old.queue.h.filter((e) => e.kind === "blk" && e.op === 1).length,
		});
		old.dispose();
		this.machine = m;
	}
	async powerCut(at: number, mode: PowerMode): Promise<void> { this.machine.powerCut(at, mode); }
	async crash(at: number, mode: PowerMode): Promise<Report> {
		if (!this.machine.exit) this.machine.powerCut(at, mode);
		await this.#alive((m) => m.run({ until: at + 1, exact: true })); // the cut, and any that was due before it
		if (this.machine.exit) await this.#reboot(at, mode); // it had ended by itself
		return this.#report();
	}
	async digest(): Promise<Digest> { return this.machine.digest(); }
	async dispose(): Promise<void> { this.machine.dispose(); }
}

// SPDX-License-Identifier: MIT
// One Linux machine as a pure function of (image, seed, inputs).
//
// The guest is unkernel: Linux compiled to wasm, with user space run by an instruction-counting aarch64 interpreter inside
// the same module. It is one wasm instance on one thread, so the only way anything from outside can reach it is an import
// or a write to its memory. This file is all of both. Nothing here reads a clock, an entropy source or a timer, and no
// promise in it settles because of anything but the guest or the caller. AUDIT.md lists each import and what became of it.
//
// Time.     vtime (ns) = instructions retired * nsPerInsn + skew. The skew grows only by a fixed cost per clock read and by
//           jumps over idle waits, straight to the next timer or host event. A sleeping guest costs no host time.
// Events.   Block completions, frames, console input and faults sit in one queue ordered by vtime. An event due while user
//           code runs is delivered at its instruction: the kernel's sampling hook (kwtel) stops the CPU there, which gives
//           the host an import call at that instruction, where it raises the interrupt.
// Entropy.  A stream per consumer, keyed by (seed, name).
import { type Disk, type DiskSpec, type Paged, checkDisks, disksOf } from "./disk.ts";
import { DetJit } from "./jit.ts";
import { type NativeProgram, type NativeState, type NativeWatch, NativeHost } from "../../aot/src/native.ts";
import type { Outsider, Whole } from "./whole.ts";
import { EventQueue, Hash64, type HostEvent, Prng, type PrngState, canon, contentId, copyOf, forkSeed, hashBytes, needJspi } from "./util.ts";

/** Everything about a machine that isn't a seed or an input. Immutable; share it between machines. */
export interface Image {
	/** The compiled kernel (KERNEL.md). */
	kernel: any;
	/** Instead of it: an unmodified kernel, in a computer of its own (whole.ts). */
	whole?: Whole;
	/** Which kernel that is: a hash of its bytes, which a compiled module no longer shows. A snapshot goes on only under the same one. node.ts and workerd/build.ts fill it in; without it, only the kernel's banner is compared. */
	kernelId?: string;
	/** The kernel stops at the very instruction asked for (KERNEL.md), not at the start of its block. */
	exact?: boolean;
	/** The compiled wasm/hash.wasm. */
	hash: any;
	/** Initramfs: one or more cpio archives, concatenated. Default: the kernel bundle's own. */
	initrd?: Uint8Array;
	cmdline?: string;
	memoryMiB?: number;
	disks?: DiskSpec[];
	/** Wall clock at vtime 0, in seconds since 1970. */
	epoch?: number;
	/** Programs compiled ahead of time (engine/aot). Each runs where the guest starts its stub(), which is one of the files. */
	native?: NativeProgram[];
	/** Virtual ns per user instruction (an integer). */
	nsPerInsn?: number;
	/** Virtual ns per clock read: what the kernel's own work costs, since only user instructions are counted. */
	nsPerClockRead?: number;
}

/** Seeded misbehaviour of the devices. Rates are per million. All zero by default. */
export interface Faults {
	/** Latency of a block request: base + below(jitter), in ns. */
	disk?: { readNs?: number; writeNs?: number; flushNs?: number; jitterNs?: number; eioPpm?: number; slowPpm?: number; slowNs?: number };
	/** Every ~everyNs of vtime (seeded, uniform in [0, 2x)), jump the clock by up to maxNs at an exact instruction: preempts the running thread. */
	preempt?: { everyNs: number; maxNs?: number };
}

export interface MachineOptions {
	image: Image;
	seed: string | number;
	faults?: Faults;
	/** This machine's name in entropy streams: machines in one world need distinct names. */
	name?: string;
	/** An Ethernet port. Absent: the guest has no eth0. */
	net?: { mac: Uint8Array; send(frame: Uint8Array, t: number): void };
	/** Kernel telemetry (kwtel). Exact interrupt delivery needs it. Default: on where the kernel has it. */
	telemetry?: { samplePeriod?: number; dataCap?: number; onRecords?: (bytes: Uint8Array) => void } | false;
	/**
	 * Compile hot guest code (kernels built with the JIT, and engines that may compile wasm at run time: not workerd). Traces
	 * are equal with and without. The emulator's own tables in memory aren't, and root in the guest can read those through /dev/mem: compare Digest.mem and snapshot digests only between runs with the same setting. Needs an `exact` kernel.
	 */
	jit?: boolean;
	/** Is told of every user instruction before it runs, and can only read the guest (engine/trace). Needs a kernel with the hook. A function makes a new one for each boot, which a machine that is powered off and on needs. */
	observer?: Observer | Outsider | (() => Observer | Outsider);
	/** Only for restore(): the memory of a machine of the same size that is over, to use again. */
	memory?: any;
	/** Keep the host event log (Trace). Default true. */
	trace?: boolean;
	onConsole?: (text: string, t: number) => void;
	/** What the host does to the guest, as it happens. Looking changes nothing. */
	onDevice?: (e: DeviceEvent) => void;
	/** Test only: a deliberate leak of outside state, to show the checks catch it. */
	plant?: Plant;
}
/** Gives the kernel's kw_obs_* imports. `telemetry`: the address of its struct kw_tel, 0 before it runs. `now`: vtime. `kw_obs_drain`, if it is there, is called before the telemetry's ring is emptied: it may come round while no program runs. */
export interface Observer { /** Is told of the calls of programs compiled ahead of time. */ native?: NativeWatch; attach(h: { memory: any; telemetry(): number; now(): number }): Promise<Record<string, unknown>> }
/**
 * A disk request handed to the disk (`submit`: when it will complete, and the bytes of a write) or completed (`done`: with `unflushed`, the writes that a power
 * cut could lose from then on); a clock jump that took the CPU from whoever ran, drawn from faults.preempt or asked for with jump(); a power cut.
 */
export type DeviceEvent =
	| { what: "submit"; t: number; id: number; disk: number; op: "read" | "write" | "flush"; offset: number; bytes: number; data?: Uint8Array; due: number }
	| { what: "done"; t: number; id: number; disk: number; op: "read" | "write" | "flush"; offset: number; bytes: number; error: number; unflushed: number }
	| { what: "jump"; t: number; ns: number; fault: boolean }
	| { what: "power"; t: number; mode: PowerMode };
const NO_OBSERVER = { kw_obs_task(): void {}, kw_obs_enter: (): number => 0, kw_obs_insn(): void {}, kw_obs_counter(): void {}, kw_obs_leave(): void {} };
/** `n`: which occurrence. clock: a read 1 ns late. rand: one bit of a draw. blk: a completion 1 ns late. mem: flip a bit at vtime n. */
export interface Plant { kind: "clock" | "rand" | "blk" | "mem"; n: number; addr?: number; ns?: number }

export type Stop = "time" | "insns" | "console" | "quiescent" | "snapshot" | "exit";
/** halt, panic, trap: the guest's own doing. off: a power cut (powerCut()). host: this process failed (out of memory, say), so run() rejects. */
export interface Exit { kind: "halt" | "panic" | "trap" | "off" | "host"; code: number; message: string }
/** The host failed, not the guest: whatever the run showed says nothing about the software in it. Run it again. */
export class HostFailure extends Error {
	constructor(cause: unknown) { super(`the host failed, not the guest: ${(cause as Error)?.message ?? cause}`, { cause }); this.name = "HostFailure"; }
}
export type PowerMode = "drop" | "torn" | "keep";
export interface Digest { mem: string; dev: string; trace: string; vtime: number; icount: number; events: number }

/** Kinds of host event in a Trace. */
export const EV = {
	switch: 1, blkSubmit: 2, blkDone: 3, netTx: 4, netRx: 5, conOut: 6, conIn: 7, random: 8, idle: 9, irq: 10, tel: 11, snapshot: 12,
	exit: 13, jump: 14, yield: 15, restore: 16, power: 17,
} as const;
export const EV_NAME: Record<number, string> = Object.fromEntries(Object.entries(EV).map(([k, v]) => [v, k]));

/** Every interaction between the guest and this host, in order, with a hash of the prefix at each step. */
export class Trace {
	static W = 7;
	n = 0;
	h = new Hash64(0x7ace);
	keep: boolean;
	chunks: Float64Array[] = [];
	constructor(keep = true) { this.keep = keep; }
	push(kind: number, t: number, icount: number, reads: number, a: number, b: number): void {
		const h = this.h;
		h.u32(kind).num(t).num(icount).u32(reads).num(a).num(b);
		if (this.keep) {
			const W = Trace.W, i = this.n % 16384;
			if (i === 0) this.chunks.push(new Float64Array(16384 * W));
			this.chunks[this.chunks.length - 1]!.set([kind, t, icount, reads, a, b, h.num53()], i * W);
		}
		this.n++;
	}
	at(i: number): { i: number; kind: string; t: number; icount: number; reads: number; a: number; b: number; prefix: number } {
		const c = this.chunks[Math.floor(i / 16384)]!, o = (i % 16384) * Trace.W;
		return { i, kind: EV_NAME[c[o]!] ?? String(c[o]), t: c[o + 1]!, icount: c[o + 2]!, reads: c[o + 3]!, a: c[o + 4]!, b: c[o + 5]!, prefix: c[o + 6]! };
	}
	/** Index of the first event that differs, or -1. Binary search: the prefix hashes agree up to there. */
	static diverge(x: Trace, y: Trace): number {
		const n = Math.min(x.n, y.n);
		if (!n || x.at(n - 1).prefix === y.at(n - 1).prefix) return x.n === y.n ? -1 : n;
		let lo = 0, hi = n - 1;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (x.at(mid).prefix === y.at(mid).prefix) lo = mid + 1; else hi = mid;
		}
		return lo;
	}
}

/** The guest wouldn't be captured now: a task didn't park, or the machine ended first. The machine is as it says, and goes on if it can. */
export class SnapshotRefused extends Error { override name = "SnapshotRefused"; }
/** The guest gave the host a length or an address that can't be: it is broken, not the host. */
class GuestFault extends Error {}
/** Running out of memory shows as a RangeError. While a machine is made, nothing else does. */
async function making<T>(f: () => Promise<T>): Promise<T> {
	try { return await f(); } catch (e) { throw e instanceof RangeError ? new HostFailure(e) : e; }
}
const initrds = new WeakMap<object, Uint8Array>();
/** The kernel bundle's own initramfs, once per compiled kernel. */
function ownInitrd(kernel: any): Uint8Array {
	let u8 = initrds.get(kernel);
	if (!u8) initrds.set(kernel, (u8 = new Uint8Array(WebAssembly.Module.customSections(kernel, "unkernel.initrd")[0] ?? new ArrayBuffer(0))));
	return u8;
}

/** The version of snapshots that this host writes and takes. */
export const SNAPSHOT = 4;
/** A machine at a point where its whole state is data. Immutable: fork it as often as you like. */
export interface Snapshot {
	version: typeof SNAPSHOT;
	banner: string;
	memoryBytes: number;
	/** Indices of the 4 KiB pages that aren't zero, and their contents. Pages the kernel had free are left out. */
	pages: Uint32Array;
	/** Paged: a snapshot larger than what may be in memory beside the machine. */
	data: Uint8Array | Paged;
	host: HostState;
	/** Only of a machine with a kernel of its own: its processor and devices, and how many of these bytes count for the digest (whole.ts). */
	cpu?: Uint8Array; mark?: number;
	/** Of such a machine that is panicking: what its kernel has said since. */ panic?: string;
	/**
	 * Of all of the above. Equal digests, equal machines: with the same options (a restore may choose `faults`, `telemetry`, `net`
	 * and `jit`, which aren't state), they do the same from here on.
	 */
	digest: string;
}
export interface HostState {
	skew: number; icount: number; reads: number; cpu: number; telRead: number; telCalls: number;
	queue: EventQueue; disks: Disk[]; rx: Uint8Array[]; done: number[]; input: Uint8Array[]; prng: Record<string, PrngState>;
	seed: string;
	/** What time means and which faults go on: part of the machine, so part of its digest. */
	time: Time; faults: Faults | null; name: string;
	/** Its programs compiled ahead of time. */
	native?: NativeState;
	/** Only of a machine with a kernel of its own, and only while its network card has something left to send: when it is done with that. */
	sentAt?: number;
	/** What it boots from after a power cut. A restore is refused on another. */
	boot: { kernel: string; exact: boolean; initrd: string; cmdline: string };
}
interface Time { nsPerInsn: number; nsPerRead: number; epochNs: number }

const IRQ = { console: 1, net: 2, block: 3, snapshot: 8, dropCaches: 11 } as const;
const T = { flags: 4, period: 8, ring: 16, head: 24, tail: 28, dropped: 32, armed: 36, dataCap: 40 } as const;
/** Events that come from outside the machine, so that losing its power doesn't undo them. */
const OUTSIDE = new Set(["net", "con", "jump", "power"]);
const OPS = ["read", "write", "flush"] as const;
const BIG = 2 ** 40;
const DROPPED = Symbol("stack dropped");
const PAGE = 4096;
/** For what a disk request reads, on its way into the guest: nothing keeps it. */
const READ = new Uint8Array(1 << 17);
/** Longer than a machine takes to park or to give up on it (2 s), with a sync before. */
const PARK_NS = 60e9;
const enc = new TextEncoder();
const E = { SUCCESS: 0, AGAIN: 6, BADF: 8, INVAL: 28, NOENT: 44, NOTDIR: 54 } as const;

export class Machine {
	readonly opts: MachineOptions;
	readonly image: Image;
	seed: string;
	name: string;
	memory: any;
	ex: any;
	u8!: Uint8Array;
	dv!: DataView;
	banner = "";
	trace: Trace;
	/** All console output so far. */
	console = "";
	exit: Exit | null = null;
	/** Block requests, frames, input and faults to come. */
	queue = new EventQueue();
	disks: Disk[];
	stats = { idles: 0, idleNs: 0, irqs: 0, exactStops: 0, lateNs: 0, telBytes: 0, telDropped: 0 };

	#irq = 0;
	#cpu = 0;
	#tel = 0;
	#skew = 0;
	#reads = 0;
	#telRead = 0;
	#telCalls = 0;
	#beforeDrain: (() => void) | undefined;
	readonly #nsPerInsn: number;
	readonly #nsPerRead: number;
	readonly #epochNs: number;
	readonly #initrd: Uint8Array;
	readonly #boot: HostState["boot"];
	#pauseAt = Infinity;
	/** run({ exact }): the CPU stops at this vtime's instruction, as for an event. */
	#mark = Infinity;
	#before = 0;
	#marked = false;
	#pauseInsn = Infinity;
	#named = false;
	/** When the guest last called where it can be stopped. */
	#lastT = -1;
	#quiet = Infinity;
	/** While stopped in an idle wait: when the guest will next do something by itself. */
	#idleUntil = 0;
	#rx: Uint8Array[] = [];
	#done: number[] = [];
	#input: Uint8Array[] = [];
	#prng: Record<string, Prng> = {};
	/** Test only: whether the plant has done its deed. */
	plantFired = false;
	#counts: Record<string, number> = {}; // only for plants, and in no digest
	#faults: Faults;
	#jit!: DetJit;
	#native!: NativeHost;
	/** Depth of callbacks to the caller: the only time it may touch a running machine. */
	#inCallback = 0;
	#stderr = "";
	#files = new Map<number, { data: Uint8Array; pos: number }>();
	#stacks = new Map<bigint, { ok: (v: bigint) => void; no: (e: unknown) => void }>();
	#retFromFork: any;
	#entry: any;
	#resume: (() => void) | null = null;
	#kill: ((e: unknown) => void) | null = null;
	#stopped: { ok(s: Stop): void; no(e: unknown): void } | null = null;
	#failure: HostFailure | null = null;
	/** After a power cut: when, and what the disks do with what wasn't flushed. */
	off: { at: number; mode: PowerMode } | null = null;
	#started = false;
	#match: RegExp | null = null;
	#matchFrom = 0;
	#wantSnapshot: ((s: Snapshot | Error) => void) | null = null;
	#hash: any;
	#decoder = new TextDecoder();
	#errDecoder = new TextDecoder();

	/** `time`: of a machine that goes on (a restore, a reboot). It keeps the meaning it had, whatever the image says. */
	private constructor(opts: MachineOptions, time?: Time) {
		needJspi();
		this.opts = opts;
		this.image = opts.image;
		this.seed = String(opts.seed);
		this.name = opts.name ?? "m0";
		this.trace = new Trace(opts.trace ?? true);
		this.disks = disksOf(opts.image.disks, opts.image.hash);
		this.#nsPerInsn = time?.nsPerInsn ?? opts.image.nsPerInsn ?? 1;
		this.#nsPerRead = time?.nsPerRead ?? opts.image.nsPerClockRead ?? 50;
		this.#epochNs = time?.epochNs ?? (opts.image.epoch ?? 1_800_000_000) * 1e9;
		this.#faults = opts.faults ?? {};
		this.#initrd = opts.image.initrd ?? ownInitrd(opts.image.kernel);
		this.#boot = { kernel: opts.image.kernelId ?? "", exact: !!opts.image.exact, initrd: contentId(this.#initrd, opts.image.hash), cmdline: opts.image.cmdline ?? "console=hvc0 rdinit=/init" };
		for (const x of [this.#nsPerInsn, this.#nsPerRead]) if (!Number.isInteger(x) || x < 1) throw new Error("nsPerInsn and nsPerClockRead are positive integers");
		if (opts.jit && !opts.image.exact) throw new Error("jit needs a kernel with exact stops");
	}

	/** A machine about to execute its first instruction. Nothing runs until run(). */
	static async boot(opts: MachineOptions): Promise<Machine> {
		return making(async () => {
			fpEnv();
			const m = new Machine(opts);
			await m.#powerOn(((opts.image.memoryMiB ?? 128) * 1048576) / 65536);
			m.#armPreempt();
			return m;
		});
	}
	async #powerOn(pages: number): Promise<void> {
		await this.#instantiate(pages);
		this.#telemetry(false);
		this.#entry = this.ex._start;
	}

	/**
	 * The machine that this one is after a power cut at vtime `at`: the same hardware, settings and faults (its own, which may have come
	 * from a snapshot), booting there on what its disks kept. What was under way inside it is gone; what comes from outside (frames,
	 * input, jumps, further cuts) still comes. This one stays as it is: dispose of it afterwards.
	 */
	async reboot(at: number, mode: PowerMode): Promise<Machine> {
		return making(async () => {
			const seed = `${this.seed}/${this.name}/boot@${at}`;
			const m = new Machine({ ...this.opts, memory: undefined, image: { ...this.image, disks: [] }, name: this.name, faults: this.#faults, seed }, this.#time());
			await m.#powerOn(this.u8.length / 65536);
			m.disks = this.disks.map((d, j) => d.powerLoss(`${seed}/wd${j}`, mode));
			m.startAt(at);
			for (const { t, seq: _, kind, ...data } of this.queue.sorted()) if (OUTSIDE.has(kind) && (kind === "power" ? t > at : t >= at)) m.schedule(t, kind, data);
			return m;
		});
	}
	#time(): Time { return { nsPerInsn: this.#nsPerInsn, nsPerRead: this.#nsPerRead, epochNs: this.#epochNs }; }

	/**
	 * A machine that continues from a snapshot: a pure function of (snapshot, seed, later inputs). With a `seed`, everything drawn
	 * from here on comes from new streams, keyed by the original's seed, the time and this one; without one, the original's go on. Either way the kernel stirs 16 fresh bytes
	 * of its stream into its random pool, so a restored machine is not the original that ran on past snapshot(): to compare two
	 * continuations, restore both. Other `faults` than the snapshot's replace them; time keeps the meaning it had.
	 */
	static async restore(s: Snapshot, opts: Omit<MachineOptions, "seed"> & { seed?: string | number }): Promise<Machine> {
		return making(() => Machine.#restore(s, opts));
	}
	static async #restore(s: Snapshot, opts: Omit<MachineOptions, "seed"> & { seed?: string | number }): Promise<Machine> {
		fpEnv();
		const h = s.host;
		if (s.version !== SNAPSHOT) throw new Error(`snapshot: version ${s.version}, this host takes ${SNAPSHOT}`);
		const at = h.icount * h.time.nsPerInsn + h.skew;
		const m = new Machine({ ...opts, image: { ...opts.image, disks: [] }, seed: opts.seed === undefined ? h.seed : forkSeed(h.seed, opts.seed, at), name: opts.name ?? h.name, faults: opts.faults ?? h.faults ?? undefined }, h.time);
		for (const k of ["kernel", "exact", "initrd", "cmdline"] as const)
			if (m.#boot[k] !== h.boot[k]) throw new Error(`the snapshot was taken with another ${k}: ${h.boot[k]}, not ${m.#boot[k]}`);
		checkDisks(h.disks, disksOf(opts.image.disks, opts.image.hash));
		await m.#instantiate(s.memoryBytes / 65536, opts.memory);
		if (m.banner !== s.banner) throw new Error(`snapshot of another kernel: ${s.banner}`);
		// Over the data segments that instantiation applied.
		m.u8.fill(0, 0, opts.memory ? m.u8.length : Math.min(m.u8.length, Math.ceil(Number(m.ex._end.value) / PAGE) * PAGE));
		if (s.data instanceof Uint8Array) for (let i = 0; i < s.pages.length; i++) m.u8.set(s.data.subarray(i * PAGE, (i + 1) * PAGE), s.pages[i]! * PAGE);
		// Neighbours in one go, up to 1 MiB.
		else for (let i = 0, n: number; i < s.pages.length; i += n) {
			for (n = 1; n < 256 && s.pages[i + n] === s.pages[i]! + n; n++);
			s.data.read(i * PAGE, m.u8.subarray(s.pages[i]! * PAGE, (s.pages[i]! + n) * PAGE));
		}
		m.#skew = h.skew; m.#reads = h.reads; m.#cpu = h.cpu; m.#telRead = h.telRead; m.#telCalls = h.telCalls;
		m.queue = h.queue.clone();
		m.disks = h.disks.map((d) => d.clone());
		m.#rx = [...h.rx]; m.#done = [...h.done]; m.#input = [...h.input];
		if (opts.seed === undefined) for (const [k, v] of Object.entries(h.prng)) m.#prng[k] = Prng.from(v);
		if (opts.seed !== undefined || canon(m.#faults) !== canon(h.faults ?? {})) {
			m.queue.h = m.queue.sorted().filter((e) => e.kind !== "preempt");
			m.#armPreempt();
		}
		if (h.native) await m.#native.restore(h.native);
		m.#lastT = m.vtime;
		m.#telemetry(true);
		m.#entry = m.ex.kw_resume;
		m.trace.push(EV.restore, m.vtime, m.icount, m.#reads, new Hash64().str(m.seed).num53(), 0);
		return m;
	}

	async #instantiate(pages: number, memory?: any): Promise<void> {
		if (memory && memory.buffer.byteLength !== pages * 65536) throw new Error("that memory has another size");
		this.memory = memory ?? new (WebAssembly as any).Memory({ initial: pages, maximum: pages });
		this.u8 = new Uint8Array(this.memory.buffer);
		this.dv = new DataView(this.memory.buffer);
		this.#jit = new DetJit({ memory: this.memory, off: !this.opts.jit });
		const o = this.opts.observer, observer = (typeof o === "function" ? o() : o) as Observer | undefined;
		this.#native = new NativeHost(this.image.native ?? [], {
			u8: () => this.u8, dv: () => this.dv, cpu: () => { if (!this.#cpu) this.#findCpu(); return this.#cpu; }, hash: this.image.hash, watch: observer?.native,
			room: () => Math.max(0, Math.ceil((Math.min(this.queue.top, this.#mark) - this.vtime) / this.#nsPerInsn)),
			passed: () => this.#passed(),
		});
		const imports = this.#imports();
		if (observer) {
			if (!WebAssembly.Module.imports(this.image.kernel).some((i) => i.name === "kw_obs_insn")) throw new Error("this kernel has no hook for an observer");
			const hooks = await observer.attach({ memory: this.memory, telemetry: () => this.#tel, now: () => this.vtime });
			Object.assign(imports.unkernel, hooks);
			this.#beforeDrain = hooks.kw_obs_drain as (() => void) | undefined;
		}
		const inst: any = await WebAssembly.instantiate(this.image.kernel, imports);
		this.ex = inst.exports;
		this.#jit.attach(this.ex);
		this.#hash = ((await WebAssembly.instantiate(this.image.hash, { env: { memory: this.memory } })) as any).exports;
		this.#irq = Number(this.ex.wasm_host_irqs.value);
		this.banner = this.#cstr(Number(this.ex.linux_banner.value));
		this.#retFromFork = (WebAssembly as any).promising(this.ex.ret_from_fork);
	}

	/** Instructions of user code retired. */
	get icount(): number {
		const c = this.#cpu;
		return c ? this.dv.getUint32(c + 32, true) + this.dv.getUint32(c + 36, true) * 4294967296 : 0;
	}
	/** Virtual time, in ns. */
	get vtime(): number { return this.icount * this.#nsPerInsn + this.#skew; }
	/** After a run() to `until`: the last moment before `until` at which a `named` one can stop. It may stand later than `until` itself. */
	get before(): number { return this.#before; }
	/** While stopped: nothing the guest does can happen before this vtime. The present, unless it is idle. */
	get nextActivity(): number { return this.exit ? Infinity : this.#input.length || this.#rx.length ? this.vtime : Math.max(this.vtime, Math.min(this.#idleUntil, this.queue.top)); }
	/** Clock reads by the kernel so far. */
	get clockReads(): number { return this.#reads; }

	/** Hash of every module the JIT was asked for, in order; and counts. */
	get jitLog(): { hash: string; compiled: number; bytes: number } { return { hash: this.#jit.log.hex(), compiled: this.#jit.stats.compiled, bytes: this.#jit.stats.bytes }; }

	prng(name: string): Prng {
		return (this.#prng[name] ??= new Prng(this.seed, `${this.name}/${name}`));
	}
	/**
	 * New luck from here on, in place: what is drawn from now on comes from the streams that a branch with this seed would have, and the next interruption
	 * is drawn anew. The guest isn't stopped for it, as it is for a snapshot, and so its random pool stays what it is.
	 */
	reseed(seed: string | number): void {
		this.seed = forkSeed(this.seed, seed, this.vtime);
		for (const k of Object.keys(this.#prng)) delete this.#prng[k];
		this.queue.h = this.queue.sorted().filter((e) => e.kind !== "preempt");
		this.#armPreempt();
		this.trace.push(EV.restore, this.vtime, this.icount, this.#reads, new Hash64().str(this.seed).num53(), 1);
	}
	#nth(k: string): number { return (this.#counts[k] = (this.#counts[k] ?? 0) + 1); }
	#ev(kind: number, a: number, b: number): void { this.trace.push(kind, this.vtime, this.icount, this.#reads, a, b); }

	// ---- the caller's side -------------------------------------------------------------------------------------------------

	/**
	 * Run until vtime `until`, until `insns` instructions have retired in all, until the console prints something that matches
	 * `console`, until the guest is idle with nothing on its way and no timer of its own for `quiet` ns, until nothing can ever
	 * happen again, or until the guest ends. It stops at the first import call past the limit: for a stop at an exact
	 * instruction use an event (jump(), schedule()), which is an input. Where the caller stops doesn't change what the guest does: run(a) then run(b) is run(b).
	 *
	 * `exact`: user code stops at `until`'s own instruction, not at its next import call. That is an input: the stop leaves a record in the
	 * guest's telemetry. A world ends its windows so, or a machine in user code would run past frames that the window hands over.
	 *
	 * `named`: stop only at the first import call of a moment, so that `vtime` alone says where the machine stands. The kernel's own work takes no time, so
	 * several calls can share one moment.
	 */
	run(o: { until?: number; insns?: number; console?: RegExp; quiet?: number; exact?: boolean; named?: boolean } = {}): Promise<Stop> {
		if (this.#failure) return Promise.reject(this.#failure);
		if (this.exit) return Promise.resolve("exit");
		if (this.#stopped) throw new Error("already running");
		if (o.until !== undefined && o.until !== Infinity) vt(o.until);
		this.#pauseAt = o.until ?? Infinity;
		// A copy without g and y: lastIndex would carry over from the machine that used it before.
		this.#match = o.console ? new RegExp(o.console.source, o.console.flags.replace(/[gy]/g, "")) : null;
		// Already there: going on to the next clock read would make the stop depend on the stops before it.
		if (this.#match?.test(this.console.slice(this.#matchFrom))) return Promise.resolve("console");
		if (this.vtime >= this.#pauseAt) return Promise.resolve("time");
		this.#pauseInsn = o.insns ?? Infinity;
		if (this.icount >= this.#pauseInsn) return Promise.resolve("insns");
		this.#quiet = o.quiet ?? Infinity;
		this.#mark = o.exact ? this.#pauseAt : Infinity;
		// Otherwise not: written at a stop of the caller's, it would show in guest memory where that was.
		if (o.exact || this.#marked) this.#arm();
		this.#marked = !!o.exact;
		this.#named = !!o.named;
		return new Promise((ok, no) => {
			this.#stopped = { ok, no };
			if (!this.#started) {
				this.#started = true;
				(WebAssembly as any).promising(this.#entry)().then(() => this.#end("trap", 255, "the kernel returned"), (e: unknown) => this.#trap(e));
			} else {
				const r = this.#resume!;
				this.#resume = null;
				r();
			}
		});
	}
	/** Later matches of run({ console }) look only at output from here on. */
	consoleMark(): void { this.#matchFrom = this.console.length; }

	/** From a callback: run() returns at the guest's next import call, as for a limit that has been reached, and answers "time". */
	stopSoon(): void { if (this.#stopped && this.#pauseAt > 0) this.#pauseAt = 0; }

	/** Console input at vtime `at` (default: now). */
	input(data: string | Uint8Array, at = this.vtime): void {
		this.schedule(at, "con", { data: typeof data === "string" ? enc.encode(data) : copyOf(data) });
	}
	/** A frame arrives on eth0 at vtime `at`. */
	receive(frame: Uint8Array, at: number): void { this.schedule(at, "net", { data: copyOf(frame) }); }
	/** The clock jumps forward by `ns` at vtime `at`: whatever thread runs there has used up its time slice. */
	jump(ns: number, at = this.vtime): void { vt(ns); this.schedule(at, "jump", { ns }); }
	/** The power goes at vtime `at`: the machine ends there (exit.kind "off"), at that instruction. reboot(off.at, off.mode) is the machine that comes back. */
	powerCut(at = this.vtime, mode: PowerMode = "torn"): void { this.schedule(at, "power", { mode }); }
	/** Only while the machine is stopped, or from one of its callbacks: anywhere else, "now" would depend on the caller's own timing. */
	schedule(at: number, kind: string, data: Record<string, unknown> = {}): void {
		if (this.#stopped && !this.#inCallback) throw new Error("the machine is running: schedule before run(), or from a callback");
		this.#push(at, kind, data);
	}
	#push(at: number, kind: string, data: Record<string, unknown>): void {
		this.queue.push(vt(at), kind, data);
		this.#arm();
	}
	#call<A extends unknown[]>(f: ((...a: A) => void) | undefined, ...a: A): void {
		if (!f) return;
		this.#inCallback++;
		try { f(...a); } finally { this.#inCallback--; }
	}

	/**
	 * Park every task and capture the machine. The machine stands at that point afterwards; run() goes on from it. Parking is
	 * an input like any other: it interrupts waiting system calls once, as SIGSTOP and SIGCONT would.
	 */
	async snapshot({ dropCaches = false }: { dropCaches?: boolean } = {}): Promise<Snapshot> {
		// The kernel drops the request until its drivers are up. They are once a program has run its first instruction: about 30 us of vtime.
		if (!this.icount) await this.run({ insns: 1, until: this.vtime + PARK_NS });
		const got = new Promise<Snapshot | Error>((r) => (this.#wantSnapshot = r));
		if (!this.exit) this.schedule(this.vtime, "irq", { bits: (1 << IRQ.snapshot) | (dropCaches ? 1 << IRQ.dropCaches : 0) });
		const s = await this.run({ until: this.vtime + PARK_NS });
		if (s !== "snapshot") this.#wantSnapshot = null;
		if (s !== "snapshot") throw new SnapshotRefused(`snapshot: the machine stopped first (${s}${this.exit ? `: ${this.exit.message}` : ""})`);
		const r = await got;
		if (r instanceof Error) throw r;
		return r;
	}

	/** Before the first run(): boot at vtime `t` instead of 0 (a machine that joins a world late, or comes back from a crash). */
	startAt(t: number): void {
		if (this.#started) throw new Error("already started");
		this.#skew += vt(t) - this.vtime;
		this.queue.h = [];
		this.#armPreempt();
		this.#arm();
	}

	/** Hash of all guest memory, of the host side of every device, and of the trace so far. Changes nothing. */
	digest(): Digest {
		return {
			mem: BigInt.asUintN(64, this.#hash.hash(0, this.u8.length, 0n)).toString(16).padStart(16, "0"),
			dev: hostDigest(this.#hostState()), trace: this.trace.h.hex(), vtime: this.vtime, icount: this.icount, events: this.trace.n,
		};
	}
	/** Telemetry records written since the last batch given to onRecords. */
	pendingRecords(): Uint8Array { return this.#telCopy(this.#telHead()); }

	/** Let the guest's memory go. The machine is over. */
	dispose(): void {
		this.exit ??= { kind: "halt", code: 0, message: "disposed" };
		for (const s of this.#stacks.values()) s.no(DROPPED);
		this.#stacks.clear();
		this.#kill?.(DROPPED);
		this.#native.dispose();
		this.memory = this.ex = this.#hash = this.#retFromFork = this.#entry = null;
		this.u8 = new Uint8Array(0);
		this.dv = new DataView(new ArrayBuffer(0));
	}

	// ---- stopping and going on ---------------------------------------------------------------------------------------------

	/** Freeze the whole machine inside an import, by never having answered it. */
	#hold(why: Stop): Promise<void> {
		return new Promise((ok, no) => {
			this.#resume = ok;
			this.#kill = no;
			this.#pauseAt = this.#pauseInsn = this.#quiet = this.#mark = Infinity;
			const s = this.#stopped;
			this.#stopped = null;
			s?.ok(why);
		});
	}
	#holdIdle(why: Stop, deadline: number): Promise<void> {
		this.#idleUntil = deadline;
		return this.#hold(why).then(() => { this.#idleUntil = 0; });
	}
	#moment(t: number): void { if (t < this.#pauseAt) this.#before = t; this.#lastT = t; }
	/** Asked at every clock call: has the caller's limit been reached? */
	#over(t: number): Stop | null {
		const again = t === this.#lastT;
		this.#moment(t);
		if (again && this.#named) return null;
		if (t >= this.#pauseAt) return this.#pauseAt < 0 ? "console" : "time";
		return this.#pauseInsn !== Infinity && this.icount >= this.#pauseInsn ? "insns" : null;
	}
	#end(kind: Exit["kind"], code: number, message: string): void {
		if (this.exit) return;
		this.#ev(EV.exit, code, kind === "trap" || kind === "host" ? 0 : new Hash64().str(message).num53());
		this.exit = { kind, code, message };
		const s = this.#stopped;
		this.#stopped = null;
		if (this.#failure) s?.no(this.#failure); else s?.ok("exit");
	}
	/** The answer of an import once the machine is over: none, so that no more of the guest runs. */
	#never(): Promise<never> { return new Promise((_, no) => (this.#kill = no)); }
	#trap(e: unknown): void {
		if (e === DROPPED || this.exit) return;
		// What the guest did wrong arrives as a RuntimeError of the wasm engine. Anything else was thrown on this side: no memory, no stack, a bug here.
		if (e instanceof (WebAssembly as any).RuntimeError || e instanceof GuestFault) return this.#end("trap", 254, String((e as Error).stack ?? e));
		this.#failure = new HostFailure(e);
		this.#end("host", 254, String((e as Error)?.stack ?? e));
	}

	// ---- time and events ---------------------------------------------------------------------------------------------------

	/** Hand over every event that is due, also those that a clock jump among them makes due. Guest memory is written only here, in the import that asked, or while stopped. */
	#fire(): void {
		let now = this.vtime;
		if (this.queue.top > now) return;
		for (; this.queue.top <= now && !this.exit; now = this.vtime) this.#deliver(this.queue.pop()!, now);
		this.#arm();
	}
	#deliver(e: HostEvent, now: number): void {
		const late = now - e.t;
		if (late > this.stats.lateNs) this.stats.lateNs = late;
		this.stats.irqs++;
		switch (e.kind) {
			case "blk": {
				const p = e.p as number, d = this.disks[e.dev as number]!;
				const op = e.op as number, status = e.status as number;
				if (!status) {
					if (op === 0) {
						const n = e.bytes as number, dst = n <= READ.length ? READ.subarray(0, n) : new Uint8Array(n);
						d.read(e.off as number, dst);
						let o = 0;
						for (const [a, l] of e.segs as [number, number][]) { this.u8.set(dst.subarray(o, o + l), a); o += l; }
						this.#ev(EV.blkDone, p, hashBytes(dst));
					} else {
						if (op === 1) d.write(e.off as number, e.data as Uint8Array);
						else d.flush(e.upto as number);
						this.#ev(EV.blkDone, p, d.cache.length); // what a power cut could lose from here on
					}
				} else this.#ev(EV.blkDone, p, -status);
				this.#device({ what: "done", t: now, id: p, disk: e.dev as number, op: OPS[op]!, offset: e.off as number, bytes: e.bytes as number, error: -status, unflushed: d.cache.length });
				this.dv.setInt32(p + 28, status, true);
				this.#done.push(p);
				this.#raise(1 << IRQ.block);
				break;
			}
			case "net": {
				const f = e.data as Uint8Array;
				if (this.#rx.length < 4096) this.#rx.push(f);
				this.#ev(EV.netRx, f.length, hashBytes(f));
				this.#raise(1 << IRQ.net);
				break;
			}
			case "con":
				this.#input.push(e.data as Uint8Array);
				this.#ev(EV.conIn, (e.data as Uint8Array).length, hashBytes(e.data as Uint8Array));
				this.#raise(1 << IRQ.console);
				break;
			case "irq":
				this.#ev(EV.irq, e.bits as number, 0);
				this.#raise(e.bits as number);
				break;
			case "jump":
				this.#ev(EV.jump, e.ns as number, 0);
				this.#device({ what: "jump", t: now, ns: e.ns as number, fault: false });
				this.#skew += e.ns as number;
				this.#raise(1 << IRQ.console); // ends the user slice here; no input, so the console's handler does nothing
				break;
			case "preempt": {
				const p = this.#faults.preempt!, r = this.prng("preempt");
				const ns = 1 + r.below(p.maxNs ?? 8_000_000);
				this.#ev(EV.jump, ns, 1);
				this.#device({ what: "jump", t: now, ns, fault: true });
				this.#skew += ns;
				this.#raise(1 << IRQ.console);
				this.queue.push(now + ns + 1 + r.below(2 * p.everyNs), "preempt");
				break;
			}
			case "power":
				this.#ev(EV.power, 0, 0);
				this.#device({ what: "power", t: e.t, mode: e.mode as PowerMode });
				this.off = { at: e.t, mode: e.mode as PowerMode };
				this.#end("off", 0, "power cut");
				break;
			default: throw new Error(`event ${e.kind}`);
		}
	}
	#device(e: DeviceEvent): void { if (this.opts.onDevice) this.#call(this.opts.onDevice, e); }
	#armPreempt(): void {
		const p = this.#faults.preempt;
		if (p) this.queue.push(this.vtime + 1 + this.prng("preempt").below(2 * p.everyNs), "preempt");
	}
	#raise(bits: number): void { this.dv.setUint32(this.#irq, (this.dv.getUint32(this.#irq, true) | bits) >>> 0, true); }

	/** A program compiled ahead of time has run, and time with it: as at a stop of the CPU (wasm_tel_clock). */
	#passed(): Promise<unknown> | undefined {
		if (Math.min(this.queue.top, this.#mark) <= this.vtime) this.#fire();
		if (this.exit) return this.#never();
		this.#arm();
		const over = this.#over(this.vtime);
		return over ? this.#hold(over) : undefined;
	}
	/** Have the kernel stop the CPU at the next event's instruction (kwtel's sample period, read at every entry to user mode). */
	#arm(): void {
		if (!this.#tel) return;
		const base = (this.opts.telemetry || undefined)?.samplePeriod || BIG;
		let p = base;
		const next = Math.min(this.queue.top, this.#mark);
		if (next !== Infinity) p = Math.min(base, Math.max(1, Math.ceil((next - this.vtime) / this.#nsPerInsn)));
		this.dv.setUint32(this.#tel + T.period, p >>> 0, true);
		this.dv.setUint32(this.#tel + T.period + 4, Math.floor(p / 4294967296), true);
	}

	// ---- telemetry ---------------------------------------------------------------------------------------------------------

	#telemetry(restored: boolean): void {
		const g = this.ex.kw_tel, o = this.opts.telemetry;
		if (!g) return;
		const at = Number(g.value), v = this.dv.getUint32(at, true);
		if (v !== 1 && v !== 2) return;
		if (o === false) {
			if (restored) { this.dv.setUint32(at + T.flags, 0, true); this.dv.setBigUint64(at + T.period, 0n, true); this.#telRead = 0; }
			return;
		}
		if (restored && !this.dv.getUint32(at + T.armed, true)) return;
		this.#tel = at;
		this.dv.setUint32(at + T.flags, this.image.exact ? 3 : 1, true);
		if (v === 2 && !restored) this.dv.setUint32(at + T.dataCap, o?.dataCap ?? 0, true);
		this.#arm();
	}
	#telHead(): number { return this.#tel ? this.dv.getUint32(this.#tel + T.head, true) : 0; }
	#telCopy(head: number): Uint8Array {
		const n = (head - this.#telRead) >>> 0, M = 1 << 20;
		if (!n) return new Uint8Array(0);
		const ring = this.dv.getUint32(this.#tel + T.ring, true);
		if (n > M) throw new GuestFault(`${n} bytes in a telemetry ring of ${M}`);
		this.#span(ring, M);
		const out = new Uint8Array(n);
		const off = this.#telRead & (M - 1), first = Math.min(n, M - off);
		out.set(this.u8.subarray(ring + off, ring + off + first));
		out.set(this.u8.subarray(ring, ring + n - first), first);
		return out;
	}
	#telDrain(): void {
		this.#beforeDrain?.();
		const head = this.#telHead(), b = this.#telCopy(head);
		this.#telRead = head;
		this.dv.setUint32(this.#tel + T.tail, head, true);
		this.stats.telBytes += b.length;
		this.stats.telDropped = this.dv.getUint32(this.#tel + T.dropped, true);
		this.#ev(EV.tel, b.length, hashBytes(b));
		this.#call((this.opts.telemetry || undefined)?.onRecords, b);
	}

	// ---- snapshots ---------------------------------------------------------------------------------------------------------

	#hostState(): HostState {
		return {
			skew: this.#skew, icount: this.icount, reads: this.#reads, cpu: this.#cpu, telRead: this.#telRead, telCalls: this.#telCalls,
			queue: this.queue, disks: this.disks, rx: this.#rx, done: this.#done, input: this.#input,
			prng: Object.fromEntries(Object.keys(this.#prng).sort().map((k) => [k, this.#prng[k]!.state()])), seed: this.seed,
			native: this.#native.state(), time: this.#time(), faults: Object.keys(this.#faults).length ? this.#faults : null, name: this.name, boot: this.#boot,
		};
	}
	#capture(freeMap: number, freeBits: number): Snapshot {
		const n = this.u8.length / PAGE, idx: number[] = [];
		const free = freeBits ? this.u8.subarray(freeMap, freeMap + Math.ceil(freeBits / 8)) : null;
		for (let p = 0; p < n; p++) {
			if (free && p < freeBits && free[p >> 3]! & (1 << (p & 7))) continue;
			if (!this.#hash.zero(p * PAGE)) idx.push(p);
		}
		const pages = Uint32Array.from(idx), data = new Uint8Array(pages.length * PAGE);
		for (let i = 0; i < pages.length; i++) data.set(this.u8.subarray(pages[i]! * PAGE, (pages[i]! + 1) * PAGE), i * PAGE);
		const s = this.#hostState();
		const host: HostState = { ...s, queue: s.queue.clone(), disks: s.disks.map((d) => d.clone()), rx: [...s.rx], done: [...s.done], input: [...s.input] };
		const snap: Snapshot = { version: SNAPSHOT, banner: this.banner, memoryBytes: this.u8.length, pages, data, host, digest: "" };
		snap.digest = snapshotDigest(snap);
		return snap;
	}

	// ---- imports -----------------------------------------------------------------------------------------------------------

	/** `n` bytes at `p` that the guest speaks of: `p`, if it has them. */
	#span(p: number, n: number): number {
		if (!(p >= 0 && n >= 0 && p + n <= this.u8.length)) throw new GuestFault(`${n} bytes at ${p}, of ${this.u8.length}`);
		return p;
	}
	#cstr(p: number): string {
		let e = p;
		while (this.u8[e]) e++;
		return new TextDecoder().decode(this.u8.slice(p, e)).trim();
	}
	/** struct kw_cpu, by its pointer to the interrupt word: the only 64-byte-aligned static object with that at offset 16. */
	#findCpu(): void {
		const end = Number(this.ex._end.value), hits: number[] = [];
		for (let p = 64; p < end; p += 64)
			if (this.dv.getUint32(p + 16, true) === this.#irq && !this.dv.getUint32(p + 20, true) && !this.dv.getUint32(p, true) && this.dv.getUint32(p + 8, true) && this.dv.getUint32(p + 8, true) % PAGE === 0) hits.push(p);
		if (hits.length !== 1) throw new Error(`struct kw_cpu: ${hits.length} candidates`);
		const before = this.vtime;
		this.#cpu = hits[0]!;
		this.#skew += before - this.vtime;
	}
	#iov(iovs: number, n: number): [number, number][] {
		this.#span(iovs, 8 * n);
		return Array.from({ length: n }, (_, i) => { const p = this.dv.getUint32(iovs + 8 * i, true), l = this.dv.getUint32(iovs + 8 * i + 4, true); return [this.#span(p, l), l]; });
	}

	/** Idle. Time moves straight to whatever comes first. */
	#idle(inp: number, out: number, nsubs: number, nevents: number): number | Promise<number> {
		const dv = this.dv;
		this.#span(inp, 48 * nsubs); this.#span(out, 64); this.#span(nevents, 4);
		let deadline = Infinity, stdin = -1, clock = -1;
		const t0 = this.vtime;
		for (let i = 0; i < nsubs; i++) {
			const b = inp + 48 * i;
			if (dv.getUint8(b + 8) === 0) {
				deadline = t0 + dv.getUint32(b + 24, true) + dv.getUint32(b + 28, true) * 4294967296;
				clock = b;
			} else stdin = b;
		}
		const answer = (withClock: boolean): number => {
			let n = 0;
			const ev = (sub: number, type: number, nbytes: number): void => {
				const p = out + 32 * n++;
				this.u8.copyWithin(p, sub, sub + 8);
				this.u8.fill(0, p + 8, p + 32);
				this.u8[p + 10] = type;
				dv.setUint32(p + 16, nbytes, true);
			};
			if (withClock) ev(clock, 0, 0);
			if (stdin >= 0 && this.#input.length) ev(stdin, 1, this.#input.reduce((s, c) => s + c.length, 0));
			dv.setUint32(nevents, n, true);
			this.#moment(this.vtime);
			// Only on the way out: written at a stop of the caller's, it would show in guest memory where that was.
			this.#arm();
			return E.SUCCESS;
		};
		if (deadline <= t0) return answer(true);
		this.stats.idles++;
		const step = (): number | Promise<number> => {
			for (;;) {
				this.#fire();
				if (this.exit) return this.#never();
				if (this.#input.length || dv.getUint32(this.#irq, true)) {
					this.#ev(EV.idle, this.vtime - t0, 0);
					this.stats.idleNs += this.vtime - t0;
					return answer(false);
				}
				const next = Math.min(deadline, this.queue.top);
				if (this.queue.top === Infinity && deadline - this.vtime >= this.#quiet) return this.#holdIdle("quiescent", deadline).then(step);
				if (this.#named && this.#pauseAt <= this.vtime && this.vtime === this.#lastT) this.#pauseAt = this.vtime + 1;
				if (this.#pauseAt <= next) {
					if (this.#pauseAt === Infinity) return this.#holdIdle("quiescent", deadline).then(step);
					if (this.#pauseAt > this.vtime) this.#skew += this.#pauseAt - this.vtime;
					return this.#holdIdle(this.#pauseAt < 0 ? "console" : "time", deadline).then(step);
				}
				this.#skew += Math.max(0, next - this.vtime);
				if (this.vtime >= deadline) {
					this.#fire();
					if (this.exit) return this.#never();
					this.#ev(EV.idle, this.vtime - t0, 1);
					this.stats.idleNs += this.vtime - t0;
					return answer(true);
				}
			}
		};
		return step();
	}

	#submit(req: number): number {
		const dv = this.dv;
		this.#span(req, 32);
		const dev = dv.getUint32(req, true), op = dv.getUint32(req + 4, true);
		const off = (dv.getUint32(req + 8, true) + dv.getUint32(req + 12, true) * 4294967296) * 512;
		const bytes = dv.getUint32(req + 16, true) + dv.getUint32(req + 20, true) * 4294967296;
		const nseg = dv.getUint32(req + 24, true);
		const d = this.disks[dev], f = this.#faults.disk ?? {}, r = this.prng(`disk${dev}`);
		if (!d) return -19;
		if (op > 2) return -95;
		if (op === 1 && d.readOnly) return -30;
		const e: Record<string, unknown> = { p: req, dev, op, off, bytes, status: 0 };
		let h = 0;
		if (op < 2) {
			if (off + bytes > d.size) return -5;
			const segs: [number, number][] = [];
			this.#span(req + 32, 16 * nseg);
			for (let i = 0; i < nseg; i++) { const l = dv.getUint32(req + 40 + 16 * i, true); segs.push([this.#span(dv.getUint32(req + 32 + 16 * i, true), l), l]); }
			if (segs.reduce((n, [, l]) => n + l, 0) !== bytes) throw new GuestFault(`a block request of ${bytes} bytes with segments of others`);
			if (op === 0) e.segs = segs;
			else {
				const data = new Uint8Array(bytes);
				let o = 0;
				for (const [a, l] of segs) { data.set(this.u8.subarray(a, a + l), o); o += l; }
				e.data = data;
				h = hashBytes(data);
			}
		} else e.upto = d.seq;
		let ns = (op === 0 ? f.readNs ?? 60_000 : op === 1 ? f.writeNs ?? 40_000 : f.flushNs ?? 400_000) + r.below(f.jitterNs ?? 20_000);
		if (f.slowPpm && r.chance(f.slowPpm)) ns += r.below(f.slowNs ?? 50_000_000);
		if (f.eioPpm && r.chance(f.eioPpm)) e.status = -5;
		if (this.opts.plant?.kind === "blk" && this.#nth("blk") === this.opts.plant.n) { ns += this.opts.plant.ns ?? 1; this.plantFired = true; }
		this.#ev(EV.blkSubmit, op + 4 * dev + 64 * (off / 512), h);
		this.#device({ what: "submit", t: this.vtime, id: req, disk: dev, op: OPS[op]!, offset: off, bytes, data: e.data as Uint8Array | undefined, due: this.vtime + ns });
		this.#push(this.vtime + ns, "blk", e);
		return 1;
	}

	#imports(): any {
		const m = this, plant = this.opts.plant;
		const S = (f: (...a: any[]) => any): any => new (WebAssembly as any).Suspending(f);
		const initrd = this.#initrd, args = [enc.encode("vmlinux\0"), enc.encode(`${this.#boot.cmdline}\0`)];

		const wasi = {
			args_sizes_get(argc: number, size: number): number {
				m.dv.setUint32(argc, args.length, true);
				m.dv.setUint32(size, args[0]!.length + args[1]!.length, true);
				return 0;
			},
			args_get(argv: number, buf: number): number {
				args.forEach((a, i) => { m.dv.setUint32(argv + 4 * i, buf, true); m.u8.set(a, buf); buf += a.length; });
				return 0;
			},
			// The kernel's clocksource, scheduler clock and timer. Also where it looks for interrupts after each slice.
			clock_time_get: S((id: number, _p: bigint, out: number) => {
				m.#reads++;
				m.#skew += m.#nsPerRead;
				if (plant?.kind === "clock" && m.#reads === plant.n) { m.#skew += plant.ns ?? 1; m.plantFired = true; }
				let t = m.vtime;
				// A plant of its own, not an event: it would show in the queue's digest whether it did anything or not.
				if (plant?.kind === "mem" && !m.plantFired && t >= plant.n) { m.u8[plant.addr ?? 0x100000]! ^= 1; m.plantFired = true; }
				if (m.queue.top <= t) { m.#fire(); if (m.exit) return m.#never(); t = m.vtime; }
				// A read moves time without instructions, so the next event is that much nearer in instructions. Without this, how late it came
				// depended on when the CPU last stopped, and so on whether the guest was being sampled.
				else m.#arm();
				if (id === 0) m.dv.setBigUint64(out, BigInt(m.#epochNs) + BigInt(t), true);
				else {
					m.dv.setUint32(out, t >>> 0, true);
					m.dv.setUint32(out + 4, Math.floor(t / 4294967296), true);
				}
				const over = m.#over(t);
				if (over) return m.#hold(over).then(() => 0);
				return 0;
			}),
			random_get(buf: number, len: number): number {
				const b = m.u8.subarray(m.#span(buf, len), buf + len);
				m.prng("entropy").fill(b);
				if (plant?.kind === "rand" && m.#nth("rand") === plant.n) { b[0]! ^= 1; m.plantFired = true; }
				m.#ev(EV.random, len, hashBytes(b));
				return 0;
			},
			fd_write(fd: number, iovs: number, n: number, nw: number): number {
				if (fd !== 1 && fd !== 2) return E.BADF;
				let total = 0;
				for (const [p, l] of m.#iov(iovs, n)) {
					const b = m.u8.slice(p, p + l);
					total += l;
					if (fd === 2) { m.#stderr += m.#errDecoder.decode(b, { stream: true }); continue; }
					const s = m.#decoder.decode(b, { stream: true });
					m.console += s;
					m.#ev(EV.conOut, l, hashBytes(b));
					m.#call(m.opts.onConsole, s, m.vtime);
				}
				if (m.#match?.test(m.console.slice(m.#matchFrom))) m.#pauseAt = -1;
				m.dv.setUint32(nw, total, true);
				return 0;
			},
			fd_read(fd: number, iovs: number, n: number, nr: number): number {
				let total = 0;
				if (fd === 0) {
					for (const [p, l] of m.#iov(iovs, n))
						for (let got = 0; got < l && m.#input.length;) {
							const c = m.#input[0]!, k = Math.min(l - got, c.length);
							m.u8.set(c.subarray(0, k), p + got);
							got += k; total += k;
							if (k === c.length) m.#input.shift(); else m.#input[0] = c.subarray(k);
						}
					if (!total) return E.AGAIN;
				} else {
					const f = m.#files.get(fd);
					if (!f) return E.BADF;
					for (const [p, l] of m.#iov(iovs, n)) {
						const k = Math.min(l, f.data.length - f.pos);
						m.u8.set(f.data.subarray(f.pos, f.pos + k), p);
						f.pos += k; total += k;
					}
				}
				m.dv.setUint32(nr, total, true);
				return 0;
			},
			fd_close: (fd: number): number => (m.#files.delete(fd) ? 0 : E.BADF),
			fd_filestat_get(fd: number, buf: number): number {
				const f = m.#files.get(fd);
				if (!f && fd > 3) return E.BADF;
				m.u8.fill(0, buf, buf + 64);
				m.u8[buf + 16] = f ? 4 : fd === 3 ? 3 : 2;
				m.dv.setUint32(buf + 24, 1, true);
				if (f) m.dv.setUint32(buf + 32, f.data.length, true);
				return 0;
			},
			fd_prestat_get(fd: number, buf: number): number {
				if (fd !== 3) return E.BADF;
				m.dv.setUint32(buf, 0, true);
				m.dv.setUint32(buf + 4, 1, true);
				return 0;
			},
			path_open(dir: number, _f: number, path: number, len: number, _o: number, _b: bigint, _i: bigint, _g: number, out: number): number {
				if (dir !== 3) return E.BADF;
				if (new TextDecoder().decode(m.u8.slice(path, path + len)).replace(/^(\.?\/)+/, "") !== "initrd") return E.NOENT;
				m.#files.set(4, { data: initrd, pos: 0 });
				m.dv.setUint32(out, 4, true);
				return 0;
			},
			poll_oneoff: S((i: number, o: number, n: number, ne: number) => m.#idle(i, o, n, ne)),
			// "Let the host run": the host has nothing to run.
			sched_yield(): number { m.#ev(EV.yield, 0, 0); return 0; },
			proc_exit: S((code: number) => {
				if (code === 253) m.#end("panic", code, m.#stderr.trim());
				else m.#end("halt", code, "");
				return m.#never();
			}),
		};

		const slack = this.image.exact ? 0 : 64 * this.#nsPerInsn;
		const absent32 = (): number => -19, absent64 = (): bigint => -19n;
		const unkernel: Record<string, unknown> = {
			wasm_switch_to: S((prev: bigint, next: bigint, isNew: number, prevDead: number) => {
				if (m.exit) return new Promise(() => {});
				m.#ev(EV.switch, Number(prev), Number(next));
				const parked = prevDead ? Promise.reject(DROPPED) : new Promise<bigint>((ok, no) => m.#stacks.set(prev, { ok, no }));
				const s = m.#stacks.get(next);
				m.#stacks.delete(next);
				if (isNew) {
					s?.no(DROPPED);
					queueMicrotask(() => m.#retFromFork(prev, next).then(() => m.#end("trap", 255, "a task returned"), (e: unknown) => m.#trap(e)));
				} else if (s) s.ok(prev);
				else m.#end("trap", 255, `switch to unknown task ${next.toString(16)}`);
				return parked;
			}),
			wasm_snapshot_point: S((result: number, blocker: bigint, freeMap: bigint, freeBits: bigint) => {
				const w = m.#wantSnapshot;
				m.#wantSnapshot = null;
				if (!w) return 0; // not asked for by this host (a plant, or /proc/kwpark)
				if (result) {
					w(new SnapshotRefused(`snapshot: errno ${-result}: ${m.#cstr(Number(blocker))} did not park`));
					return m.#hold("snapshot").then(() => 0);
				}
				const why = m.#native.refuses();
				if (why) { w(new SnapshotRefused(`snapshot: ${why}`)); return m.#hold("snapshot").then(() => 0); }
				m.#ev(EV.snapshot, 0, 0);
				w(m.#capture(Number(freeMap), Number(freeBits)));
				return m.#hold("snapshot").then(() => 0);
			}),
			// The host's own stack would be written into guest memory here.
			wasm_dump_stacktrace(buf: bigint, max: bigint): void { if (max > 0n) m.u8[Number(buf)] = 0; },
			// The time of a telemetry record. Not a clock read: it doesn't move time. Called at the instruction where kwtel
			// stopped the CPU (#arm), so events are due here at their exact instruction. A kernel without `exact` stops at the
			// start of the decoded block (at most 64 instructions) that the instruction is in; time is rounded up over that gap.
			wasm_tel_clock: S(() => {
				if (!m.#cpu) m.#findCpu();
				m.#telCalls++;
				let t = m.vtime;
				const top = Math.min(m.queue.top, m.#mark);
				if (top <= t + slack) {
					if (top > t) { m.#skew += top - t; t = top; }
					m.stats.exactStops++;
					m.#fire();
					if (m.exit) return m.#never();
				} else if (top !== Infinity) m.#arm();
				if (((m.#telHead() - m.#telRead) >>> 0) > 65536) m.#telDrain();
				t = m.vtime;
				const over = m.#over(t);
				if (over) return m.#hold(over).then(() => BigInt(t));
				return BigInt(t);
			}),

			wasm_driver_block_info(dev: number, info: bigint): number {
				if (!m.#cpu) m.#findCpu();
				const d = m.disks[dev], p = Number(info);
				if (!d) return -19;
				m.dv.setBigUint64(p, BigInt(d.size), true);
				m.dv.setUint32(p + 8, 2 | (d.readOnly ? 1 : 0), true);
				m.dv.setUint32(p + 12, 512, true);
				return 0;
			},
			wasm_driver_block_submit: (req: bigint): number => m.#submit(Number(req)),
			wasm_driver_block_reap: (): bigint => BigInt(m.#done.shift() ?? 0),

			wasm_driver_net_init(mac: bigint): bigint {
				if (!m.opts.net) return -1n;
				m.u8.set(m.opts.net.mac, Number(mac));
				return 0n;
			},
			wasm_driver_net_send(buf: bigint, len: bigint): bigint {
				const f = m.u8.slice(m.#span(Number(buf), Number(len)), Number(buf) + Number(len));
				m.#ev(EV.netTx, f.length, hashBytes(f));
				m.#call(m.opts.net?.send.bind(m.opts.net), f, m.vtime);
				return len;
			},
			wasm_driver_net_rx_len: (): bigint => BigInt(m.#rx[0]?.length ?? 0),
			wasm_driver_net_recv(buf: bigint, max: bigint): bigint {
				const f = m.#rx.shift();
				if (!f) return 0n;
				if (buf) { const part = f.subarray(0, Number(max)); m.u8.set(part, m.#span(Number(buf), part.length)); }
				return BigInt(f.length);
			},
			wasm_driver_console_size: (): number => 0,

			// No such device: the kernel registers no driver and calls nothing else of it.
			wasm_driver_fb_init: absent64, wasm_driver_input_init: absent64, wasm_driver_sound_init: absent64, wasm_driver_camera_init: absent64,
			wasm_driver_serial_init: absent32, wasm_driver_usb_init: absent32, wasm_driver_bt_init: absent32, wasm_driver_vsock_init: absent32, wasm_driver_shm_init: absent32,
			wasm_driver_virtio_init: (): number => 0,
			...this.#native.imports(),
			...this.#jit.imports(),
			...NO_OBSERVER,
		};
		const imports: any = { env: { memory: this.memory }, unkernel, wasi_snapshot_preview1: wasi };
		// Anything else can't be reached. If that is ever wrong, the machine ends here, loudly, rather than run with a leak.
		for (const i of WebAssembly.Module.imports(this.image.kernel))
			if (i.kind === "function" && !(i.name in imports[i.module])) imports[i.module][i.name] = () => { throw new Error(`the kernel called ${i.module}.${i.name}, which this host leaves out`); };
		return imports;
	}
}

export function hostDigest(s: HostState): string {
	const h = new Hash64(2).num(s.skew).num(s.icount).num(s.reads).num(s.telRead).num(s.telCalls).num(s.cpu).str(s.seed).str(canon([s.prng, s.done, s.time, s.faults, s.name, s.boot]));
	h.num(s.queue.seq).num(s.queue.h.length).num(s.disks.length).num(s.rx.length).num(s.input.length);
	for (const e of s.queue.sorted()) hashEvent(h, e);
	for (const d of s.disks) h.str(d.digest());
	for (const f of [...s.rx, ...s.input]) h.bytes(f);
	if (s.sentAt !== undefined) h.num(s.sentAt);
	if (s.native) h.str(canon([s.native.next, s.native.roles.map(([k]) => k), s.native.tasks.map((t) => [t.id, t.pid, t.parent, t.program, t.nr, t.since, t.log.length, t.open.length, t.memory])]));
	return h.hex();
}
function hashEvent(h: Hash64, e: HostEvent): void {
	for (const k of Object.keys(e).sort()) {
		const v = e[k];
		h.str(k);
		if (v instanceof Uint8Array) h.bytes(v); else h.str(JSON.stringify(v));
	}
}
export function snapshotDigest(s: Snapshot): string {
	const h = new Hash64(3).num(s.version).str(s.banner).num(s.memoryBytes).bytes(new Uint8Array(s.pages.buffer, s.pages.byteOffset, s.pages.byteLength));
	(s.data instanceof Uint8Array ? h.bytes(s.data) : paged(h, s.data)).str(hostDigest(s.host));
	if (s.panic !== undefined) h.str(s.panic);
	return (s.cpu ? h.bytes(s.cpu.subarray(0, s.mark)) : h).hex();
}
/** As h.bytes() of all of them, whole pages, 1 MiB at a time. */
function paged(h: Hash64, d: Paged): Hash64 {
	if (d.length % PAGE) throw new Error(`the snapshot's memory isn't whole pages: ${d.length} bytes`);
	const part = new Uint8Array(1 << 20), words = new Int32Array(part.buffer);
	for (let o = 0; o < d.length; o += part.length) {
		const n = Math.min(part.length, d.length - o);
		d.read(o, part.subarray(0, n));
		for (let i = 0; i < n >> 2; i++) h.u32(words[i]!);
	}
	return h.u32(0).u32(d.length);
}

const vt = (t: number): number => { if (!Number.isSafeInteger(t)) throw new RangeError(`virtual time ${t} is not an integer below 2^53`); return t; };
function fpEnv(): void {
	const f = new Float64Array([5e-324, 1, 1.1102230246251565e-16, 2.2250738585072014e-308, 0.5]);
	if (f[0]! * f[1]! === 0 || f[3]! * f[4]! === 0 || f[1]! + f[2]! !== 1 || -f[1]! - f[2]! !== -1) throw new Error("this thread's floating-point environment is not IEEE 754's default (a native addon built with -ffast-math?)");
}

// SPDX-License-Identifier: MIT
// One machine that runs an unmodified kernel, in the place of machine.ts.
//
// The computer is a WebAssembly module of its own (engine/multi-os/machine): one arm64 processor, memory, an interrupt controller, a clock and a
// console. It imports nothing. Its disks and its network card are served from here: the guest asks, the module returns from run(), and what a request
// takes, whether it fails and what a disk has kept when the power goes is decided by the same code as for the other kernel (disk.ts, util.ts). So is
// everything around a machine: worlds, links, seeds.
//
// Time is the count of instructions, the kernel's included, and one of them is a nanosecond. While the guest waits, the clock goes straight to the next
// event. A run can stop between any two instructions and goes on as if it hadn't, and so can a snapshot be taken: no program notices.
import { Disk, type DiskSpec, checkDisks, disksOf } from "./disk.ts";
import { type Digest, type Exit, type Faults, HostFailure, type HostState, type Image, type MachineOptions, type PowerMode, SNAPSHOT, type Snapshot, type Stop, hostDigest, snapshotDigest } from "./machine.ts";
import { EventQueue, Hash64, Prng, canon, contentId, copyOf, forkSeed } from "./util.ts";

/** What a machine with a kernel of its own starts from. It takes the place of Image.kernel. */
export interface Whole {
	/** "linux", "freebsd", and its name as people know it. */ os: string; name: string;
	/** The computer: machine.wasm, compiled. */ machine: any;
	/** The kernel's file as it was published, and which one it is. */ kernel: Uint8Array;
	/** For the kernel's command line, or its environment. */ args: string[];
	/** What the computer has, if this kernel is to be told in another way than by deviceTree(). */ dtb?: Uint8Array;
	/** An archive that it unpacks at the start (Linux). */ initrd?: Uint8Array;
	/** Disks that belong to the machine and not to the user, in front of the others: each start has them as they are here. */
	own?: DiskSpec[];
	/** How fast it takes what is typed. */ uart?: { burst: number; gap: number };
	/** Kernel functions, by the names that this file and the observer use. */ hooks: Record<string, string>;
	/** Written to the kernel's memory once it panics, so that it says why: address and 32 bit value. */ onPanic?: [string, number];
	/** Where the kernel keeps what its random numbers come from. With a new seed that changes: the kernel itself would stir it only seconds or minutes later. */ pool?: Luck[];
}
/** So many bytes that get new values, at an address. With `through`, the address holds a pointer, and they are so many bytes behind what it points to. */
export interface Luck { at: string; bytes: number; through?: number }
/** What watches it from outside. It is called while the machine stands, between two instructions, and can only read. */
export interface Outsider {
	attach(m: WholeMachine): Promise<unknown>;
	/** What it wants to be called for. */
	readonly wants: { calls: boolean; hooks: string[]; every?: number };
	/** A program has called the kernel. */ call(): void; /** The kernel goes back to a program. */ back(): void;
	/** A kernel function was entered, with these arguments. */ hook(name: string, args: bigint[]): void; /** Look where the program is. */ sample(): void;
}
/** A snapshot of such a machine: as the other, and the processor and the devices as bytes, of which the first `mark` say what it is. */
export interface WholeSnapshot extends Snapshot { cpu: Uint8Array; mark: number; /** What its kernel has said since it began to panic. */ panic?: string }

const PAUSE = { call: 1, back: 2, hook: 4, sample: 8, line: 16, device: 32 } as const;
const BLOCK = 2, NET = 1, F = { flush: 9, segMax: 2, readOnly: 5, mac: 5, csum: 1, tso: 7, merge: 15, status: 16 } as const;
/** The longest frame: 64 KiB of IP, which the guest leaves to its card to cut. */
const FRAME = 14 + 65535;
/**
 * The card sends 64 bytes a nanosecond and holds this many bytes that wait for that. It drops what doesn't fit. A kernel's own network code doesn't get near it. Without a
 * limit, a driver that offers the same frame again and again would fill the memory of the computer that all this runs on.
 */
const RATE = 64, HOLDS = 2 ** 26;
const PAGE = 4096, OPS = ["read", "write", "flush"] as const;
/** Events that come from outside the machine, so that losing its power doesn't undo them. */
const OUTSIDE = new Set(["net", "con", "jump", "power"]);
const enc = new TextEncoder();
const vt = (t: number): number => { if (!Number.isSafeInteger(t)) throw new RangeError(`virtual time ${t} is not an integer below 2^53`); return t; };
/** The machine takes a seed of 64 bits. */
const seed64 = (s: string): bigint => BigInt(`0x${new Hash64(0x5eed).str(s).hex()}`);

export class WholeMachine {
	readonly opts: MachineOptions; readonly image: Image; readonly whole: Whole;
	seed: string; name: string;
	/** The module's exports. Another machine of the same size can have them once this one is over. */
	x: any;
	exit: Exit | null = null;
	off: { at: number; mode: PowerMode } | null = null;
	queue = new EventQueue();
	/** The user's disks. */ disks: Disk[]; #own: Disk[];
	#ram = 0; readonly #size: number;
	#prng: Record<string, Prng> = {}; #faults: Faults; readonly #boot: HostState["boot"]; readonly #epochNs: number;
	#before = 0; #pauseAt = Infinity; #busy = false; /** Something has reached it since it last ran, and may have woken it. */ #stirred = false; /** When its network card has sent all that it was given. */ #sentAt = 0; #failure: HostFailure | null = null; #panic: string | null = null; #decoder = new TextDecoder();
	#hooks = new Map<bigint, string>(); #watcher: Outsider | undefined; #hash: any; #every = 0n;
	#u8!: Uint8Array; #dv!: DataView;

	private constructor(opts: MachineOptions) {
		this.opts = opts; this.image = opts.image; this.whole = opts.image.whole!;
		this.seed = String(opts.seed); this.name = opts.name ?? "vm"; this.#faults = opts.faults ?? {};
		this.#size = (opts.image.memoryMiB ?? 256) * 2 ** 20; this.#epochNs = (opts.image.epoch ?? 1_800_000_000) * 1e9;
		if (opts.jit) throw new Error("jit: this machine has none");
		this.disks = disksOf(opts.image.disks, opts.image.hash);
		this.#own = ownDisks(this.whole, opts.image.hash);
		this.#boot = { kernel: opts.image.kernelId ?? "", exact: true, initrd: this.whole.initrd ? contentId(this.whole.initrd, opts.image.hash) : this.#own.map((d) => d.id).join(), cmdline: this.whole.args.join(" ") };
	}
	static async boot(opts: MachineOptions): Promise<WholeMachine> { return making(async () => { const m = new WholeMachine(opts); await m.#powerOn(); m.#armPreempt(); return m; }); }

	async #instantiate(reuse?: any): Promise<void> {
		this.x = reuse ?? ((await WebAssembly.instantiate(this.whole.machine, {})) as any).exports;
	}
	async #powerOn(reuse?: any): Promise<void> {
		await this.#instantiate(reuse);
		const x = this.x, w = this.whole, elf = w.kernel[0] === 0x7f && w.kernel[1] === 0x45;
		const put = (i: number, b: Uint8Array): void => { const p = x.input_buffer(i, b.length) >>> 0; new Uint8Array(x.memory.buffer, p, b.length).set(b); };
		const top = this.#size - 0x20_0000, at = w.initrd ? (top - w.initrd.length) & ~(PAGE - 1) : 0;
		put(0, w.kernel); put(1, w.dtb ?? deviceTree({ memory: this.#size, args: elf ? "" : w.args.join(" "), slots: elf ? 0 : this.#slots(), ...(w.initrd ? { initrd: [RAM + at, RAM + at + w.initrd.length] as [number, number] } : {}) })); put(2, new Uint8Array(0));
		put(3, elf ? enc.encode(`${w.args.join("\0")}\0\0`) : new Uint8Array(0)); put(4, new Uint8Array(0));
		x.boot(this.#size, seed64(`${this.seed}/${this.name}/entropy`));
		this.#look();
		if (w.initrd) this.#u8.set(w.initrd, this.#ram + at);
		for (const [i, d] of [...this.#own, ...this.disks].entries()) {
			const c = new Uint8Array(64), dv = new DataView(c.buffer);
			dv.setBigUint64(0, BigInt(d.size / 512), true); dv.setUint32(12, 126, true);
			this.#give(c); x.vio_add(i, BLOCK, BigInt(2 ** F.flush + 2 ** F.segMax + (d.readOnly ? 2 ** F.readOnly : 0)));
		}
		if (this.opts.net) { const c = new Uint8Array(16); c.set(this.opts.net.mac); c[6] = 1; this.#give(c); x.vio_add(this.#card(), NET, BigInt(2 ** F.mac + 2 ** F.csum + 2 ** F.tso + 2 ** F.merge + 2 ** F.status)); }
		x.epoch(Math.floor(this.#epochNs / 1e9));
		if (w.uart) x.uart(w.uart.burst, BigInt(w.uart.gap));
		await this.#watch();
	}
	#slots(): number { return this.#own.length + this.disks.length + (this.opts.net ? 1 : 0); }
	#card(): number { return this.#own.length + this.disks.length; }
	/** The views of the module's memory, which is another object after it has grown. */
	#look(): void { const b = this.x.memory.buffer; if (this.#u8?.buffer !== b) { this.#u8 = new Uint8Array(b); this.#dv = new DataView(b); } this.#ram = this.x.ram_ptr() >>> 0; }
	#give(b: Uint8Array): void { const p = this.x.give(b.length) >>> 0; new Uint8Array(this.x.memory.buffer, p, b.length).set(b); }
	async #watch(): Promise<void> {
		const o = this.opts.observer as unknown, w = (typeof o === "function" ? o() : o) as Outsider | undefined;
		this.#watcher = w;
		if (w) await w.attach(this);
		for (const n of new Set([...(w?.wants.hooks ?? []), ...(this.whole.hooks.panic ? ["panic"] : [])])) {
			if (!this.whole.hooks[n]) throw new Error(`this kernel has no hook ${n}`);
			const a = BigInt.asUintN(64, BigInt(this.whole.hooks[n]!)); this.#hooks.set(a, n); this.x.hook_add(BigInt.asIntN(64, a));
		}
		this.x.look(PAUSE.line | (w?.wants.calls ? PAUSE.call | PAUSE.back : 0));
		this.#every = BigInt(w?.wants.every ?? 0);
		this.#sampleFrom(this.x.user_count());
		this.#hash = ((await WebAssembly.instantiate(this.image.hash, { env: { memory: this.x.memory } })) as any).exports;
	}
	/**
	 * The next sample, at the n-th instruction of programs or after it. As trace/wasm/sampler.wat has it: one in every stretch of so many instructions, and
	 * which one follows from the number of the stretch alone. So a loop can't hide between two, and it doesn't matter when the watching began.
	 */
	#sampleFrom(n: bigint): void {
		const every = this.#every, u = (x: bigint): bigint => BigInt.asUintN(64, x);
		if (!every) return this.x.sample_at(0n);
		const place = (k: bigint): bigint => { let h = u((k + 1n) * 0x9e3779b97f4a7c15n); h = u((h ^ (h >> 30n)) * 0xbf58476d1ce4e5b9n); return k * every + (h ^ (h >> 31n)) % every; }, k = n / every, at = place(k);
		this.x.sample_at((at < n ? place(k + 1n) : at) || place(1n)); // 0 is never
	}

	// ---- what an observer reads -------------------------------------------------------------------------------------------------------

	/** Where x0 to x30, the program's stack pointer, the address at which it goes on, and its flags stand, 8 bytes each, at a call or a return. */
	get frame(): number { return this.x.frame_ptr() >>> 0; }
	get view(): DataView { if (this.#dv.buffer !== this.x.memory.buffer) this.#look(); return this.#dv; }
	get bytes(): Uint8Array { if (this.#u8.buffer !== this.x.memory.buffer) this.#look(); return this.#u8; }
	/** Where a virtual address is in the module's memory, by the tables that the processor uses now, or -1. */
	page(va: bigint): number { const o = this.x.whereis(BigInt.asIntN(64, va)); return o === -1 ? -1 : this.#ram + (o >>> 0); }
	/** 0 to 30: x0 to x30. 31: the stack pointer in use. 32: where it is. 33: 0 for a program, 1 for the kernel. 34: a program's stack pointer. 37: TPIDR_EL1. */
	reg(i: number): bigint { return BigInt.asUintN(64, this.x.reg(i)); }
	/** 8 bytes of memory, 0 if they aren't there. */
	u64(va: bigint): bigint { const p = this.page(va); return p < 0 || (va & 4095n) > 4088n ? 0n : this.view.getBigUint64(p, true); }
	u32(va: bigint): number { const p = this.page(va); return p < 0 ? 0 : this.view.getUint32(p, true); }
	text(va: bigint, most = 4096): string {
		const out: number[] = [];
		while (out.length < most) { const p = this.page(va); if (p < 0) break; const n = PAGE - Number(va & 4095n), b = this.bytes.subarray(p, p + n), end = b.indexOf(0); out.push(...(end < 0 ? b : b.subarray(0, end))); if (end >= 0) break; va += BigInt(n); }
		return new TextDecoder().decode(Uint8Array.from(out));
	}

	// ---- time, and what the caller does -----------------------------------------------------------------------------------------------

	get icount(): number { return this.x ? Number(this.x.icount()) : 0; }
	get vtime(): number { return this.x ? Number(this.x.vtime()) : 0; }
	get before(): number { return this.#before; }
	get nextActivity(): number { return this.exit ? Infinity : this.#stirred ? this.vtime : Math.max(this.vtime, Math.min(Number(BigInt.asUintN(64, this.x.next())), this.queue.top)); }
	/** The module that it runs in, for the next one. */
	get memory(): any { return this.x; }

	prng(name: string): Prng { return (this.#prng[name] ??= new Prng(this.seed, `${this.name}/${name}`)); }
	reseed(seed: string | number): void {
		this.seed = forkSeed(this.seed, seed, this.vtime); this.#prng = {};
		this.x.reseed(BigInt.asIntN(64, seed64(`${this.seed}/${this.name}/entropy`)));
		this.queue.h = this.queue.sorted().filter((e) => e.kind !== "preempt"); this.#armPreempt();
		const r = this.prng("pool");
		for (const l of this.whole.pool ?? []) {
			const at = BigInt(l.at), p = this.page(l.through === undefined ? at : this.u64(at) + BigInt(l.through));
			for (let i = 0; i < l.bytes; i++) { const x = r.u32() & 255; if (p >= 0) this.bytes[p + i]! ^= x; } // if not, it is so early that the kernel hasn't drawn anything
		}
	}
	#armPreempt(): void { const p = this.#faults.preempt; if (p) this.queue.push(this.vtime + 1 + this.prng("preempt").below(2 * p.everyNs), "preempt"); }

	schedule(at: number, kind: string, data: Record<string, unknown> = {}): void { this.queue.push(vt(at), kind, data); }
	input(data: string | Uint8Array, at = this.vtime): void { this.schedule(at, "con", { data: typeof data === "string" ? enc.encode(data) : copyOf(data) }); }
	receive(frame: Uint8Array, at: number): void { this.schedule(at, "net", { data: copyOf(frame) }); }
	jump(ns: number, at = this.vtime): void { vt(ns); this.schedule(at, "jump", { ns }); }
	powerCut(at = this.vtime, mode: PowerMode = "torn"): void { this.schedule(at, "power", { mode }); }
	/** From a callback: run() returns as soon as it can. */
	stopSoon(): void { this.#pauseAt = 0; }

	/** Runs until vtime `until`, to the instruction. The other settings of Machine.run() have no meaning here: every stop is exact and leaves no trace. */
	async run(o: { until?: number; exact?: boolean; named?: boolean } = {}): Promise<Stop> {
		if (this.#failure) throw this.#failure;
		if (this.exit) return "exit";
		if (this.#busy) throw new Error("already running");
		this.#busy = true; this.#pauseAt = o.until ?? Infinity;
		try { return this.#go(); } catch (e) {
			// What the guest did wrong arrives as a RuntimeError of the engine: the module met something that no computer has.
			if (e instanceof (WebAssembly as any).RuntimeError) { this.exit = { kind: "trap", code: 254, message: String((e as Error).stack ?? e) }; return "exit"; }
			this.exit = { kind: "host", code: 254, message: String((e as Error)?.stack ?? e) };
			throw (this.#failure = new HostFailure(e));
		} finally { this.#busy = false; }
	}
	#go(): Stop {
		const x = this.x;
		for (;;) {
			for (let now = this.vtime; this.queue.top <= now && !this.exit; now = this.vtime) this.#deliver(this.queue.pop()!, now);
			if (this.exit) return "exit";
			const now = this.vtime;
			if (now >= this.#pauseAt) return "time";
			this.#before = now; this.#stirred = false;
			const next = Math.min(this.#pauseAt, this.queue.top, 2 ** 53 - 1), ended = x.run(BigInt(next)) === 1, why = x.pause();
			if (why) this.#paused(why);
			if (ended) { this.#say(); this.#ended(); return "exit"; }
			if (next === 2 ** 53 - 1 && !why && this.vtime >= next) throw new Error("nothing can ever happen here again");
		}
	}
	#paused(why: number): void {
		const w = this.#watcher;
		if (why & PAUSE.hook) {
			const p = this.x.hook_ptr() >>> 0, v = this.view, name = this.#hooks.get(v.getBigUint64(p, true))!, a = Array.from({ length: 8 }, (_, i) => v.getBigUint64(p + 8 + 8 * i, true));
			if (name === "panic") { if (this.#panic === null) { this.#say(); const rest = this.#decoder.decode(); if (rest) this.opts.onConsole?.(rest, this.vtime); this.#panic = ""; const at = this.whole.onPanic; if (at) { const q = this.page(BigInt(at[0])); if (q >= 0) this.view.setUint32(q, at[1], true); } } }
			if (w?.wants.hooks.includes(name)) w.hook(name, a);
		}
		if (why & PAUSE.call) w!.call();
		if (why & PAUSE.back) w!.back();
		if (why & PAUSE.sample) { w!.sample(); this.#sampleFrom(this.x.user_count() + 1n); }
		if (why & PAUSE.line) this.#say();
		if (why & PAUSE.device) this.#serve();
	}
	/** What the guest has printed since the last time. */
	#say(): void {
		const n = this.x.console_len(); if (!n) return;
		const p = this.x.console_ptr() >>> 0, s = this.#decoder.decode(this.bytes.slice(p, p + n), { stream: true }); this.x.console_clear();
		if (this.#panic === null) this.opts.onConsole?.(s, this.vtime); else this.#panic += s;
	}
	#ended(): void {
		const p = this.x.why_ptr() >>> 0, why = new TextDecoder().decode(this.bytes.slice(p, p + this.x.why_len()));
		if (this.#panic !== null) { const t = this.#panic.replace(/\r/g, ""), m = /^(?:.*Kernel panic - not syncing: |panic: )(.*)$/m.exec(t); this.exit = { kind: "panic", code: 253, message: `${m ? `${m[1]}\n` : ""}${t.trim()}` }; }
		else this.exit = why === "power off" ? { kind: "halt", code: 0, message: "" } : { kind: "trap", code: 254, message: why };
	}

	// ---- the devices ------------------------------------------------------------------------------------------------------------------

	#serve(): void {
		const x = this.x, v = this.view, big = (p: number, n: number): number[] => Array.from({ length: n }, (_, i) => Number(v.getBigUint64(p + 8 * i, true)));
		const asked = big(x.vio_asked_ptr() >>> 0, x.vio_asked_len()), left = big(x.vio_left_ptr() >>> 0, x.vio_left_len()), frames: [Uint8Array, number][] = [];
		for (let i = 0, at = x.vio_sent_ptr() >>> 0; i < left.length; i += 3) { const n = left[i + 2]!; if (n >= 14 && n <= FRAME) frames.push([this.bytes.slice(at, at + n), left[i + 1]!]); at += n; } // no card sends anything shorter or longer
		x.vio_clear();
		for (const [f, t] of frames) {
			const from = Math.max(this.#sentAt, t), ends = from + Math.ceil(f.length / RATE);
			if (ends - t > HOLDS / RATE) continue;
			this.#sentAt = ends; this.opts.net!.send(f, t);
		}
		for (let i = 0; i < asked.length;) {
			const [slot, epoch, kind, head, sector, bytes, statusAt, n] = asked.slice(i, i + 8) as unknown as [number, number, number, number, number, number, number, number], segs: [number, number][] = [];
			for (let k = 0; k < n; k++) segs.push([asked[i + 8 + 2 * k]!, asked[i + 9 + 2 * k]!]);
			i += 8 + 2 * n;
			this.#request({ slot, epoch, kind, head, off: sector * 512, bytes, statusAt, segs });
		}
	}
	#request(q: { slot: number; epoch: number; kind: number; head: number; off: number; bytes: number; statusAt: number; segs: [number, number][] }): void {
		const mine = q.slot < this.#own.length, dev = q.slot - this.#own.length, d = mine ? this.#own[q.slot]! : this.disks[dev]!, op: number = q.kind === 0 ? 0 : q.kind === 1 ? 1 : q.kind === 4 ? 2 : -1, now = this.vtime;
		const id = q.slot * 65536 + q.head, e: Record<string, unknown> = { slot: q.slot, epoch: q.epoch, head: q.head, statusAt: q.statusAt, op, off: q.off, bytes: q.bytes, status: 0 };
		// What a disk is asked besides: its name (8). Anything else isn't known.
		if (op < 0) { const [to, n] = q.kind === 8 && q.segs[0] ? [q.segs[0][0], Math.min(20, q.segs[0][1])] : [0, 0]; this.bytes.fill(0, this.#ram + to, this.#ram + to + n); this.x.vio_answer(q.slot, q.epoch, q.head, q.statusAt, n, q.kind === 8 ? 0 : 2); return; }
		if (op < 2 && (q.off + q.bytes > d.size || (op === 1 && d.readOnly))) { this.x.vio_answer(q.slot, q.epoch, q.head, q.statusAt, 0, 1); return; }
		// The data of a write is copied here. A driver that names the same memory again and again, which no real one does, gets an error once more is under way than it has memory.
		if (op === 1 && this.queue.h.reduce((n, x) => n + (x.kind === "blk" && x.op === 1 ? x.bytes as number : 0), q.bytes) > this.#size) { this.x.vio_answer(q.slot, q.epoch, q.head, q.statusAt, 0, 1); return; }
		if (op === 0) e.segs = q.segs;
		else if (op === 1) { const data = new Uint8Array(q.bytes); let o = 0; for (const [a, l] of q.segs) { data.set(this.bytes.subarray(this.#ram + a, this.#ram + a + l), o); o += l; } e.data = data; }
		else e.upto = d.seq;
		// Its own disks are as fast as they can be, and draw no luck: they stand for files that the other kernel has in memory.
		if (mine) { this.queue.push(now + 1000, "blk", e); return; }
		const f = this.#faults.disk ?? {}, r = this.prng(`disk${dev}`);
		let ns = (op === 0 ? f.readNs ?? 60_000 : op === 1 ? f.writeNs ?? 40_000 : f.flushNs ?? 400_000) + r.below(f.jitterNs ?? 20_000);
		if (f.slowPpm && r.chance(f.slowPpm)) ns += r.below(f.slowNs ?? 50_000_000);
		if (f.eioPpm && r.chance(f.eioPpm)) e.status = 1;
		this.opts.onDevice?.({ what: "submit", t: now, id, disk: dev, op: OPS[op]!, offset: q.off, bytes: q.bytes, data: e.data as Uint8Array | undefined, due: now + ns });
		this.queue.push(now + ns, "blk", e);
	}
	#deliver(e: { t: number; kind: string; [k: string]: unknown }, now: number): void {
		this.#stirred = true;
		switch (e.kind) {
			case "blk": {
				const slot = e.slot as number, mine = slot < this.#own.length, d = mine ? this.#own[slot]! : this.disks[slot - this.#own.length]!, op = e.op as number, status = e.status as number;
				if (!status && op === 1) d.write(e.off as number, e.data as Uint8Array); else if (!status && op === 2) d.flush(e.upto as number);
				// If the driver has reset the disk meanwhile, the answer is dropped, and nothing may be written to where the data was to go: that memory is somebody else's by now.
				// Whether it was taken shows in the byte for the status, so that one is written as something that it wasn't.
				const at = this.#ram + (e.statusAt as number), was = this.bytes[at]! ^ 255;
				this.x.vio_answer(slot, e.epoch, e.head, e.statusAt, !status && op === 0 ? e.bytes : 0, was);
				if (this.bytes[at] === was) {
					if (!status && op === 0) { const b = new Uint8Array(e.bytes as number); d.read(e.off as number, b); let o = 0; for (const [a, l] of e.segs as [number, number][]) { this.bytes.set(b.subarray(o, o + l), this.#ram + a); o += l; } }
					this.bytes[at] = status;
				}
				if (!mine) this.opts.onDevice?.({ what: "done", t: now, id: slot * 65536 + (e.head as number), disk: slot - this.#own.length, op: OPS[op]!, offset: e.off as number, bytes: e.bytes as number, error: status ? 5 : 0, unflushed: d.cache.length });
				break;
			}
			case "net": this.#give(e.data as Uint8Array); this.x.vio_receive(this.#card()); break;
			case "con": this.#give(e.data as Uint8Array); this.x.type_given(); break;
			case "jump": this.opts.onDevice?.({ what: "jump", t: now, ns: e.ns as number, fault: false }); this.x.skip(BigInt(e.ns as number)); break;
			case "preempt": {
				const p = this.#faults.preempt!, r = this.prng("preempt"), ns = 1 + r.below(p.maxNs ?? 8_000_000);
				this.opts.onDevice?.({ what: "jump", t: now, ns, fault: true }); this.x.skip(BigInt(ns));
				this.queue.push(now + ns + 1 + r.below(2 * p.everyNs), "preempt");
				break;
			}
			case "power": this.opts.onDevice?.({ what: "power", t: e.t, mode: e.mode as PowerMode }); this.off = { at: e.t, mode: e.mode as PowerMode }; this.exit = { kind: "off", code: 0, message: "power cut" }; break;
			default: throw new Error(`event ${e.kind}`);
		}
	}

	// ---- moments ----------------------------------------------------------------------------------------------------------------------

	/** See Machine.reboot(). */
	async reboot(at: number, mode: PowerMode): Promise<WholeMachine> {
		return making(async () => {
			const seed = `${this.seed}/${this.name}/boot@${at}`, m = new WholeMachine({ ...this.opts, memory: undefined, name: this.name, faults: this.#faults, seed });
			m.disks = this.disks.map((d, j) => d.powerLoss(`${seed}/wd${j}`, mode));
			await m.#powerOn();
			m.startAt(at);
			for (const { t, seq: _, kind, ...data } of this.queue.sorted()) if (OUTSIDE.has(kind) && (kind === "power" ? t > at : t >= at)) m.schedule(t, kind, data);
			return m;
		});
	}
	startAt(t: number): void { this.x.skip(BigInt(vt(t) - this.vtime)); this.queue.h = []; this.#armPreempt(); }

	#hostState(): HostState {
		return {
			skew: 0, icount: this.icount, reads: 0, cpu: 0, telRead: 0, telCalls: 0, queue: this.queue, disks: [...this.disks, ...this.#own], rx: [], done: [], input: [],
			prng: Object.fromEntries(Object.keys(this.#prng).sort().map((k) => [k, this.#prng[k]!.state()])), seed: this.seed,
			time: { nsPerInsn: 1, nsPerRead: 0, epochNs: this.#epochNs }, faults: Object.keys(this.#faults).length ? this.#faults : null, name: this.name, boot: this.#boot, ...(this.#sentAt > this.vtime ? { sentAt: this.#sentAt } : {}),
		};
	}
	#save(): { cpu: Uint8Array; mark: number } { const mark = this.x.save() >>> 0, p = this.x.take_ptr() >>> 0; return { cpu: this.bytes.slice(p, p + this.x.take_len()), mark }; }
	/** The machine as data. It doesn't notice: nothing in it is stopped for that. */
	async snapshot(): Promise<WholeSnapshot> {
		const { cpu, mark } = this.#save(), u8 = this.bytes, idx: number[] = [], n = this.#size / PAGE;
		for (let p = 0; p < n; p++) if (!this.#hash.zero(this.#ram + p * PAGE)) idx.push(p);
		const pages = Uint32Array.from(idx), data = new Uint8Array(pages.length * PAGE);
		for (let i = 0; i < pages.length; i++) data.set(u8.subarray(this.#ram + pages[i]! * PAGE, this.#ram + (pages[i]! + 1) * PAGE), i * PAGE);
		const s = this.#hostState();
		const snap: WholeSnapshot = { version: SNAPSHOT, banner: this.whole.name, memoryBytes: this.#size, pages, data, cpu, mark, ...(this.#panic === null ? {} : { panic: this.#panic }), host: { ...s, queue: s.queue.clone(), disks: s.disks.map((d) => d.clone()) }, digest: "" };
		snap.digest = snapshotDigest(snap);
		return snap;
	}
	static async restore(s: WholeSnapshot, opts: Omit<MachineOptions, "seed"> & { seed?: string | number }): Promise<WholeMachine> {
		return making(async () => {
			const h = s.host;
			if (s.version !== SNAPSHOT) throw new Error(`snapshot: version ${s.version}, this host takes ${SNAPSHOT}`);
			if (!s.cpu) throw new Error("the snapshot was taken of another kind of machine");
			const m = new WholeMachine({ ...opts, seed: h.seed, name: opts.name ?? h.name, faults: opts.faults ?? h.faults ?? undefined });
			for (const k of ["kernel", "initrd", "cmdline"] as const) if (m.#boot[k] !== h.boot[k]) throw new Error(`the snapshot was taken with another ${k}: ${h.boot[k]}, not ${m.#boot[k]}`);
			checkDisks(h.disks, [...m.disks, ...m.#own]);
			if (s.memoryBytes !== m.#size) throw new Error("the snapshot was taken of a machine with another size of memory");
			const reuse = opts.memory; // a machine that is over
			await m.#instantiate(reuse);
			m.#give(s.cpu); m.x.load(m.#size); m.#look();
			if (reuse) m.#u8.fill(0, m.#ram, m.#ram + m.#size);
			for (let i = 0; i < s.pages.length; i++) {
				const at = m.#ram + s.pages[i]! * PAGE;
				if (s.data instanceof Uint8Array) m.#u8.set(s.data.subarray(i * PAGE, (i + 1) * PAGE), at); else s.data.read(i * PAGE, m.#u8.subarray(at, at + PAGE));
			}
			const disks = h.disks.map((d) => d.clone()); m.disks = disks.slice(0, m.disks.length); m.#own = disks.slice(m.disks.length);
			m.queue = h.queue.clone(); m.#panic = s.panic ?? null; m.#sentAt = h.sentAt ?? 0;
			for (const [k, v] of Object.entries(h.prng)) m.#prng[k] = Prng.from(v);
			if (opts.seed !== undefined) m.reseed(opts.seed);
			else if (canon(m.#faults) !== canon(h.faults ?? {})) { m.queue.h = m.queue.sorted().filter((e) => e.kind !== "preempt"); m.#armPreempt(); }
			await m.#watch();
			return m;
		});
	}
	digest(): Digest {
		const { cpu, mark } = this.#save(), h = new Hash64(8).bytes(cpu.subarray(0, mark)).str(hostDigest(this.#hostState()));
		if (this.#panic !== null) h.str(this.#panic);
		return { mem: BigInt.asUintN(64, this.#hash.hash(this.#ram, this.#size, 0n)).toString(16).padStart(16, "0"), dev: h.hex(), trace: BigInt.asUintN(64, this.x.path()).toString(16).padStart(16, "0"), vtime: this.vtime, icount: this.icount, events: this.queue.seq };
	}
	dispose(): void { this.exit ??= { kind: "halt", code: 0, message: "disposed" }; this.x = this.#hash = null; this.#u8 = new Uint8Array(0); this.#dv = new DataView(new ArrayBuffer(0)); }
}
async function making<T>(f: () => Promise<T>): Promise<T> { try { return await f(); } catch (e) { throw e instanceof RangeError || e instanceof (WebAssembly as any).RuntimeError ? new HostFailure(e) : e; } }
/** The machine's own disks, as at every start. */
export const ownDisks = (w: Whole, hash: any): Disk[] => disksOf((w.own ?? []).map((o) => ({ ...o, cacheBytes: 0 })), hash);

// ---- the device tree -------------------------------------------------------------------------------------------------------------------

export const RAM = 0x4000_0000;
/** What the computer has, in the form in which an arm64 kernel is told (devicetree.org, version 17). `slots`: how many of the places for disks and cards are taken. */
export function deviceTree(o: { memory: number; args: string; slots: number; initrd?: [number, number] }): Uint8Array {
	const body: number[] = [], names: number[] = [], at = new Map<string, number>();
	const u32 = (l: number[], v: number): void => { l.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255); }, pad = (l: number[]): void => { while (l.length % 4) l.push(0); };
	const name = (s: string): number => { let p = at.get(s); if (p === undefined) { at.set(s, (p = names.length)); names.push(...enc.encode(s), 0); } return p; };
	type Value = string | string[] | number[] | true;
	const prop = (k: string, v: Value): void => { const b: number[] = []; if (v === true) {} else if (typeof v === "string") b.push(...enc.encode(v), 0); else if (typeof v[0] === "string") for (const s of v as string[]) b.push(...enc.encode(s), 0); else for (const n of v as number[]) u32(b, n); u32(body, 3); u32(body, b.length); u32(body, name(k)); body.push(...b); pad(body); };
	const node = (n: string, props: Record<string, Value>, inside: () => void = () => {}): void => { u32(body, 1); body.push(...enc.encode(n), 0); pad(body); for (const [k, v] of Object.entries(props)) prop(k, v); inside(); u32(body, 2); };
	const gic = 1, clk = 2;
	node("", { "#address-cells": [2], "#size-cells": [2], compatible: "linux,dummy-virt", "interrupt-parent": [gic] }, () => {
		node("chosen", { bootargs: o.args, "stdout-path": "/pl011@9000000", ...(o.initrd ? { "linux,initrd-start": [0, o.initrd[0]], "linux,initrd-end": [0, o.initrd[1]] } : {}) });
		node("memory@40000000", { device_type: "memory", reg: [0, RAM, 0, o.memory] });
		node("cpus", { "#address-cells": [1], "#size-cells": [0] }, () => node("cpu@0", { device_type: "cpu", compatible: "arm,cortex-a57", reg: [0] }));
		node("psci", { compatible: ["arm,psci-1.0", "arm,psci-0.2"], method: "hvc" });
		node("interrupt-controller@8000000", { compatible: "arm,cortex-a15-gic", "#interrupt-cells": [3], "interrupt-controller": true, reg: [0, 0x800_0000, 0, 0x1_0000, 0, 0x801_0000, 0, 0x1_0000], phandle: [gic] });
		node("timer", { compatible: "arm,armv8-timer", interrupts: [1, 13, 0x104, 1, 14, 0x104, 1, 11, 0x104, 1, 10, 0x104], "always-on": true });
		node("apb-pclk", { compatible: "fixed-clock", "#clock-cells": [0], "clock-frequency": [24_000_000], "clock-output-names": "clk24mhz", phandle: [clk] });
		node("pl011@9000000", { compatible: ["arm,pl011", "arm,primecell"], reg: [0, 0x900_0000, 0, 0x1000], interrupts: [0, 1, 4], clocks: [clk, clk], "clock-names": ["uartclk", "apb_pclk"] });
		node("rtc@9010000", { compatible: ["arm,pl031", "arm,primecell"], reg: [0, 0x901_0000, 0, 0x1000], clocks: [clk], "clock-names": "apb_pclk" });
		for (let k = 0; k < o.slots; k++) node(`virtio_mmio@${(0xa00_1000 + 0x200 * k).toString(16)}`, { compatible: "virtio,mmio", reg: [0, 0xa00_1000 + 0x200 * k, 0, 0x200], interrupts: [0, 17 + k, 4], "dma-coherent": true });
	});
	u32(body, 9);
	const head: number[] = [], reserve = 40, structs = reserve + 16, strings = structs + body.length;
	for (const v of [0xd00d_feed, strings + names.length, structs, strings, reserve, 17, 16, 0, names.length, body.length]) u32(head, v);
	return Uint8Array.from([...head, ...new Array(16).fill(0), ...body, ...names]);
}

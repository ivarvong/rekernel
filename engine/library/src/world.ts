// SPDX-License-Identifier: MIT
// A world: one or more Linux machines, everything that they did as one stream of events, and the way back to any moment of it.
//
// It is a pure function of its machines, its seed and its journal: the list of what the caller did to it, each with its virtual time.
// So a moment in the past is the journal played again up to there, and a run that failed is a few hundred bytes of JSON.
import { type Digest, type Image, type PowerMode, SNAPSHOT, SnapshotRefused } from "../../machine/src/machine.ts";
import { type Paged, idOf } from "../../machine/src/disk.ts";
import { type LinkFaults, World as Core, type WorldSnapshot } from "../../machine/src/world.ts";
import type { Machine, NodeSpec } from "../../machine/src/member.ts";
import { decodeWorld, encodeWorld, pack, unpack } from "../../machine/src/codec.ts";
import { Hash64, Prng, type PrngState, canon, contentId, copyOf } from "../../machine/src/util.ts";
import { type Known, Observer, type Place, type ProcessEvent } from "../../trace/src/observer.ts";
import { WholeObserver } from "../../trace/src/outside.ts";
import type { Call } from "../../trace/src/calls.ts";
import { Profiler } from "../../trace/src/profile.ts";
import { Elf } from "../../trace/src/symbols.ts";
import { type NativeProgram, stub } from "../../aot/src/native.ts";
import { prepare, programOf } from "../../aot/src/prepare.ts";
import { type Event, type EventOf, type Waiting, addressIn, errno } from "./events.ts";
import { COMMAND_MAX, type ConsoleState, DISK_BYTES, type File, OWN, archive, blankDisk, command, join, split, superblocks } from "./guest.ts";
import { GUESTS, type WholeKernel, check, image } from "./kernels.ts";
import { type Profile, Tally } from "./profile.ts";
import type { Property, Violation } from "./property.ts";
import { NAMELESS, type PlainRule, type Rule, type RulesState, gateOf, luck, newRules, plainRules } from "./rules.ts";
import { type Flat, flat, plain, unflat } from "./state.ts";
import { type Time, ns, ppm, show } from "./time.ts";

/** What a seed leads to is the same in all versions of rekernel with the same RUN, on the same kernel. */
export const RUN = 1;

/** What a machine runs on, compiled. `rekernel` finds it by itself in Node and in Workers. */
export interface Kernel {
	/** The system whose programs, calls and errors the machine has. */ os: "linux" | "freebsd" | "illumos";
	/** Each a WebAssembly.Module. Not every project has a type for that. */ module: object; hash: object; recorder: object; /** Only `watch.profile` needs it. */ sampler?: object; id: string;
	/** As people know it, such as "FreeBSD 14.5-RELEASE". Missing on rekernel's own. */ name?: string;
	/** Settings that don't work on it, each with the reason, such as "watch.compare". Asking for one throws `Unsupported`. Missing on rekernel's own, where all of them work. */ lacks?: Readonly<Record<string, string>>;
	/** What works in another way on it than this library's reference says, by setting, and how. */ differs?: Readonly<Record<string, string>>;
	/** Of a kernel that nobody has changed: its files. Then `module` is the computer that it runs in. */ whole?: WholeKernel;
}

export interface MachineSpec {
	/** Files to add, by their absolute path. A string is the text of a file and not the name of one. */
	files?: Record<string, File>;
	/**
	 * Programs that were compiled ahead of time to WebAssembly, by their absolute path (engine/aot says how to make one). They run much faster than arm64 programs, as ordinary processes. In a Durable Object
	 * give modules that `rekernel prepare` made. `memory`: how much one may have, in MiB. Default 1024.
	 */
	compiled?: Record<string, Compiled | { program: Compiled; memory?: number }>;
	/** A whole arm64 root file system, as a tar archive: `docker export` makes one. Without it, the machine has busybox and your files. */
	root?: Uint8Array;
	/** A shell command to start at boot, and again after a power cut. What it prints becomes "output" events. */
	run?: string;
	env?: Record<string, string>;
	/** Memory in MiB. Default: 96, or more if the files are large. */
	memory?: number;
	/** A disk of 1 GiB with an empty ext4 file system, mounted at /data. It is what survives a power cut. Or an ext4 image of your own: its bytes, or a Paged, which is read as it is needed. */
	disk?: boolean | Uint8Array | Paged;
	/** Compile hot code of the programs. Long computing takes about half as long, and a start no less. Not in Workers. Digests are equal only between runs with the same setting. Default false. */
	jit?: boolean;
	faults?: Faults;
	/** What its programs may ask the kernel for, and what they are told instead. An empty list changes nothing, and lets branch() and setRules() give it some later. */
	rules?: readonly Rule[];
	/** Default: that of the world. */
	kernel?: Kernel;
}
/** The bytes of a module that `rk-cc` or `rekernel prepare` made, or what `rekernel prepare` made as a WebAssembly.Module, a type that not every project has. */
export type Compiled = Uint8Array | object;
export interface Faults {
	/** About every `every` of running time, at an instruction that the seed picks, whoever has the CPU loses it for up to `upTo`. This is how races between threads show. */
	interrupt?: { every: Time; upTo?: Time };
	/** How long a disk takes, and how often it fails (`error`, a probability) or is `slow`. */
	disk?: { read?: Time; write?: Time; flush?: Time; jitter?: Time; error?: number; slow?: { chance: number; upTo: Time } };
}
/** A network link. Probabilities are from 0 to 1, for each frame. */
export interface Link {
	/** One way. Default "200us", at least "1us". */
	latency?: Time;
	/** Up to so much more, drawn for each frame. More than the time between two frames reorders them. */
	jitter?: Time;
	loss?: number; duplicate?: number;
	/** One flipped bit that no checksum catches. Real networks drop nearly all of these. */
	corrupt?: number;
	/** Now and then a frame takes up to `upTo` longer. */
	slow?: { chance: number; upTo: Time };
}
export interface Network extends Link { /** Other settings for some links, by "from>to". */ links?: Record<string, Link> }

/** What to report. Watching never changes a run, it only costs time. */
export interface Watch {
	/** System calls. Default true. */
	calls?: boolean;
	/** At most so many bytes of each buffer of a call. Default 4096. */
	data?: number;
	/** Paths of the programs whose calls, comparisons and samples to report. Default: all. */
	programs?: string[];
	/** Paths of programs whose every decision to report, with both values that it compared. Default: none. */
	compare?: string[];
	/** Report the same comparison with the same values again. Default false. */
	repeats?: boolean;
	/** Look where the programs are once in every so many instructions of a machine: world.profile(). Default: never. */
	profile?: number;
	/** Something of yours between a machine and what watches it, for each machine and each time that it is switched on. See Layer. */
	layer?: Layer;
	/** Keep the newest so many events in `world.events`. Default 100,000. */
	keep?: number;
}
/** What stands closer to the programs than this file does: it gives back an observer (engine/machine/src/machine.ts) that hands everything on to `observer`. Like that one it may only read. A world that is made with rewind() or replay() asks for its own, from the start of the run. */
export type Layer = (of: { world: World; machine: string; observer: Observer }) => { attach(h: { memory: any; telemetry(): number; now(): number }): Promise<Record<string, unknown>> };

export interface WorldSpec {
	machines: Record<string, MachineSpec>;
	network?: Network;
	properties?: Property[];
	watch?: Watch;
	/** Of all machines that don't name their own. Only where rekernel can't find it by itself. */
	kernel?: Kernel;
}
export interface BootOptions extends WorldSpec { /** Everything that varies follows from it. Default 1. */ seed?: string | number }
/** What a branch does differently from there on. */
export interface BranchOptions {
	/** New luck: everything that is drawn from here on. Without it, the branch does what the original does. */
	seed?: string | number;
	/** It takes the place of all that the network was: what you leave out has its default. */
	network?: Network;
	/** By machine. They replace all of its faults. */
	faults?: Record<string, Faults>;
	/** By machine. They replace all of its rules, and start to count anew. */
	rules?: Record<string, readonly Rule[]>;
	watch?: Watch;
	/** A world of the same machines that you are done with. It ends here, and the branch takes its memory: only a collector frees memory, at its leisure, and in 128 MB there is no room for two. */
	into?: World;
}

/** Why run() returned. */
export type Stop =
	/** It is as late as you asked for. */
	| { why: "time" }
	/** `stop` said so of this event. The world stands shortly after it: with several machines, up to one network latency. */
	| { why: "event"; event: Event }
	/** A property is broken. */
	| { why: "violation"; violation: Violation }
	/** All machines have ended. */
	| { why: "ended" };
export interface RunOptions {
	/** Run for so long, in virtual time. */
	for?: Time;
	/** Or until this moment. */
	until?: Time;
	/** Stop when this answers true for an event. */
	stop?: (event: Event) => boolean | undefined | void;
	/** To give up from outside, by your computer's clock: AbortSignal.timeout(30_000). It is looked at a few times a second. Then run() rejects, and the world can go on. */
	signal?: AbortSignal;
}

/** One thing that the caller did to a world. `insns`: how far its machines were, to notice a replay that isn't one. */
type Step = { at: number; insns: number; /** Its only machine had ended. */ ended?: true } & (
	| { do: "input"; machine: string; when: number; data: string }
	| { do: "power"; machine: string; when: number | null; mode: PowerMode }
	| { do: "partition"; a: string[]; b: string[]; oneWay: boolean }
	| { do: "heal" }
	| { do: "reseed"; seed: string }
	| { do: "random"; n: number }
	| { do: "snapshot"; /** It wasn't to be had. Asking took time all the same. */ refused?: true }
	| { do: "rules"; rules: Record<string, PlainRule[]> }
	| { do: "branch"; seed?: string; network?: Network; faults?: Record<string, Faults>; rules?: Record<string, PlainRule[]> });
/** A run, as data that JSON can hold: with the same machines, replay() makes the same one. `t`: where it ends. `steps`: what was done to the world, in a form that can change in any version. */
export interface Recipe { readonly rekernel: number; readonly kernel: string; readonly machines: string; readonly seed: string; readonly steps: readonly unknown[]; readonly t: number; readonly ended?: true; readonly digest: string }

/** run() of a world that your computer failed: out of memory, say. It says nothing about the software in it. */
export { HostFailure } from "../../machine/src/machine.ts";
export { SnapshotRefused } from "../../machine/src/machine.ts";
/** exec() ran out of time, or its machine lost power or ended first. */
export class ExecFailed extends Error { override name = "ExecFailed"; }
/** waitFor() waited in vain: the run says nothing about what was to come after it. */
export class NotReached extends Error { override name = "NotReached"; }
/** A property was broken while waitFor() waited. */
export class Violated extends Error {
	override name = "Violated";
	readonly violation: Violation;
	constructor(v: Violation) { super(`${v.property}: ${v.message}`); this.violation = v; }
}
/** A recipe or a snapshot that doesn't fit: another version, kernel or files. Going on would give another run, silently. */
export class Mismatch extends Error { override name = "Mismatch"; }

// ---- what the caller may write ---------------------------------------------------------------------------------------------------------

const KEYS: Record<string, string[]> = {
	spec: ["machines", "network", "properties", "watch", "kernel", "seed", "setup", "test"], machine: ["files", "root", "compiled", "run", "env", "memory", "disk", "jit", "faults", "rules", "kernel"], faults: ["interrupt", "disk"], interrupt: ["every", "upTo"],
	disk: ["read", "write", "flush", "jitter", "error", "slow"], slow: ["chance", "upTo"], link: ["latency", "jitter", "loss", "duplicate", "corrupt", "slow"], network: ["latency", "jitter", "loss", "duplicate", "corrupt", "slow", "links"],
	watch: ["calls", "data", "programs", "compare", "repeats", "profile", "layer", "keep"], run: ["for", "until", "stop", "signal"], waitFor: ["for", "orFail", "signal"], exec: ["for", "signal"], branch: ["seed", "network", "faults", "rules", "watch", "into"], powerCut: ["at", "mode"], partition: ["oneWay"], replay: ["until", "watch"], rewind: ["watch"],
};
/** Node runs TypeScript without checking it, so a misspelt setting would do nothing, silently. */
export function known(kind: string, x: object | undefined, where: string): void {
	if (x === undefined) return;
	if (x === null || typeof x !== "object") throw new TypeError(`${where} is an object, not ${JSON.stringify(x)}`);
	for (const k of Object.keys(x)) if (!KEYS[kind]!.includes(k)) throw new TypeError(`${where} has no setting ${JSON.stringify(k)}. It takes ${KEYS[kind]!.join(", ")}`);
}
const knownFaults = (f: Faults | undefined, where: string): void => { known("faults", f, where); known("interrupt", f?.interrupt, `${where}.interrupt`); known("disk", f?.disk, `${where}.disk`); known("slow", f?.disk?.slow, `${where}.disk.slow`); };
/** A fault that can't happen would make a test look harder than it is. */
const possible = (m: MachineSpec | undefined, f: Faults | undefined, where: string): void => { if (f?.disk && !m?.disk) throw new Error(`${where}.disk: this machine has no disk. Give it one with \`disk: true\``); };
const typed = (m: MachineSpec, where: string): void => {
	if (m.run !== undefined && typeof m.run !== "string") throw new TypeError(`${where}.run is a command as one text, for a shell, not ${said(m.run)}`);
	for (const [k, v] of Object.entries(m.env ?? {})) if (typeof v !== "string") throw new TypeError(`${where}.env.${k} is a text, not ${said(v)}`);
	for (const [k, v] of Object.entries(m.compiled ?? {})) {
		const { program: p, memory: n = 1024 } = isCompiled(v) ? { program: v } : (v ?? {}) as { program?: unknown; memory?: number };
		if (!k.startsWith("/")) throw new Error(`${where}.compiled: the path of a program in a machine starts with "/": ${k}`);
		if (m.files && Object.hasOwn(m.files, k)) throw new Error(`${where}: ${k} is in both \`files\` and \`compiled\``);
		if (!isCompiled(p)) throw new TypeError(`${where}.compiled[${JSON.stringify(k)}] is the bytes of a WebAssembly module, a WebAssembly.Module, or { program, memory }, not ${said(v)}`);
		if (!Number.isInteger(n) || n! < 1 || n! > 16384) throw new RangeError(`${where}.compiled[${JSON.stringify(k)}].memory is a whole number of MiB from 1 to 16384, not ${said(n)}`);
	}
	if (m.disk !== undefined && typeof m.disk !== "boolean" && !((m.disk as unknown) instanceof Uint8Array) && !(typeof (m.disk as Paged)?.read === "function" && typeof (m.disk as Paged).id === "string" && Number.isSafeInteger(m.disk.length))) throw new TypeError(`${where}.disk is true or the bytes of an ext4 image, in memory or as { length, id, read }, not ${said(m.disk)}`);
	const t = (m.disk as Paged | undefined)?.scratch as unknown as Record<string, unknown> | undefined;
	if (t !== undefined && !["put", "get", "drop"].every((k) => typeof t?.[k] === "function")) throw new TypeError(`${where}.disk.scratch is { put, get, drop }, not ${said(t)}`);
	if (m.jit !== undefined && typeof m.jit !== "boolean") throw new TypeError(`${where}.jit is true or false, not ${said(m.jit)}`);
};
const isScript = (b: Uint8Array | undefined): boolean => b?.[0] === 0x23 && b[1] === 0x21;
const isCompiled = (x: unknown): x is Uint8Array | WebAssembly.Module => x instanceof Uint8Array || x instanceof WebAssembly.Module;
/** A seed is written into recipes as a text. */
export function seedOf(x: unknown, where: string): string {
	if (typeof x === "string" || (typeof x === "number" && Number.isFinite(x))) return String(x);
	throw new TypeError(`${where}: a seed is a number or a text, not ${typeof x === "object" ? JSON.stringify(x) : String(x)}`);
}
const knownNetwork = (n: Network | undefined, names: string[]): void => {
	if (names.length < 2 && Object.values(n ?? {}).some((x) => x !== undefined)) throw new Error("network: there is only one machine, so nothing goes over the network. Programs of one machine talk over its loopback, which has no faults");
	known("network", n, "network"); known("slow", n?.slow, "network.slow");
	for (const [k, l] of Object.entries(n?.links ?? {})) {
		known("link", l, `network.links[${JSON.stringify(k)}]`);
		const [a, b, ...more] = k.split(">");
		if (more.length || !names.includes(a!) || !names.includes(b!)) throw new Error(`network.links: ${JSON.stringify(k)} isn't "from>to" with two of ${names.join(", ")}`);
	}
};

// ---- from the caller's words to the machine's numbers ---------------------------------------------------------------------------------

const linkOf = (l: Link): LinkFaults => ({
	latencyNs: ns(l.latency ?? "200us"), jitterNs: ns(l.jitter ?? 0), lossPpm: ppm(l.loss, "loss"), dupPpm: ppm(l.duplicate, "duplicate"), corruptPpm: ppm(l.corrupt, "corrupt"),
	delayPpm: ppm(l.slow?.chance, "slow.chance"), delayNs: ns(l.slow?.upTo ?? 0),
});
const linksOf = (n: Network = {}): { link: LinkFaults; links: Record<string, LinkFaults> } => ({ link: linkOf(n), links: Object.fromEntries(Object.entries(n.links ?? {}).map(([k, l]) => [k, linkOf({ ...n, ...l })])) });
const faultsOf = (f: Faults = {}): NodeSpec["faults"] => ({
	...(f.interrupt ? { preempt: { everyNs: ns(f.interrupt.every), maxNs: ns(f.interrupt.upTo ?? "8ms") } } : {}),
	...(f.disk ? { disk: { ...(f.disk.read === undefined ? {} : { readNs: ns(f.disk.read) }), ...(f.disk.write === undefined ? {} : { writeNs: ns(f.disk.write) }), ...(f.disk.flush === undefined ? {} : { flushNs: ns(f.disk.flush) }), ...(f.disk.jitter === undefined ? {} : { jitterNs: ns(f.disk.jitter) }), eioPpm: ppm(f.disk.error, "disk.error"), slowPpm: ppm(f.disk.slow?.chance, "disk.slow.chance"), ...(f.disk.slow ? { slowNs: ns(f.disk.slow.upTo) } : {}) } } : {}),
});

const asked = (kernels: Kernel[], w: Watch | undefined): void => { for (const k of kernels) check(k, { "watch.compare": w?.compare, "watch.profile": w?.profile, "watch.layer": w?.layer }); };

interface Made { names: string[]; images: Image[]; /** Paths of the programs compiled ahead of time. */ compiled: Set<string>; programs: Built["programs"]; data: Built["data"]; files: string }
interface Built { /** By machine. Undefined: it takes none. */ rules: (PlainRule[] | undefined)[]; spec: WorldSpec; kernel: Kernel; /** By machine. */ kernels: Kernel[]; /** All of them in one text, for recipes and snapshots. */ on: string; names: string[]; images: Image[]; compiled: Set<string>; /** By machine: the program that a path leads to, through links. */ programs: ((path: string) => string | undefined)[]; /** By machine: the bytes of a file that it was given. */ data: ((path: string) => Uint8Array | undefined)[]; id: string }
const built = new WeakMap<object, { like: string; made: Promise<Made> }>(), numbers = new WeakMap<object, number>();
let next = 1;
/** Images are made once for each object of machines, so that seeds and branches share them, and again if what it says has changed. */
async function build(spec: WorldSpec, kernel: Kernel): Promise<Built> {
	const { machines } = spec, names = Object.keys(machines);
	if (!names.length) throw new Error("a world needs at least one machine");
	for (const n of names) if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/i.test(n) || n === "localhost") throw new Error(`the name of a machine is its host name, so letters, digits and "-": not ${JSON.stringify(n)}`);
	knownNetwork(spec.network, names);
	for (const n of names) { known("machine", machines[n], `machines.${n}`); knownFaults(machines[n]!.faults, `machines.${n}.faults`); typed(machines[n]!, `machines.${n}`); possible(machines[n], machines[n]!.faults, `machines.${n}.faults`); }
	// Files are compared by identity: whoever writes into the bytes of one that a world was made of makes another world without a word.
	// A Paged too: another object with the same id is another way to read, which may be the only one that still works.
	const say = (v: unknown): unknown => { if (v instanceof Uint8Array || v instanceof WebAssembly.Module) { if (!numbers.has(v)) numbers.set(v, next++); return { bytes: numbers.get(v) }; } if (typeof (v as Paged | null)?.read === "function") { const p = v as Paged; if (!numbers.has(p)) numbers.set(p, next++); return { image: `${p.length}:${p.id}`, read: numbers.get(p) }; } return v && typeof v === "object" ? Object.entries(v).map(([k, x]) => [k, say(x)]) : v; };
	const kernels = names.map((n) => machines[n]!.kernel ?? kernel), called = kernels.map((k) => `${k.os} ${k.id}`), on = new Set(called).size === 1 ? called[0]! : called.map((k, i) => `${names[i]}: ${k}`).join(", ");
	for (const [i, k] of kernels.entries()) if (k.whole ? !GUESTS[k.os] : k.os !== "linux") throw new Error(`${names[i]}: this rekernel runs ${k.whole ? Object.values(GUESTS).map((g) => g.name).join(" and ") : "Linux"} and not ${said(k.os)}`);
	asked(kernels, spec.watch);
	for (const [i, k] of kernels.entries()) check(k, { rules: machines[names[i]!]!.rules && [true], jit: machines[names[i]!]!.jit });
	const like = JSON.stringify([on, names.map((n) => { const { faults: _, kernel: __, rules: ___, ...m } = machines[n]!; return [n, say(m)]; })]);
	let b = built.get(machines);
	if (b?.like !== like) built.set(machines, (b = { like, made: make(machines, kernels) }));
	const { files, ...m } = await b!.made, h = new Hash64(0x1d).str(files);
	for (const n of names) h.str(canon(faultsOf(machines[n]!.faults)));
	const rules = names.map((n, i) => { const r = machines[n]!.rules; return r && plainRules(r, `machines.${n}.rules`, m.programs[i]!, (p) => isScript(m.data[i]!(p))); });
	if (rules.some((r) => r?.length)) h.str(canon(rules.map((r) => r ?? [])));
	return { ...m, rules, spec, kernel, kernels, on, id: h.str(canon(linksOf(spec.network))).hex() };
}
/** The part of an image that says where its superblocks are. */
const head = (d: Uint8Array | Paged, n = 4096): Uint8Array => { if (d instanceof Uint8Array) return d; const b = new Uint8Array(Math.min(d.length, n)); d.read(0, b); return b; };
async function make(machines: WorldSpec["machines"], kernels: Kernel[]): Promise<Made> {
	const names = Object.keys(machines);
	const images: Image[] = [], programs: Built["programs"] = [], data: Built["data"] = [], compiled = new Set<string>();
	for (const [me, name] of names.entries()) {
		const kernel = kernels[me]!, w = kernel.whole, j = w?.json, base = w ? w.files[w.json.files.initrd ?? ""] ?? new Uint8Array() : new Uint8Array(WebAssembly.Module.customSections(kernel.module, "unkernel.initrd")[0] ?? new ArrayBuffer(0));
		const m = machines[name]!, native: NativeProgram[] = [], files = { ...m.files };
		if (w && Object.keys(m.compiled ?? {}).length) check(kernel, { compiled: true });
		if (w && m.disk && m.disk !== true) image(kernel, head(m.disk, 2 ** 17));
		for (const [path, v] of Object.entries(m.compiled ?? {})) {
			const { program, memory } = isCompiled(v) ? { program: v, memory: undefined } : v as { program: Uint8Array | WebAssembly.Module; memory?: number }, module = await compile(program, `${name}: ${path}`), id = programOf(module)!.id;
			native.push({ name: path, module, memory });
			if (native.some((p) => p.memory !== memory && programOf(p.module)!.id === id)) throw new Error(`${name}: the same program can't have two sizes of memory: ${path}`);
			files[path] = stub(id, memory);
		}
		const { bytes: extra, unpacked, real, data: of } = archive({ files, root: m.root, run: m.run, env: m.env, me, names, disk: !!m.disk, ...(w ? { system: GUESTS[kernel.os]! } : {}) });
		const MiB = 2 ** 20, inMemory = !w || GUESTS[kernel.os]!.inMemory, more = j ? j.memory - 96 : 0, need = more + (inMemory ? Math.ceil(Math.max(48 + (extra.length + 1.05 * unpacked) / MiB, 96 + (1.05 * unpacked) / MiB)) : Math.ceil(96 + (extra.length > 32 * MiB ? 1.1 * extra.length / MiB : 0))), memoryMiB = m.memory ?? (need < 100 + more ? 96 + more : need);
		if (w && inMemory && Number.isInteger(memoryMiB) && memoryMiB >= j!.least && memoryMiB < (extra.length + unpacked) / MiB + 24 + more) throw new RangeError(`${name}: ${memoryMiB} MiB of memory is too little for ${(unpacked / MiB).toFixed(1)} MiB of files, which are unpacked in memory. Leave out \`memory\`, or give it ${need}`);
		// Files on a disk of its own stay in memory after they were unpacked, and FreeBSD's tmpfs, where the output of a command goes, counts only what is free.
		if (w && !inMemory && Number.isInteger(memoryMiB) && memoryMiB >= j!.least && memoryMiB < 1.1 * extra.length / MiB + j!.least) throw new RangeError(`${name}: ${memoryMiB} MiB of memory is too little for ${(extra.length / MiB).toFixed(1)} MiB of files on ${kernel.name}. Leave out \`memory\`, or give it ${need}`);
		const least = j?.least ?? 32, most = w ? 2047 : 4095;
		if (memoryMiB < least || !Number.isInteger(memoryMiB) || memoryMiB > most) throw new RangeError(`${name}: memory is a whole number of MiB from ${least} to ${most}${w ? ` on ${kernel.name}` : ""}, not ${memoryMiB}`);
		if (!w && memoryMiB < (extra.length + unpacked) / MiB + 24) throw new RangeError(`${name}: ${memoryMiB} MiB of memory is too little for ${(unpacked / MiB).toFixed(1)} MiB of files, which are unpacked in memory. Leave out \`memory\`, or give it ${need}`);
		programs.push(w ? (p) => real(p) ?? (m.root ? undefined : j!.links?.[p] ?? (j!.programs.includes(p) ? p : undefined)) : real); data.push(of);
		for (const p of native) compiled.add(real(p.name) ?? p.name);
		const blank = w?.data ?? (m.disk === true ? { base: await blankDisk(), size: DISK_BYTES, whole: superblocks(await blankDisk()) } : undefined);
		if (w) {
			const initrd = w.json.files.initrd !== undefined, dtb = j!.files.dtb, disks = m.disk ? [m.disk === true ? blank! : { base: m.disk, whole: superblocks(head(m.disk)) }] : [];
			if (extra.length > 900 * MiB) throw new RangeError(`${name}: the files are ${(extra.length / MiB).toFixed(0)} MiB, and ${kernel.name} has room for 900`);
			const own = initrd ? [] : [w.root!, { base: extra, size: extra.length }], slots = own.length + disks.length + (names.length > 1 ? 1 : 0);
			images.push({
				kernel: null, kernelId: kernel.id, exact: true, hash: kernel.hash, memoryMiB, disks, whole: {
					os: kernel.os, name: kernel.name!, machine: kernel.module, kernel: w.files[j!.files.kernel]!, hooks: j!.hooks, onPanic: j!.onPanic, pool: j!.pool, uart: j!.uart, ...(dtb ? { dtb: w.files[dtb]! } : {}),
					...(initrd ? { initrd: join([base, new Uint8Array((4 - (base.length % 4)) % 4), extra]) } : { own }),
					args: initrd ? [...j!.args, `initramfs_options=size=${Math.max(memoryMiB - 40 - more, Math.ceil((1.05 * unpacked) / MiB) + 8)}m`] : [...j!.args, ...devices(slots)],
				},
			});
			continue;
		}
		images.push({
			kernel: kernel.module, kernelId: kernel.id, exact: true, hash: kernel.hash, initrd: join([base, new Uint8Array((4 - (base.length % 4)) % 4), extra]), memoryMiB, cmdline: `console=hvc0 quiet rdinit=/init initramfs_options=size=${Math.max(memoryMiB - 40, Math.ceil((1.05 * unpacked) / MiB) + 8)}m`, // full before the memory is
			...(native.length ? { native } : {}),
			disks: m.disk ? [m.disk === true ? blank! : { base: m.disk, whole: superblocks(head(m.disk)) }] : [],
		});
	}
	const h = new Hash64(0x1d);
	images.forEach((i, k) => h.str(names[k]!).str(contentId(i.initrd ?? i.whole!.initrd ?? i.whole!.own![1]!.base as Uint8Array, i.hash)).num(i.memoryMiB!).str(i.disks![0] ? idOf(i.disks![0].base, i.hash) : ""));
	names.forEach((n) => { if (machines[n]!.jit) h.str(`jit ${n}`); });
	return { names, images, programs, data, compiled, files: h.hex() };
}
const modules = new WeakMap<object, Promise<WebAssembly.Module>>();
/** Once for each array: seeds, branches and machines share it. */
function compile(p: Uint8Array | WebAssembly.Module, where: string): Promise<WebAssembly.Module> {
	if (!(p instanceof Uint8Array)) return programOf(p) ? Promise.resolve(p) : Promise.reject(new Error(`${where}: this module isn't made for a machine. Give what \`rekernel prepare\` made of it, or its bytes`));
	let m = modules.get(p);
	if (!m) modules.set(p, (m = prepare(p).then((b) => WebAssembly.compile(b)).catch((e: unknown) => { throw new Error(`${where} can't run compiled ahead of time: ${(e as Error).message}`, { cause: e }); })));
	return m;
}

/** FreeBSD is told of its disks and its network card in its environment, by the numbers that it gives to interrupts: each of them in the device tree would cost it 0.3 s. */
const devices = (n: number): string[] => ["virtio_mmio.device=0x200@0xa000000:5", ...Array.from({ length: n }, (_, k) => `virtio_mmio.device_${k + 1}=0x200@0x${(0xa00_1000 + 0x200 * k).toString(16)}:${6 + k}`)];

// ---- the state that this file keeps for a machine, beside the machine -------------------------------------------------------------------

interface Side { known?: Known; console: ConsoleState; /** The init listens. Before, the console would repeat what it is sent. */ up: boolean; /** The init's first own program has started: what ran before is rekernel's too. */ begun?: boolean; /** Why it is no more, if it has ended. */ ended?: string; /** The time of its newest event. */ last: number; /** When the stretch began that its programs compute in: the time of what they compare. */ since: number; /** Bytes of its kernel's record that were lost before its last observer. */ missed: number; /** If it takes some. */ rules?: RulesState; /** They hold: the init is done with its own preparations. */ ruled?: boolean }
interface Reply { code: number; output: string }
interface Answer { out: string[]; reply?: Reply; lost?: boolean }
interface Due { machine: string; at: number }
/** Of a snapshot: all that isn't in the machines. */
interface Extra { sides: Side[]; /** Events that a machine ahead of the others has had already. */ ahead: { e: Event; i: number }[]; states: Record<string, { state: unknown; found: boolean }>; unseen: Record<string, number>; due: Due[]; violations: Violation[]; random: PrngState; execs: number; steps: Step[]; seed: string; machines: string }

/** With rules, how far they are is a part of the world: with another count, it goes on in another way. */
const withRules = (digest: string, sides: Side[]): string => (sides.some((s) => s.rules?.rules.length) ? new Hash64(0x1d).str(digest).str(canon(sides.map((s) => (s.rules?.rules.length ? s.rules : null)))).hex() : digest);

const BUSY = "the world is running: await one call before you make the next";
/** The hash at the end of an encoded snapshot, padded. */
const SEAL = 32;
/** `memory`: that of each machine, in their order. */
export interface SnapshotParts { head: Uint8Array; memory: Paged[] }
/** A moment of a world, as data. It never changes, and any number of worlds can go on from it. */
export class Snapshot {
	readonly t: number;
	/** Equal digests, equal worlds: they do the same from here on. */
	readonly digest: string;
	/** @internal */ readonly core: WorldSnapshot;
	/** @internal */ readonly extra: Extra;
	/** @internal */ get built(): Built { return this.#built; }
	#built: Built;
	/** What the world that it was taken of was watched for. Not in the bytes: loadSnapshot() is told. */ #watch: Watch;
	/** @internal */ constructor(b: Built, core: WorldSnapshot, extra: Extra, watch: Watch) { this.#built = b; this.#watch = watch; this.core = core; this.extra = extra; this.t = core.t; this.digest = withRules(core.digest, extra.sides); }
	/** Another world that goes on from here. With a `seed`, its luck is new. Without, it does exactly what the original does. It is watched as the original is, unless you say otherwise. */
	branch(o: BranchOptions = {}): Promise<World> { return World.from(this.#built, this, o.watch === undefined ? { ...o, watch: this.#watch } : o); }
	/** For a file or a database. loadSnapshot() reads it, with the same machines: files and disk images aren't in it. */
	encode(): Uint8Array { return this.#encode(false); }
	/** The same, with the machines' memories apart: for a store that can't have all of it in memory at once. */
	parts(): SnapshotParts { return { head: this.#encode(true), memory: this.#built.names.map((n): Paged => { const { data: d, digest } = this.core.nodes[n] as { data: Uint8Array | Paged; digest: string }; return d instanceof Uint8Array ? { length: d.length, id: digest, read: (o, into) => into.set(d.subarray(o, o + into.length)) } : d; }) }; }
	#encode(apart: boolean): Uint8Array {
		const b = pack({ rekernel: RUN, kernel: this.#built.on, machines: this.extra.machines, extra: flat(this.extra), core: encodeWorld(this.core, apart), ...(apart ? { apart } : {}) });
		return join([b, new TextEncoder().encode(contentId(b, this.#built.kernel.hash).padEnd(SEAL))]);
	}
	/** @internal */ static decode(b: Built, from: Uint8Array | SnapshotParts): Snapshot {
		let x: any;
		const bytes = from instanceof Uint8Array ? from : from.head, memory = from instanceof Uint8Array ? undefined : from.memory;
		const n = bytes.length - SEAL;
		try { x = unpack(bytes.subarray(0, n)); } catch (e) { throw new Mismatch("these bytes aren't a snapshot, or not all of one", { cause: e }); }
		if (x.rekernel !== RUN) throw new Mismatch(`the snapshot was taken with run version ${x.rekernel}, and this rekernel has ${RUN}`);
		if (new TextDecoder().decode(bytes.subarray(n)).trimEnd() !== contentId(bytes.subarray(0, n), b.kernel.hash)) throw new Mismatch("the snapshot is damaged");
		if (x.kernel !== b.on) throw new Mismatch(`the snapshot was taken with kernel ${x.kernel}, not ${b.on}`);
		if (x.machines !== b.id) throw new Mismatch("the snapshot was taken of other machines: other files, disks, memory, faults, rules or network");
		if (!!x.apart !== !!memory || (memory && memory.length !== b.names.length)) throw new Mismatch(memory ? "these parts don't belong together" : "this is only the head of a snapshot: give loadSnapshot() all of its parts()");
		let core: WorldSnapshot;
		try { core = decodeWorld(x.core, Object.fromEntries(b.names.map((n, i) => [n, b.images[i]!])), memory && Object.fromEntries(b.names.map((n, i) => [n, memory[i]!]))); } catch (e) { throw memory ? new Mismatch("the memory of the snapshot isn't the one that its head speaks of", { cause: e }) : e; }
		return new Snapshot(b, core, unflat(x.extra as Flat) as Extra, b.spec.watch ?? {});
	}
}

function rulesFor(b: Built, rules: Record<string, readonly Rule[]>, where: string): Record<string, PlainRule[]> {
	return Object.fromEntries(Object.entries(rules).map(([n, r]) => {
		const i = b.names.indexOf(n);
		if (i < 0) throw new Error(`no machine ${n}`);
		if (!b.rules[i]) throw new Error(`${where}: ${n} was booted without \`rules\`. Give it an empty list there if they are to come later`);
		return [n, plainRules(r, `${where}.${n}`, b.programs[i]!, (p) => isScript(b.data[i]!(p)))];
	}));
}

const TYPES: Event["type"][] = ["call", "start", "exit", "output", "disk", "frame", "interrupt", "power", "end", "compare"];
const isPromise = (x: unknown): boolean => typeof (x as { then?: unknown } | null | undefined)?.then === "function";
/** The answer to a question about an event. Anything but yes and no is a mistake: a promise, or a text that says what went wrong, would count as a yes. */
function now(answer: unknown, who: string): boolean {
	if (answer === undefined || answer === null || typeof answer === "boolean") return !!answer;
	throw new TypeError(`${who} answered with ${isPromise(answer) ? "a promise, and it can't wait" : said(answer)}: it answers with true or false`);
}
const said = (x: unknown): string => (JSON.stringify(x) ?? typeof x).slice(0, 100);
/** In `unseen`. */
const LATE = "calls before this watch began: files opened then, and folders entered, have no names";
/** The tables of functions are read once for each file. */
const elves = new WeakMap<Uint8Array, Elf | undefined>();
/** @internal Lets the caller's timers have a turn. Such a timer takes a millisecond or more, which node.ts can save. */
export const pace = { breathe: (): Promise<void> => new Promise((r) => setTimeout(r, 0)) };
const same = (a: Watch, b: Watch): boolean => canon(a) === canon(b);

export class World {
	/** What it was booted with. */ readonly #boot: string;
	/** The newest events, oldest first. Everything that has happened in this world since it was made: a branch starts with none. */
	readonly events: Event[] = [];
	/** How many older ones are gone from `events`. */
	dropped = 0;
	/** Properties that are broken, in the order it happened. Each is reported once. A branch starts with those of its original. */
	readonly violations: Violation[] = [];
	#b: Built;
	#core!: Core<Machine>;
	#watch: Watch;
	#sides: Side[];
	#observers: (Observer | WholeObserver)[] = [];
	#profilers: Profiler[] = [];
	#tally: Tally | undefined;
	#alone: boolean;
	/** Events not handed out yet: a machine may be ahead of the others. */
	#pending: { e: Event; i: number; n: number }[] = [];
	#n = 0;
	#states: unknown[];
	#found: boolean[];
	#judged: number[];
	#due: Due[];
	#unseen: Record<string, number>;
	#broken: Set<string>;
	/** Violations that run() has reported. */
	#told = 0;
	#random: Prng;
	#execs: number;
	#replies = new Map<number, Answer>();
	#steps: Step[];
	#origin: Snapshot | null = null;
	#latest: Snapshot | null = null;
	#listeners: { type: Event["type"] | "all"; f: (e: any) => void }[] = [];
	#stop: ((e: Event) => unknown) | null = null;
	#hit: Event | null = null;
	#thrown: { e: unknown } | null = null;
	#over = false;
	/** Between two slices of a run the machines stand still, and it isn't over. */
	#going = false;
	#line: EventOf<"output"> | undefined;
	#open = new Set<Promise<unknown>>();

	private constructor(b: Built, seed: string, watch: Watch, x?: Extra) {
		this.#b = b;
		this.#boot = seed;
		// Programs are known by the path that links lead to.
		known("watch", watch, "watch"); asked(b.kernels, watch);
		const real = (paths: string[] | undefined, what: string): string[] | undefined => paths && [...new Set(paths.flatMap((p) => {
			const found = b.programs.flatMap((f) => f(p) ?? []);
			if (!found.length) throw new Error(`watch.${what}: no machine has a program ${JSON.stringify(p)}. Give the absolute path of a file from \`files\` or \`root\`, or "/bin/busybox" for the commands of a machine without a root`);
			return found;
		}))];
		for (const p of watch.compare ? real(watch.compare, "compare")! : []) if (b.compiled.has(p)) throw new Error(`watch.compare: ${p} is compiled ahead of time, and comparisons are seen only in arm64 programs`);
		this.#watch = { ...watch, ...(watch.programs ? { programs: real(watch.programs, "programs")! } : {}), ...(watch.compare ? { compare: real(watch.compare, "compare")! } : {}) };
		if (watch.profile !== undefined && !(Number.isSafeInteger(watch.profile) && watch.profile > 0)) throw new RangeError(`watch.profile: one sample in so many instructions, a whole number from 1, not ${said(watch.profile)}`);
		if (watch.profile) this.#tally = new Tally(watch.profile, (machine, file) => this.#elf(b.names.indexOf(machine), file));
		this.#alone = b.names.length === 1;
		this.#sides = x ? structuredClone(x.sides) : b.names.map((n, i) => ({ console: { line: "", frame: null }, up: false, last: 0, since: 0, missed: 0, ...(b.rules[i] ? { rules: newRules(b.rules[i]!, seed, n) } : {}) }));
		for (const p of structuredClone(x?.ahead ?? [])) this.#pending.push({ ...p, n: this.#n++ });
		const p = b.spec.properties ?? [];
		if (!Array.isArray(p)) throw new TypeError("properties is a list: [always(...), sometimes(...)]");
		for (const q of p) if ((q?.kind !== "always" && q?.kind !== "sometimes") || typeof q.check !== "function" || typeof q.name !== "string") throw new TypeError(`properties has something that isn't one: make them with always(name, state, check) and sometimes(name, state, check), not ${JSON.stringify(q)}`);
		if (new Set(p.map((q) => q.name)).size !== p.length) throw new Error("two properties have the same name");
		for (const q of p) plain(q.start, `the state of the property ${JSON.stringify(q.name)}`);
		// By name: whoever loads a snapshot may have others, or the same in another order. One that is new starts here.
		this.#states = p.map((q) => structuredClone(x && Object.hasOwn(x.states, `${q.kind} ${q.name}`) ? x.states[`${q.kind} ${q.name}`]!.state : q.start));
		this.#found = p.map((q) => !!x && Object.hasOwn(x.states, `${q.kind} ${q.name}`) && x.states[`${q.kind} ${q.name}`]!.found);
		this.#due = structuredClone(x?.due ?? []);
		this.#judged = p.map(() => 0);
		this.#unseen = { ...x?.unseen };
		if (x && this.#watch.calls !== false && x.sides.some((s) => !s.known?.files)) this.#unseen[LATE] = 1;
		this.violations.push(...(x ? structuredClone(x.violations) : []));
		this.#told = this.violations.length;
		this.#broken = new Set(this.violations.map((v) => v.property));
		this.#random = x ? Prng.from(x.random) : new Prng(seed, "rekernel/random");
		this.#execs = x?.execs ?? 0;
		this.#steps = x ? [...x.steps] : [];
	}
	/** @internal */ static async boot(spec: WorldSpec, kernel: Kernel, seed: string | number = 1): Promise<World> {
		known("spec", spec, "boot()");
		const b = await build(spec, kernel), w = new World(b, seedOf(seed, "seed"), spec.watch ?? {});
		w.#core = await Core.boot<Machine>({ seed: w.#boot, nodes: w.#nodes(w.#firstFaults()), ...linksOf(spec.network), alone: w.#alone, trace: false, onFrame: (f) => w.#frame(f) });
		return w;
	}
	/** @internal */ static async load(spec: WorldSpec, kernel: Kernel, bytes: Uint8Array | SnapshotParts): Promise<Snapshot> { return Snapshot.decode(await build(spec, kernel), bytes); }
	/** @internal */ static async from(b: Built, s: Snapshot, o: BranchOptions, rules: Record<string, PlainRule[]> | undefined = o.rules && rulesFor(b, o.rules, "rules")): Promise<World> {
		known("branch", o, "branch()"); knownNetwork(o.network, b.names);
		for (const [k, f] of Object.entries(o.faults ?? {})) knownFaults(f, `faults.${k}`);
		for (const [k, f] of Object.entries(o.faults ?? {})) { if (!b.names.includes(k)) throw new Error(`no machine ${k}`); possible(b.spec.machines[k], f, `faults.${k}`); }
		const seed = o.seed === undefined ? undefined : seedOf(o.seed, "branch()");
		if (o.into !== undefined && !(o.into instanceof World)) throw new TypeError(`branch(): into is a world, not ${said(o.into)}`);
		if (o.into && (o.into.#over || o.into.#b.id !== b.id)) throw new Error(o.into.#over ? "branch(): the world for `into` is over already, and its memory is gone" : "branch(): the world for `into` has other machines");
		const memory = o.into && [...o.into.#core.nodes.values()].map((m) => m.memory);
		await o.into?.dispose();
		const w = new World(b, s.extra.seed, o.watch!, s.extra);
		w.#core = await Core.restore<Machine>(s.core, { seed, nodes: w.#nodes(Object.fromEntries(Object.entries(o.faults ?? {}).map(([k, f]) => [k, faultsOf(f)])), memory), ...(o.network ? linksOf(o.network) : {}), alone: w.#alone, trace: false, onFrame: (f) => w.#frame(f) });
		w.#origin = w.#latest = s;
		if (seed !== undefined) { w.#random = new Prng(String(w.#core.opts.seed), "rekernel/random"); w.#luck(); }
		if (rules) w.#rule(rules);
		if (seed !== undefined || o.network || o.faults || rules) w.#steps.push({ ...w.#mark(), do: "branch", ...(seed === undefined ? {} : { seed }), ...(o.network ? { network: o.network } : {}), ...(o.faults ? { faults: o.faults } : {}), ...(rules ? { rules } : {}) });
		return w;
	}
	/** New luck for the rules with a `chance`. */
	#luck(): void { for (const [i, s] of this.#sides.entries()) if (s.rules) s.rules = { ...s.rules, random: luck(String(this.#core.opts.seed), this.#b.names[i]!) }; }
	#rule(rules: Record<string, PlainRule[]>): void { for (const [n, r] of Object.entries(rules)) { const side = this.#sides[this.#b.names.indexOf(n)]!; side.rules = newRules(r, String(this.#core.opts.seed), n, (side.rules?.turn ?? 0) + 1); } }

	// ---- what the machines say ------------------------------------------------------------------------------------------------------

	/** `faults`: only those that differ from the snapshot's. */
	#nodes(faults: Record<string, NodeSpec["faults"]> = {}, memories: any[] = []): NodeSpec[] {
		return this.#b.names.map((name, i): NodeSpec => {
			const w = this.#watch, side = (): Side => this.#sides[i]!, say = (e: Event): void => { side().last = Math.max(side().last, e.t); this.#emit(e, i); }, own = (p: string): boolean => p.startsWith(OWN), wanted = (p: string): boolean => !own(p) && (!w.programs || w.programs.includes(p));
			const compared = (p: string): boolean => !!w.compare?.includes(p);
			const { os, whole } = this.#b.kernels[i]!, pathOf = (pid: number): string => this.#observers[i]!.program(pid) ?? "?", whose = { tid: 0, tgid: 0 };
			// A process of the init's is the machine's.
			const parent = (pid: number): { parent?: number } => { const p = this.#observers[i]!.parent(pid); return p === undefined || own(pathOf(p)) ? {} : { parent: p }; };
			// Programs compute between two events, and when exactly the recorder hands over what they compared follows from its buffer. So all of a stretch has the time at which it began.
			const stretch = (): void => { if (w.compare) { this.#observers[i]!.flush(); side().since = this.#observers[i]!.now(); } };
			// The kernel notes when a process starts and ends, and that is read before anything that came later is told. So the order of events is that of their times, wherever a run is stopped.
			const passed = (): void => { this.#observers[i]!.catchUp(); stretch(); };
			const onCall = (c: Call): void => {
				const program = pathOf(c.tgid);
				stretch(); // the observer has just read what the kernel noted
				if (c.killed) return; // it shows as an exit
				if (c.tgid === 1 || !this.#sides[i]!.begun) return; // the init, which is rekernel's
				if (c.name === "start") { if (wanted(program)) say({ type: "start", t: c.t, machine: name, program, pid: c.tgid, ...parent(c.tgid), argv: c.paths, env: c.given.map((g) => new TextDecoder().decode(g)) }); return; }
				if (c.name === "counter" || !wanted(program)) return;
				this.#blind(c, program);
				say({ type: "call", t: c.done < 0 ? this.#observers[i]!.now() : c.done, machine: name, name: c.name, program, pid: c.tgid, tid: c.tid, began: c.t, args: c.args, ret: c.ret === undefined ? undefined : Number(c.ret), error: errno(c.ret === undefined ? undefined : Number(c.ret), os), file: c.files[0], address: addressIn(c), files: c.files, paths: c.paths, given: c.given, got: c.got, cut: c.cut, noData: c.noData, ...(os === "linux" ? {} : { os }), ...(c.rule === undefined ? {} : { rule: c.rule }) });
			};
			const onProcess = (e: ProcessEvent): void => {
				stretch();
				if (e.what === "exec" && own(e.path)) this.#sides[i]!.begun = true;
				// The init is rekernel's from here on. Whatever has run another program since then is the machine's, also with a copy of rekernel's own.
				if (e.what === "exec" && e.tgid === 1 && own(e.path) && side().rules && !side().ruled) { side().ruled = true; (this.#observers[i] as Observer).afresh(1); }
				if (!wanted(e.path) || e.tgid === 1 || !this.#sides[i]!.begun) return;
				const t = Math.max(e.t, side().last);
				if (e.what === "exit") say({ type: "exit", t, machine: name, program: e.path, pid: e.tgid, ...(e.code & 127 ? { code: 128 + (e.code & 127), signal: e.code & 127 } : { code: e.code >> 8 & 255 }) });
				else if (w.calls === false) say({ type: "start", t, machine: name, program: e.path, pid: e.tgid, ...parent(e.tgid) });
			};
			const sampled = { want: (tgid: number): boolean => tgid !== 1 && !!this.#sides[i]!.begun && wanted(pathOf(tgid)), file: (path: string) => this.#elf(i, path), onSample: (program: string, stack: Place[]): void => this.#tally!.add(name, program, stack) };
			return {
				name, image: this.#b.images[i]!, faults: faults[name], memory: memories[i], jit: this.#b.spec.machines[name]!.jit,
				observer: () => {
					side().missed += this.#observers[i]?.missed ?? 0;
					const known = side().known;
					if (whole) {
						side().known = undefined;
						return (this.#observers[i] = new WholeObserver({ os, facts: whole.json, known, programs: wanted, calls: w.calls === false ? false : { maxData: w.data ?? 4096, onCall }, onProcess, ...(w.profile ? { profile: { every: w.profile, ...sampled } } : {}) }));
					}
					const o: Observer = new Observer({
						recorder: this.#b.kernels[i]!.recorder, known, classes: w.compare ? undefined : [], calls: w.calls === false && !side().rules ? false : { maxData: w.data ?? 4096, onCall }, distinct: !w.repeats,
						...(side().rules ? { gate: gateOf(() => side().rules, { nameless: () => { this.#unseen[NAMELESS] = (this.#unseen[NAMELESS] ?? 0) + 1; }, mine: (tgid) => !!side().ruled && o.lineage(tgid).some((p) => !own(p)), program: (tgid) => o.program(tgid), lineage: (tgid) => o.lineage(tgid) }) } : {}),
						size: w.compare ? undefined : { buffer: 4, sites: 4, repeats: 4 },
						programs: (p) => (w.calls !== false && !own(p.path)) || compared(p.path), code: (file, p) => compared(p.path) && file === p.path,
						onProcess,
						onRecords: (bytes) => { for (const r of o.decode([bytes], whose)) say({ type: "compare", t: Math.max(side().since, side().last), machine: name, program: pathOf(r.tgid), pid: r.tgid, tid: r.tid, file: r.file, offset: r.offset, a: r.a, b: (r.kind === "load" || r.kind === "cas") && r.op & 1 ? undefined : r.b, taken: r.taken, record: r }); },
					});
					side().known = undefined;
					this.#observers[i] = o;
					if (w.layer && w.profile) throw new Error("watch: a layer and a profile at once: the layer sees where the programs are, too");
					if (w.layer) return w.layer({ world: this, machine: name, observer: o });
					if (!w.profile) return o;
					const { sampler } = this.#b.kernels[i]!;
					if (!sampler) throw new Error(`watch.profile: the kernel of ${name} comes without a \`sampler\``);
					this.#profilers[i]?.flush(); // that of the machine before a power cut
					return (this.#profilers[i] = new Profiler(o, {
						sampler, every: w.profile, ...sampled,
					}));
				},
				onDevice: (d) => {
					passed();
					if (d.what === "submit") say({ type: "disk", state: "submit", t: d.t, machine: name, id: d.id, op: d.op, offset: d.offset, bytes: d.bytes, ...(d.data ? { data: copyOf(d.data) } : {}) });
					else if (d.what === "done") say({ type: "disk", state: "done", t: d.t, machine: name, id: d.id, op: d.op, offset: d.offset, bytes: d.bytes, error: d.error, inCache: d.unflushed });
					else if (d.what === "jump") { const { tid, tgid } = this.#observers[i]!.last, program = pathOf(tgid); say({ type: "interrupt", t: d.t, machine: name, ns: d.ns, ...(tid < 0 || own(program) ? {} : { program, pid: tgid, tid }) }); }
					else {
						const m = this.#core.nodes.get(name)!;
						say({ type: "power", t: d.t, machine: name, mode: d.mode, inCache: m.disks.reduce((n, x) => n + x.cache.length, 0), underWay: m.queue.h.filter((e) => e.kind === "blk" && e.op === 1).length });
						Object.assign(this.#sides[i]!, { console: { line: "", frame: null }, up: false, begun: false, ruled: undefined, ended: undefined });
					}
				},
				onConsole: (s, t) => { passed(); split(this.#sides[i]!.console, s, (text) => say({ type: "output", t, machine: name, text }), (f) => this.#answer(f, i)); },
			};
		});
	}
	#firstFaults(): Record<string, NodeSpec["faults"]> { return Object.fromEntries(this.#b.names.map((n) => [n, faultsOf(this.#b.spec.machines[n]!.faults)])); }
	/** Data that went another way than through the buffers of a call. */
	#blind(c: Call, program: string): void {
		if (c.rule !== undefined) return;
		const note = (what: string): void => { const k = `${program}: ${what}`; this.#unseen[k] = (this.#unseen[k] ?? 0) + 1; };
		if (c.name === "mmap" && c.args[3]! & 1n && c.args[2]! & 2n && c.ret !== undefined && !errno(Number(c.ret))) note(`${Number(c.args[4]! & 0xffffffffn) === 0xffffffff ? "shared memory" : "a file"} mapped to be written, without a call for each write`);
		else if (/^call_42[567]$/.test(c.name)) note("io_uring");
		else if (c.noData && /^(call_\d+|sendfile|splice|tee|vmsplice|copy_file_range|aio_\w+|lio_listio)$/.test(c.name)) note(c.name.startsWith("call_") ? `system call ${c.name.slice(5)}, which this version doesn't know` : `data moved by ${c.name}`);
	}
	#frame(f: { from: string; to: string; t: number; arrives: number; fate: "ok" | "lost" | "cut"; copies: number; corrupt: boolean; bytes: Uint8Array }): void {
		const i = this.#b.names.indexOf(f.from), side = this.#sides[i]!;
		side.last = Math.max(side.last, f.t);
		this.#emit({ type: "frame", t: f.t, machine: f.from, to: f.to, arrives: f.arrives, fate: f.fate, copies: f.copies, corrupt: f.corrupt, bytes: f.bytes }, i);
	}
	#answer([kind, id, ...rest]: string[], i: number): void {
		const r = this.#replies.get(Number(id));
		if (kind === "up") { this.#sides[i]!.up = true; this.#soon(); }
		if (kind === "bad") { this.#thrown ??= { e: new Error(`${this.#b.names[i]}: ${id ? [id, ...rest].join(" ") : "the files didn't fit in the machine's memory. Leave out `memory`, or give it more"}`) }; this.#soon(); }
		if (!r || (kind !== "out" && kind !== "end" && kind !== "lost")) return;
		if (kind === "out") r.out.push(rest[0]!);
		else if (kind === "lost") { r.lost = true; this.#soon(); }
		else {
			r.reply = { code: Number(rest[0]), output: new TextDecoder().decode(Uint8Array.from(atob(r.out.join("")), (c) => c.charCodeAt(0))) };
			this.#soon();
		}
	}
	#emit(e: Event, i: number): void {
		if (this.#alone) this.#hand(e);
		else this.#pending.push({ e, i, n: this.#n++ });
	}
	/** A snapshot is being taken: a machine that stopped before all its programs did would refuse it. */
	#taking = false;
	/** With one machine, stop as soon as it can. With several, the window has to be finished. */
	#soon(): void { if (this.#alone && !this.#taking) for (const m of this.#core.nodes.values()) m.stopSoon(); }
	#hand(e: Event): void {
		if (e.type === "output") this.#line = e;
		if (e.type === "power") { const i = this.#due.findIndex((d) => d.machine === e.machine && d.at <= e.t); if (i >= 0) this.#due.splice(i, 1); }
		if (e.type === "end") this.#sides[this.#b.names.indexOf(e.machine)]!.ended = `has ended (${e.kind}${e.message ? `: ${e.message.split("\n")[0]}` : ""})`;
		if (this.#watch.keep !== 0) this.events.push(e);
		const keep = this.#watch.keep ?? 100_000;
		if (!keep) this.dropped++;
		if (this.events.length > keep * 1.25 + 16) this.dropped += this.events.splice(0, this.events.length - keep).length;
		const ps = this.#b.spec.properties ?? [];
		try { this.#ask(e, ps); } catch (x) { this.fault ??= { e: x }; this.#thrown ??= { e: x }; this.#soon(); }
		try {
			for (const l of this.#listeners) if (l.type === "all" || l.type === e.type) l.f(e);
			if (this.#stop && !this.#hit && now(this.#stop(e), "the function that says where to stop")) { this.#hit = e; this.#soon(); }
		} catch (x) { this.#thrown ??= { e: x }; this.#soon(); } // the caller's fault, not the machine's: the world can go on
	}
	/** @internal What a property threw. Its state is wrong from then on, so no run with it is a pass, whoever caught the error. */ fault: { e: unknown } | null = null;
	#ask(e: Event, ps: Property[]): void {
		ps.forEach((p, i) => {
			if (p.kind === "sometimes") { if (!this.#found[i] && now(p.check(e, this.#states[i]), `the property ${JSON.stringify(p.name)}`)) this.#found[i] = true; return; }
			if (this.#broken.has(p.name)) return;
			const message = p.check(e, this.#states[i]);
			if (message !== undefined && message !== true && typeof message !== "string") throw new TypeError(`the property ${JSON.stringify(p.name)} answered with ${isPromise(message) ? "a promise, and it can't wait" : said(message)}: an \`always\` answers with a text if it is broken, with true if it held, and with nothing if the event doesn't matter to it`);
			if (message !== undefined) this.#judged[i]!++;
			if (typeof message === "string") { this.#broken.add(p.name); this.violations.push({ property: p.name, message, t: e.t, event: e }); this.#soon(); }
		});
	}
	/** Hand out what all machines have reached. `window`: they stand where one of the network's ends, which follows from the machines and not from who stops them. */
	#deliver(all = false, window = false): void {
		for (const [i, o] of this.#observers.entries()) {
			o.catchUp();
			// Otherwise a machine that only computes would tell of a time that is long over.
			if (window && this.#watch.compare && !this.#alone) { o.flush(); this.#sides[i]!.since = Math.max(this.#sides[i]!.since, this.#core.t); }
		}
		for (const [k, s] of this.#core.state) if (s.exit) {
			const i = this.#b.names.indexOf(k), side = this.#sides[i]!;
			if (!side.ended) { side.ended = "has ended"; this.#emit({ type: "end", t: Math.max(s.vtime, side.last), machine: k, kind: s.exit.kind, message: s.exit.message }, i); }
		}
		if (!this.#pending.length) return;
		const t = this.#core.t, now = all ? this.#pending : this.#pending.filter((p) => p.e.t <= t);
		this.#pending = all ? [] : this.#pending.filter((p) => p.e.t > t);
		for (const { e } of now.sort((a, b) => a.e.t - b.e.t || a.i - b.i || a.n - b.n)) this.#hand(e);
	}

	// ---- looking ----------------------------------------------------------------------------------------------------------------------

	/** Virtual time in ns: every machine has reached it. */
	get t(): number { return this.#core.t; }
	/** The newest one that it was given: at the boot, by branch() or by reseed(). */
	get seed(): string { for (const s of this.#steps.toReversed()) if ((s.do === "reseed" || s.do === "branch") && s.seed !== undefined) return s.seed; return this.#boot; }
	get machines(): string[] { return [...this.#b.names]; }
	/** The names of the `sometimes` properties that have happened. */
	get found(): string[] { return (this.#b.spec.properties ?? []).filter((_, i) => this.#found[i]).map((p) => p.name); }
	/** By property of the kind `always`: how many events it judged in this world since it was made. */
	get judged(): Record<string, number> { return Object.fromEntries((this.#b.spec.properties ?? []).flatMap((p, i) => (p.kind === "always" ? [[p.name, this.#judged[i]!]] : []))); }
	/** System calls of the watched programs that haven't ended, the oldest first: which thread waits for what, and since when. A deadlock shows here, and in no event. */
	get waiting(): Waiting[] {
		return this.#b.names.flatMap((machine, i) => (this.#observers[i]?.waiting ?? []).flatMap((c): Waiting[] => {
			const program = this.#observers[i]!.program(c.tgid) ?? "?", w = this.#watch;
			return c.tgid === 1 || program.startsWith(OWN) || (w.programs && !w.programs.includes(program)) ? [] : [{ machine, name: c.name, program, pid: c.tgid, tid: c.tid, began: c.t, args: c.args, file: c.files[0], address: addressIn(c), files: c.files, paths: c.paths, given: c.given }];
		})).sort((a, b) => a.began - b.began);
	}
	/** Where the watched programs spent their instructions since this world was made: a branch starts with nothing. Asked for with `watch.profile`. */
	profile(): Profile {
		if (!this.#tally) throw new Error("profile(): nobody has looked. Say how often to, at boot(), branch(), rewind() or replay(): `watch: { profile: 10_000 }` takes a sample in every 10,000 instructions");
		if (this.#going) throw new Error(BUSY);
		for (const p of this.#profilers) p?.flush();
		return this.#tally.profile();
	}
	#elf(i: number, path: string): Elf | undefined { const b = this.#b.data[i]!(path); if (b && !elves.has(b)) elves.set(b, Elf.of(b)); return b && elves.get(b); }
	/** @internal The programs that a path leads to, on any machine. */ real(path: string): string[] { return this.#b.programs.flatMap((f) => f(path) ?? []); }
	/** Power cuts that were asked for with `at` and are still to come. */
	get due(): readonly { machine: string; at: number }[] { return this.#due; }
	/** The rules of a machine, and how far they are: `seen` says how often the conditions of one held for a call that no rule before it had decided, and `applied` how often it then decided. One that was never applied has tested nothing. */
	rules(machine: string): { name: string; seen: number; applied: number }[] { this.#known(machine); const s = this.#sides[this.#b.names.indexOf(machine)]!.rules; return s ? s.rules.map((r, i) => ({ name: r.name, seen: s.seen[i]!, applied: s.applied[i]! })) : []; }
	/** What the watched programs did that `events` can't show, and how often: data that moved without passing through a call. A property about it proves nothing. */
	get unseen(): Record<string, number> {
		const missed = this.#observers.reduce((n, o, i) => n + o.missed + this.#sides[i]!.missed, 0);
		return { ...this.#unseen, ...(missed ? { "bytes of the kernel's own record, so programs may be missing or have another's name": missed } : {}) };
	}
	/** Call `f` for every event of a type from now on, or for "all". Look only: whatever you do to the world belongs between two calls of run(). */
	on<T extends Event["type"] | "all">(type: T, f: (e: T extends Event["type"] ? EventOf<T> : Event) => void): () => void {
		if (type !== "all" && !TYPES.includes(type)) throw new TypeError(`on(): there are no events of the type ${JSON.stringify(type)}, but of ${TYPES.join(", ")}, and "all"`);
		const l = { type, f };
		this.#listeners.push(l);
		return () => void this.#listeners.splice(this.#listeners.indexOf(l), 1);
	}
	/** A hash of everything: all memory, disks, clocks, frames on their way. */
	async digest(): Promise<string> { return withRules((await this.#core.digest()).hash, this.#sides); }
	/** The disk of a machine as it stands: what its base image and all completed writes make. Good until the world goes on. To make an image: `sync` in the machine first. */
	disk(machine: string): Paged {
		this.#known(machine);
		const d = this.#core.nodes.get(machine)!.disks[0];
		if (!d) throw new Error(`${machine} has no disk`);
		return { length: d.size, id: d.digest(), read: (offset, into) => d.read(offset, into) };
	}
	/** By machine, with the count of instructions that its programs have executed. */
	async digests(): Promise<Record<string, Digest>> { return (await this.#core.digest()).nodes; }
	/** A whole number from 0 up to but not `n`, drawn from the seed: for a script that makes choices of its own. */
	random(n: number): number {
		if (!Number.isInteger(n) || n < 1 || n > 2 ** 53) throw new RangeError(`random(n) draws a whole number below n, which is one from 1 to 2 ** 53, not ${n}`);
		const draws = n > 2 ** 32 ? 2 : 1;
		const last = this.#steps.at(-1), mark = this.#mark();
		// A step, so that a world that is made again goes on with the next number and not with the first.
		if (last?.do === "random" && last.at === mark.at && last.insns === mark.insns) this.#steps[this.#steps.length - 1] = { ...last, n: last.n + draws }; else this.#steps.push({ ...mark, do: "random", n: draws });
		return draws === 2 ? Math.floor(((this.#random.u32() * 2 ** 21 + (this.#random.u32() >>> 11)) / 2 ** 53) * n) : this.#random.below(n);
	}

	// ---- running ----------------------------------------------------------------------------------------------------------------------

	/** Let the machines run, `for` some time or `until` a moment, or shorter: see Stop. Where you stop never changes what happens. */
	run(o: RunOptions): Promise<Stop> { return this.#mind(this.#run(o)); }
	/** Keeps what is under way, so that dispose() can wait for it. */
	#mind<T>(p: Promise<T>): Promise<T> { const q = p.finally(() => this.#open.delete(q)); this.#open.add(q); return q; }
	/** @internal Calls that haven't ended yet. */ get open(): number { return this.#open.size; }
	/** @internal It changes whenever the machines get further. */ get pulse(): string { return this.#over ? "" : `${this.t} ${this.#insns()} ${this.#steps.length}`; }
	async #run(o: RunOptions): Promise<Stop> {
		known("run", o, "run()");
		if ((o.for === undefined) === (o.until === undefined)) throw new TypeError(`run() needs a limit in virtual time, either { for: "10s" } or { until: "10s" }: a machine that waits for something can wait for ever`);
		const until = o.until !== undefined ? ns(o.until) : this.t + ns(o.for!);
		if (this.violations.length > this.#told) return { why: "violation", violation: this.violations[this.#told++]! };
		this.#stop = o.stop ?? null;
		this.#hit = null;
		try { return await this.#go(until, o.signal, () => (this.violations.length > this.#told ? { why: "violation", violation: this.violations[this.#told++]! } : this.#hit ? { why: "event", event: this.#hit } : null)); } finally { this.#stop = null; }
	}
	/**
	 * Let the machines run until something happens that the test needs, and answer with that event. It sees only what happens from now on. If it hasn't within `for` (default "10s", in virtual time), this throws
	 * `NotReached`, which makes a run of explore() inconclusive and never a pass. If that would be the software's fault, say so: with `orFail` the run fails, with that text.
	 */
	waitFor<T extends Event>(what: (event: Event) => event is T, o?: { for?: Time; orFail?: string; signal?: AbortSignal }): Promise<T>;
	waitFor(what: (event: Event) => boolean | undefined | void, o?: { for?: Time; orFail?: string; signal?: AbortSignal }): Promise<Event>;
	waitFor(what: (event: Event) => boolean | undefined | void, o: { for?: Time; orFail?: string; signal?: AbortSignal } = {}): Promise<Event> { return this.#mind(this.#waitFor(what, o)); }
	async #waitFor(what: (event: Event) => boolean | undefined | void, o: { for?: Time; orFail?: string; signal?: AbortSignal }): Promise<Event> {
		if (typeof what !== "function") throw new TypeError("waitFor() needs a function that answers true for an event: printed(\"ready\"), or (e) => e.type === \"power\"");
		known("waitFor", o, "waitFor()");
		const limit = o.for ?? "10s", r = await this.#run({ for: limit, stop: what, signal: o.signal });
		if (r.why === "event") return r.event;
		if (r.why === "violation") throw new Violated(r.violation);
		const said = r.why === "ended" ? "all machines ended first" : `it didn't come within ${show(ns(limit))}`, line = this.#line, heard = line ? `. The last line that a program printed, at ${show(line.t)}: ${line.machine}: ${line.text.slice(0, 200)}` : "", name = what.name || what.toString().replace(/\s+/g, " ");
		throw o.orFail === undefined ? new NotReached(`waited in vain for ${name.length > 100 ? `${name.slice(0, 100)}...` : name}: ${said}${heard}`) : new Error(`${o.orFail} (${said}${heard})`);
	}
	async #go<T>(until: number, signal: AbortSignal | undefined, done: () => T | null): Promise<T | { why: "time" } | { why: "ended" }> {
		if (this.#going) throw new Error(BUSY);
		this.#going = true;
		try { return await this.#slices(until, signal, done); } finally { this.#going = false; }
	}
	#throw(): void { if (this.#thrown) { const { e } = this.#thrown; this.#thrown = null; throw e; } }
	async #slices<T>(until: number, signal: AbortSignal | undefined, done: () => T | null): Promise<T | { why: "time" } | { why: "ended" }> {
		let slice = 10e6;
		for (;;) {
			if (this.#over) throw new Error("the world was disposed of");
			signal?.throwIfAborted();
			let r: T | null = null;
			const before = this.#insns(), why = this.t >= until ? "time" : await this.#core.run({ until: Math.min(until, this.t + slice), stop: () => { this.#deliver(false, true); return !!this.#thrown || (r = done()) !== null; } });
			for (const o of this.#observers) o.flush();
			this.#deliver(why === "exit");
			this.#throw();
			r ??= done();
			if (r !== null) return r;
			if (why === "exit") return { why: "ended" };
			if (this.t >= until) return { why: "time" };
			// Let the caller's own timers and signals have a turn. How long a slice is changes nothing in the machines.
			const did = this.#insns() - before;
			slice = did < 2e6 ? Math.min(slice * 2, 60e9) : did > 8e6 ? Math.max(slice / 2, 1e6) : slice;
			slice = Math.round(slice);
			await pace.breathe();
		}
	}
	#insns(): number { let n = 0; for (const m of this.#core.nodes.values()) n += m.icount; return n; }

	// ---- acting -----------------------------------------------------------------------------------------------------------------------

	#mark(): { at: number; insns: number; ended?: true } { return { at: this.t, insns: this.#insns(), ...this.#ended() }; }
	/** A machine on its own ends without time going on, so a replay that goes on to that moment stops before the end. It has to be told. */
	#ended(): { ended?: true } { return this.#b.names.length === 1 && this.#core.state.get(this.#b.names[0]!)!.exit ? { ended: true } : {}; }
	#known(...names: string[]): void { for (const n of names) if (!this.#b.names.includes(n)) throw new Error(`no machine ${JSON.stringify(n)}: there are ${this.#b.names.join(", ")}`); }
	/** @internal */ async apply(s: Step): Promise<void> {
		if (this.#going) throw new Error(BUSY);
		const mine = { ...s, ...this.#mark() } as Step;
		switch (s.do) {
			case "input":
				this.#core.nodes.get(s.machine)!.input(s.data, s.when);
				this.#execs = Math.max(this.#execs, Number.parseInt(s.data, 10));
				break;
			case "power":
				if (s.when === null) {
					const i = this.#b.names.indexOf(s.machine), was = this.#sides[i]!, m = this.#core.nodes.get(s.machine)!, inCache = m.disks.reduce((n, x) => n + x.cache.length, 0);
					await this.#core.crash(s.machine, s.mode);
					this.#deliver();
					// A machine that had ended has no power to lose, and says nothing. It starts again all the same.
					if (was.ended) { Object.assign(was, { console: { line: "", frame: null }, up: false, begun: false, ruled: undefined, ended: undefined }); this.#hand({ type: "power", t: Math.max(this.t, was.last), machine: s.machine, mode: s.mode, inCache, underWay: 0 }); }
				} else { await this.#core.crashAt(s.machine, s.when, s.mode); this.#due.push({ machine: s.machine, at: s.when }); }
				break;
			case "partition": this.#core.partition(s.a, s.b, s.oneWay); break;
			case "heal": this.#core.heal(); break;
			case "reseed": this.#core.reseed(s.seed); this.#random = new Prng(String(this.#core.opts.seed), "rekernel/random"); this.#luck(); break;
			case "rules": this.#rule(s.rules); break;
			case "random": for (let i = 0; i < s.n; i++) this.#random.u32(); break;
			default: throw new Error(`step ${s.do}`);
		}
		this.#steps.push(mine);
	}
	/**
	 * Run a shell command on a machine while the world goes on, and answer with its exit code and what it printed. It is an input, and it takes
	 * the machine's time: to only have a look, do it on a branch of a snapshot.
	 */
	exec(machine: string, script: string, o: { for?: Time; signal?: AbortSignal } = {}): Promise<Reply> { return this.#mind(this.#exec(machine, script, o)); }
	async #exec(machine: string, script: string, o: { for?: Time; signal?: AbortSignal }): Promise<Reply> {
		this.#known(machine);
		known("exec", o, "exec()");
		if (this.#going) throw new Error(BUSY);
		if (typeof script !== "string") throw new TypeError(`exec() takes a command as one text, for a shell: "ls -l /data", not ${JSON.stringify(script)}`);
		if (script.includes("\0")) throw new TypeError("a command can't have a NUL in it");
		if (new TextEncoder().encode(script).length > COMMAND_MAX) throw new RangeError(`a command has at most ${COMMAND_MAX} bytes. Put a script into \`files\` and run that`);
		const id = this.#execs + 1, r: Answer = { out: [] }, until = this.t + ns(o.for ?? "60s");
		const side = (): Side => this.#sides[this.#b.names.indexOf(machine)]!, up = (): boolean => side().up && !side().ended;
		let dark = false;
		const off = this.on("power", (e) => { if (e.machine === machine) { dark = true; this.#soon(); } }), gone = (): string => (dark ? "lost power" : side().ended ?? "");
		try {
			if (!up()) await this.#go(until, o.signal, () => (up() || side().ended ? true : null));
			dark = false;
			this.#replies.set(id, r);
			if (up()) await this.apply({ ...this.#mark(), do: "input", machine, when: this.#core.now(machine), data: command(id, script) });
			await this.#go(until, o.signal, () => r.reply ?? (r.lost || gone() || null));
		} finally { this.#replies.delete(id); off(); }
		if (r.lost) throw new ExecFailed(`${machine}: a program has deleted /.rekernel or what is in it, and exec() works through that. Before the command, or with it: ${script.split("\n")[0]}`);
		if (!r.reply) throw new ExecFailed(`${machine} ${gone() || `hasn't finished within ${show(ns(o.for ?? "60s"))}`}: ${script.split("\n")[0]}`);
		return r.reply;
	}
	/**
	 * Cut the power of a machine, now or at a later moment, whatever it is doing then. It boots again at once, from what its disk kept. What a
	 * flush covered is safe. For each other write, the mode "torn" (the default) lets the seed choose between all of it, nothing and some of its sectors;
	 * "drop" loses it and "keep" keeps it.
	 */
	async powerCut(machine: string, o: { at?: Time; mode?: PowerMode } = {}): Promise<void> {
		this.#known(machine);
		known("powerCut", o, "powerCut()");
		if (o.mode !== undefined && !["torn", "drop", "keep"].includes(o.mode)) throw new TypeError(`powerCut(): mode is "torn", "drop" or "keep", not ${JSON.stringify(o.mode)}`);
		const at = o.at === undefined ? null : ns(o.at), now = this.#core.now(machine);
		if (at !== null && at < this.t) throw new RangeError(`powerCut: ${show(at)} is past, the world is at ${show(this.t)}`);
		await this.apply({ ...this.#mark(), do: "power", machine, when: at === null ? null : Math.max(at, now), mode: o.mode ?? "torn" });
	}
	/** Cut the network between two groups of machines, or only from the first to the second. Frames on their way still arrive. */
	async partition(a: string | string[], b: string | string[], o: { oneWay?: boolean } = {}): Promise<void> {
		const x = [a].flat(), y = [b].flat();
		this.#known(...x, ...y);
		known("partition", o, "partition()");
		const both = x.find((n) => y.includes(n));
		if (!x.length || !y.length || both) throw new Error(`partition() needs two groups with no machine in both${both ? `: ${both} is` : ", and one of them is empty"}`);
		await this.apply({ ...this.#mark(), do: "partition", a: x, b: y, oneWay: !!o.oneWay });
	}
	/** Mend all links. */
	async heal(): Promise<void> { await this.apply({ ...this.#mark(), do: "heal" }); }

	/**
	 * Other rules for a machine from here on, in place of all that it had. They start to count anew. A call that is under way goes on. The machine must have been booted with `rules`, if only an empty list: the
	 * names of open files are followed from the start, or not at all.
	 */
	async setRules(machine: string, rules: readonly Rule[]): Promise<void> { this.#known(machine); await this.apply({ ...this.#mark(), do: "rules", rules: rulesFor(this.#b, { [machine]: rules }, "setRules()") }); }

	/**
	 * New luck from here on: interruptions, the network, disks and random(). With rewind(), it answers what else could have happened: `(await world.rewind(t)).reseed(2)`.
	 * Unlike a snapshot, it doesn't stop the programs. The random pool of rekernel's own kernel (/dev/urandom) stays: only a branch() with a seed gives that new bytes. Unmodified kernels get new ones here, too.
	 */
	async reseed(seed: string | number): Promise<void> { await this.apply({ ...this.#mark(), do: "reseed", seed: seedOf(seed, "reseed()") }); }

	// ---- moments ----------------------------------------------------------------------------------------------------------------------

	/**
	 * Take the whole world as data. This world goes on from it too, so a branch without a seed does just what this one does. To take it, every
	 * program is stopped for a moment, as SIGSTOP would: that takes some virtual time, waiting system calls are interrupted once, and another thread may be the next to run. It is an
	 * input like any other. So take it where the programs wait, and not in the middle of the race that you look for: for that there is reseed().
	 */
	async snapshot(): Promise<Snapshot> {
		if (this.#going) throw new Error(BUSY);
		const dead = this.#sides.findIndex((x) => x.ended);
		if (dead >= 0) throw new SnapshotRefused(`${this.#b.names[dead]} ${this.#sides[dead]!.ended}. A snapshot needs all machines on: powerCut() starts it again, and rewind() goes back to before it ended`);
		this.#b.spec.properties?.forEach((p, i) => plain(this.#states[i], `the state of the property ${JSON.stringify(p.name)}`));
		const mark = this.#mark();
		this.#taking = true;
		const core = await this.#core.snapshot().catch((e: unknown) => { if (e instanceof SnapshotRefused) return e; throw e; }).finally(() => { this.#taking = false; }), refused = core instanceof SnapshotRefused;
		for (const o of this.#observers) o.flush(); // what programs did before it is an event of this world, and not of each copy
		for (const p of this.#profilers) p?.flush();
		this.#deliver(false, true);
		this.#steps.push({ ...mark, do: "snapshot", ...(refused ? { refused: true } : {}) });
		if (refused) { this.#throw(); throw core; }
		const sides = this.#sides.map((s, i): Side => ({ known: this.#observers[i]!.known(), console: { ...s.console }, up: s.up, begun: s.begun, last: s.last, since: s.since, missed: s.missed + this.#observers[i]!.missed, ...(s.rules ? { rules: structuredClone(s.rules), ruled: s.ruled } : {}) }));
		const s = new Snapshot(this.#b, core, { sides, ahead: this.#pending.map(({ e, i }) => structuredClone({ e, i })), states: Object.fromEntries((this.#b.spec.properties ?? []).map((p, i) => [`${p.kind} ${p.name}`, { state: structuredClone(this.#states[i]), found: this.#found[i]! }])), unseen: { ...this.#unseen }, due: structuredClone(this.#due), violations: structuredClone(this.violations), random: this.#random.state(), execs: this.#execs, steps: [...this.#steps], seed: this.#boot, machines: this.#b.id }, this.#watch);
		await this.#continue(s);
		this.#throw(); // a property saw the last events only now
		return s;
	}
	/**
	 * Another world that goes on from here, while this one stays: snapshot() and one branch of it. To try many futures of the same moment, take the
	 * snapshot once and branch from that.
	 */
	async branch(o: BranchOptions = {}): Promise<World> { return (await this.snapshot()).branch(o); }
	/** Swap the machines for the ones that the snapshot gives, so that this world and its branches are the same. */
	async #continue(s: Snapshot): Promise<void> {
		const memories = [...this.#core.nodes.values()].map((m) => m.memory);
		await this.#core.dispose();
		this.#sides = structuredClone(s.extra.sides);
		this.#observers = []; this.#profilers = [];
		this.#core = await Core.restore<Machine>(s.core, { nodes: this.#nodes({}, memories), alone: this.#alone, trace: false, onFrame: (f) => this.#frame(f) });
		this.#latest = s;
	}
	/** This run so far, as data that JSON can hold: `replay(recipe, machines)` makes it again, in another process and on another computer. */
	async recipe(): Promise<Recipe> { return { rekernel: RUN, kernel: this.#b.on, machines: this.#b.id, seed: this.#boot, steps: structuredClone(this.#steps), t: this.t, ...this.#ended(), digest: await this.digest() }; }
	/** @internal */ static async replay(r: Recipe, spec: WorldSpec, kernel: Kernel, o: { until?: Time; watch?: Watch } = {}): Promise<World> {
		known("replay", o, "replay()");
		const b = await build(spec, kernel);
		if (r.rekernel !== RUN) throw new Mismatch(`the recipe is from run version ${r.rekernel}, and this rekernel has ${RUN}: install the version that made it`);
		if (typeof r.digest !== "string") throw new Mismatch("the recipe has no digest, so nothing could say whether the run is the same");
		if (r.kernel !== b.on) throw new Mismatch(`the recipe is for kernel ${r.kernel}, not ${b.on}`);
		if (r.machines !== b.id) throw new Mismatch("the recipe is for other machines: other files, disks, memory, faults, rules or network");
		const until = o.until === undefined ? r.t : ns(o.until), whole = o.until === undefined || until > r.t, w = await World.boot({ ...spec, watch: o.watch ?? spec.watch }, kernel, r.seed);
		const end = await w.#play(r.steps as Step[], Math.min(until, r.t), whole);
		if (!whole) return end;
		await end.#to(r.t, r.ended);
		const other = end.t !== r.t ? `it stands at ${show(end.t)}, not at ${show(r.t)}` : (await end.digest()) !== r.digest ? "it ends in another state" : "";
		if (other) throw new Mismatch(`this isn't the run that the recipe describes: ${other}. The recipe was changed, or this is a bug in rekernel, or a computer that computes wrongly`);
		if (until > r.t) await end.#to(until);
		return end;
	}
	async #to(t: number, ended?: true): Promise<void> { while (this.t < t || (ended && !this.#ended().ended && this.t === t)) { const s = await this.#go(this.t < t ? t : t + 1, undefined, () => null); if (s && s.why === "ended") break; } }
	/** Do `steps` again, each at its moment, and run up to `until`. `all`: also those of that very moment. Answers with the world that stands there: a branch is another one. */
	async #play(steps: Step[], until: number, all = false): Promise<World> {
		let w: World = this;
		for (const [i, s] of steps.entries()) {
			if (s.at > until || (s.at === until && !all)) break;
			await w.#to(s.at, s.ended);
			if (w.#insns() !== s.insns) throw new Mismatch(`the replay parted from the recording before step ${i + 1} (${s.do}), at ${show(s.at)}: ${w.#insns()} instructions, not ${s.insns}. That is a bug in rekernel, or a computer that computes wrongly`);
			if (s.do === "snapshot") {
				const got = await w.snapshot().catch((e: unknown) => { if (e instanceof SnapshotRefused) return null; throw e; });
				if (!got !== !!s.refused) throw new Mismatch(`the replay parted from the recording at step ${i + 1}: the snapshot at ${show(s.at)} ${got ? "was refused then" : "wasn't refused then"}`);
			}
			else if (s.do === "branch") {
				const from = w.#latest!, watch = w.#watch;
				await w.dispose();
				w = await World.from(from.built, from, { seed: s.seed, network: s.network, faults: s.faults, watch }, s.rules);
			} else await w.apply(s);
		}
		await w.#to(until);
		w.#told = w.violations.length;
		return w;
	}
	/**
	 * The same run as it was at an earlier moment, as a new world: this one stays where it is. It stands at `t` or shortly before it, never after: programs can only be
	 * stopped where they ask the kernel for something, and several machines where a window of the network ends. What you did to this one before that moment has been done to it, and what you did
	 * at that moment or later hasn't. (To go back to a snapshot itself, branch from it.) `watch`: look closer this time. That can't change what happens.
	 */
	async rewind(t: Time, o: { watch?: Watch } = {}): Promise<World> {
		known("rewind", o, "rewind()");
		const to = ns(t), watch = o.watch ?? this.#watch;
		if (to > this.t) throw new RangeError(`rewind: ${show(to)} is still to come, the world is at ${show(this.t)}`);
		// A program stops where it asks the kernel for something, and that can be after `to`. Then the moment before it is the one, and only a second replay finds it.
		const steps = this.#steps.filter((x) => x.at < to), last = steps.at(-1)?.at ?? 0;
		let w = await this.#back(steps, to, watch);
		if (w.t <= to) return w;
		const before = Math.max(w.#core.before, last);
		await w.dispose();
		w = await this.#back(steps, before, watch);
		if (w.t <= to) return w;
		// What was done last took until after `to` by itself, as a snapshot and a power cut do. It stands before that.
		await w.dispose();
		return this.#back(steps.filter((x) => x.at < last), last, watch);
	}
	async #back(steps: Step[], stand: number, watch: Watch): Promise<World> {
		// Watching from a snapshot on needs to know what was watched before it. Otherwise from the start. A profile is of all of the run, and a layer may be.
		const from = same(watch, this.#watch) && !watch.profile && !watch.layer ? [this.#latest, this.#origin].find((x) => x && (watch.calls === false || x.extra.sides.every((s) => s.known?.files)) && x.t <= stand && x.extra.steps.length <= steps.length) : undefined;
		if (from) return (await from.branch({ watch })).#play(steps.slice(from.extra.steps.length), stand, true);
		return (await World.boot({ ...this.#b.spec, watch }, this.#b.kernel, this.#boot)).#play(steps, stand, true);
	}
	/** Frees the machines' memory. The events stay. */
	async dispose(): Promise<void> {
		this.#over = true;
		// A call that nobody waited for ends first. That it fails now is nobody's surprise.
		const open = [...this.#open];
		for (const p of open) p.catch(() => {});
		await Promise.allSettled(open);
		await this.#core.dispose();
	}
	async [Symbol.asyncDispose](): Promise<void> { await this.dispose(); }
}
export const snapshotVersion = SNAPSHOT;

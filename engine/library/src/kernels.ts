// SPDX-License-Identifier: MIT
// Kernels that nobody has changed, as folders. rekernel's own kernel is one WebAssembly file, Linux with patches. The others are unmodified,
// and run in a computer of their own (engine/machine/src/whole.ts). What the library has to know of one is in kernel.json beside it.
import { type Facts, FOLLOWED } from "../../trace/src/outside.ts";
import { contentId } from "../../machine/src/util.ts";
import type { DiskSpec } from "../../machine/src/disk.ts";
import type { Luck } from "../../machine/src/whole.ts";
import { FREEBSD, type Guest, WHOLE_LINUX } from "./guest.ts";
import type { Kernel } from "./world.ts";

/** kernel.json. */
export interface KernelJson extends Facts {
	os: string; /** As people know it. */ name: string;
	/** Files beside it: the computer, the kernel, and what its system starts from. */ files: { machine: string; kernel: string; dtb?: string; /** Linux: an archive with its programs. */ initrd?: string; /** FreeBSD: its system, and the user's disk before anything is on it. Disks as pages(). */ root?: string; data?: string };
	/** Of the kernel's file. All addresses and offsets here are those of that build, and in another one they are wrong without a sign. */ sha256: string;
	/** For the command line, or the environment. */ args: string[];
	/** MiB that a machine without files needs, and at least. */ memory: number; least: number;
	/** Paths of the programs that a machine has without a root, and links to them. */ programs: string[]; links?: Record<string, string>;
	uart?: { burst: number; gap: number }; onPanic?: [string, number]; /** See Whole.pool. */ pool?: Luck[];
	/** Settings of the library that don't work on it, and why. */ lacks?: Record<string, string>;
	/** Those that do something else than on rekernel's own, and what. */ differs?: Record<string, string>;
}
/** What Kernel.whole is. */
export interface WholeKernel { json: KernelJson; files: Record<string, Uint8Array>; root?: DiskSpec; data?: DiskSpec }

/** This kernel can't do what was asked of it. rekernel says so before anything runs, and never does something else instead. */
export class Unsupported extends Error {
	override name = "Unsupported";
	/** What was asked for: a setting such as "watch.compare", or "boot". */ readonly setting: string;
	readonly reason: string;
	/** The kernel, by its name. */ readonly kernel: string;
	constructor(kernel: string, setting: string, reason: string) { super(`${setting}: ${kernel} can't do that. ${reason}`); this.kernel = kernel; this.setting = setting; this.reason = reason; }
}
/** True of all kernels that nobody has changed. */
const LACKS: Record<string, string> = {
	"watch.compare": "What a program compares is seen by an observer inside rekernel's own kernel, at each instruction. The computer that runs this one stops only at system calls and at samples. Leave it out, or use rekernel's own kernel",
	"watch.layer": "It would stand between the machine and the observer of rekernel's own kernel, and this kernel has another one",
	"rules": "A rule answers a call in place of the kernel, and the computer that runs this one only looks at calls. Use rekernel's own kernel",
	"jit": "It is a setting of the machine that rekernel's own kernel runs on",
	"compiled": "A program that was compiled ahead of time runs beside the machine, and rekernel's own kernel hands over to it. Put the arm64 program into `files`, or use rekernel's own kernel",
};
const DIFFERS: Record<string, string> = {
	"watch.profile": "Callers are found by frame pointers, or by Go's own table. A function that was compiled without a frame pointer is left out of the stack, or ends it",
	"memory": "This kernel needs more of it, so the default and the least are higher",
	"network": "A machine's card sends 64 bytes a nanosecond, keeps 64 MiB that wait for that, and drops what comes on top. No kernel gets there by itself. Frames under 14 or over 65,549 bytes are dropped, too. There is no event for either",
	"reseed": "The kernel's random numbers are new after it, too. On rekernel's own kernel /dev/urandom keeps its state",
	"snapshot": "It takes no time and stops no program, so it is never refused",
	"digests": "`icount` counts all instructions, the kernel's too, and each is a nanosecond. So a kernel's work takes virtual time, and a machine needs longer to start",
};
/** The systems that the library can start: their init, their disks, the way they are told of a network. */
export const GUESTS: Record<string, Guest> = { linux: WHOLE_LINUX, freebsd: FREEBSD };
/** Systems that run in the same computer, and that the library doesn't start yet. */
const NOT_YET: Record<string, string> = {
	illumos: "It boots in the same computer (engine/multi-os/illumos), but the library has no init, no disk and no observer for it. GUESTS in kernels.ts and LOOKS in outside.ts are the two places where they go",
};

/** Is it an image of the file system that the system expects on its disk? */
const IMAGE: Record<string, (b: Uint8Array) => boolean> = {
	linux: (b) => b[1024 + 56] === 0x53 && b[1024 + 57] === 0xef,
	freebsd: (b) => [0x19, 0x01, 0x54, 0x19].every((x, i) => b[65536 + 1372 + i] === x), // UFS2
};
export function image(k: Kernel, b: Uint8Array): void { if (!IMAGE[k.os]!(b)) throw new Unsupported(k.name ?? k.os, "disk", `These bytes aren't an image with ${k.os === "freebsd" ? "UFS2, which is what it mounts" : "ext4"}`); }

/** 4 KiB pages that aren't zero: how many, their numbers, and the pages, as 32 bit numbers of the little end first. The rest of the disk is holes. */
export function pages(b: Uint8Array, size: number, hash: any): DiskSpec {
	const dv = new DataView(b.buffer, b.byteOffset, b.length), n = b.length < 4 ? NaN : dv.getUint32(0, true), at = 4 + 4 * n;
	if (b.length !== at + 4096 * n) throw new Error("a disk in the kernel's folder is damaged or cut short: make the folder again");
	return { base: new Uint8Array(0), size, id: contentId(b, hash), pages: new Map(Array.from({ length: n }, (_, i) => [dv.getUint32(4 + 4 * i, true), b.subarray(at + 4096 * i, at + 4096 * (i + 1))])) };
}
export const SIZE = 2 ** 30;

/** A kernel from its folder. `read` gives the bytes of a file in it. */
export async function kernelFrom(read: (file: string) => Promise<Uint8Array>, parts: Pick<Kernel, "hash" | "recorder" | "sampler">): Promise<Kernel> {
	const text = await read("kernel.json"), json = JSON.parse(new TextDecoder().decode(text)) as KernelJson;
	if (typeof json?.os !== "string" || !json.files) throw new Error("kernel.json isn't one that kernels/linux/build.sh or kernels/freebsd/build.sh made: make the folder again (kernels/README.md)");
	if (!GUESTS[json.os] || !FOLLOWED.includes(json.os)) throw new Unsupported(json.name ?? json.os, "boot", NOT_YET[json.os] ?? `The library knows ${Object.keys(GUESTS).join(" and ")}`);
	const names = Object.values(json.files), files = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await read(n)] as const)));
	const { machine, root, data } = json.files, is = [...new Uint8Array(await crypto.subtle.digest("SHA-256", files[json.files.kernel] as Uint8Array<ArrayBuffer>))].map((b) => b.toString(16).padStart(2, "0")).join("");
	if (is !== json.sha256) throw new Error(`kernel.json is of another build than the file ${json.files.kernel} beside it: it says sha256 ${json.sha256}, and the file has ${is}. Make the folder again (kernels/README.md)`);
	const id = contentId(new TextEncoder().encode([contentId(text, parts.hash), ...names.map((n) => contentId(files[n]!, parts.hash))].join(" ")), parts.hash);
	return {
		...parts, os: json.os as Kernel["os"], name: json.name, id, module: await WebAssembly.compile(files[machine] as Uint8Array<ArrayBuffer>), lacks: { ...LACKS, ...json.lacks }, differs: { ...DIFFERS, ...json.differs },
		whole: { json, files, ...(root ? { root: pages(files[root]!, SIZE, parts.hash) } : {}), ...(data ? { data: pages(files[data]!, SIZE, parts.hash) } : {}) },
	};
}
/** Throws if a kernel can't do something that a world asks for. */
export function check(k: Kernel, asked: Record<string, unknown>): void {
	for (const [setting, v] of Object.entries(asked)) if (v !== undefined && v !== false && !(Array.isArray(v) && !v.length) && k.lacks?.[setting]) throw new Unsupported(k.name ?? k.os, setting, k.lacks[setting]);
}

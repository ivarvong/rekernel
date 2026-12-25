// SPDX-License-Identifier: MIT
// What happens in a world, as one stream in the order of virtual time. Each event is plain data.
import { type Rec, explain as explainCompare } from "../../trace/src/observer.ts";
import { ERRORS } from "../../trace/src/freebsd.ts";
import { show } from "./time.ts";

interface Base {
	/** Virtual time in ns. For a system call, when it returned. */
	t: number;
	/** The machine it happened on. */
	machine: string;
}
/** A system call of a program, with the data that went in and out. */
export interface CallEvent extends Base {
	type: "call";
	/** Such as "write" or "fsync". */
	name: string;
	/** Path of the program, and its process and thread. */
	program: string; pid: number; tid: number;
	/** When it was made. `t` is when it returned. */
	began: number;
	/** The registers x0 to x5, as bigints: compare them with `0n`, not with `0`. Those that the call has no argument for hold anything. */
	args: bigint[];
	/** What it returned, as a number. Negative: an error. Undefined: it never did (exit). */
	ret?: number;
	/** Such as "ENOENT", if it failed. */
	error?: string;
	/** The file, socket or pipe that it was about, by the name it was opened with. */
	file?: string;
	/** The other side of a connect, accept, sendto or recvfrom, and what a bind asks for, if the call says it: "10.0.0.1:8080". */
	address?: string;
	/** All of them, for calls that take several paths. */
	files: (string | undefined)[];
	/** Paths among the arguments, as the program wrote them. */
	paths: string[];
	/** Bytes that the program handed to the kernel, one piece for each buffer. */
	given: Uint8Array[];
	/** Bytes that it got back. */
	got: Uint8Array[];
	/** Bytes of either that are left out, because they are over `watch.data` or couldn't be read. */
	cut: number;
	/** The call may have moved data that isn't here: sendfile, splice, most ioctls and a few others. */
	noData: boolean;
	/** The kernel never saw it: this rule of the machine's `rules` answered. */
	rule?: string;
	/** The system whose call it is, if not Linux: numbers in `args` mean other things there, and some calls have other names. */
	os?: "freebsd" | "illumos";
}
/** A call that hasn't ended: what a program waits for. */
export type Waiting = Pick<CallEvent, "machine" | "name" | "program" | "pid" | "tid" | "began" | "args" | "file" | "address" | "files" | "paths" | "given">;
/** A program started. `argv` and `env` are missing when `watch.calls` is off. */
export interface StartEvent extends Base { type: "start"; program: string; pid: number; /** The process that started it, unless that was the machine. */ parent?: number; argv?: string[]; env?: string[] }
/** A process ended. `signal`: what killed it, if that is how it ended, and `code` is then 128 + signal, as in a shell. */
export interface ExitEvent extends Base { type: "exit"; program: string; pid: number; code: number; signal?: number }
/** A line that a program printed to the console. */
export interface OutputEvent extends Base { type: "output"; text: string }
/** A disk request, when the kernel hands it over (`submit`) and when it completes (`done`). */
export interface DiskEvent extends Base {
	type: "disk"; state: "submit" | "done"; op: "read" | "write" | "flush";
	/** Which request: the same in `submit` and in the `done` that follows it. */
	id: number;
	offset: number; bytes: number;
	/** The bytes of a write, with `submit`. */
	data?: Uint8Array;
	/** With `done`: 0, or an errno. */
	error?: number;
	/** With `done`: writes that stand in the disk's own cache, so that a power cut could lose them from now on. */
	inCache?: number;
}
/** A network frame, when it is sent, with its fate. `machine` is the sender. */
export interface FrameEvent extends Base {
	type: "frame"; to: string; arrives: number;
	/** `cut`: the link is partitioned. */
	fate: "ok" | "lost" | "cut";
	copies: number; corrupt: boolean; bytes: Uint8Array;
}
/** The clock jumped by `ns`, and whoever had the CPU lost it. Asked for with `faults.interrupt`. `program`, `pid` and `tid`: the thread that ran last, if it is one of yours. */
export interface InterruptEvent extends Base { type: "interrupt"; ns: number; program?: string; pid?: number; tid?: number }
/** The power went. The machine boots again at once. */
export interface PowerEvent extends Base { type: "power"; mode: "torn" | "drop" | "keep"; /** Disk requests that had completed and that no flush had covered: what the cut could lose of the disk. What the kernel hadn't handed to the disk yet is lost as well, and isn't in this number: see writes(). */ inCache: number; /** Writes that hadn't completed. They are lost. */ underWay: number }
/** The machine ended: shut down, a kernel panic, or its kernel crashed. */
export interface EndEvent extends Base { type: "end"; kind: "halt" | "panic" | "trap" | "off" | "host"; message: string }
/** A decision in a program's code, with both values that it compared. Asked for with `watch.compare`. */
export interface CompareEvent extends Base {
	type: "compare"; program: string; pid: number; tid: number;
	/** Where the instruction is. The same in every run. */
	file: string; offset: number;
	a: bigint;
	/** Undefined if the program threw away what it found in memory, so that it was never in a register. */
	b: bigint | undefined;
	taken: boolean;
	/** Everything the recorder knows of it. */
	record: Rec;
}
export type Event = CallEvent | StartEvent | ExitEvent | OutputEvent | DiskEvent | FrameEvent | InterruptEvent | PowerEvent | EndEvent | CompareEvent;
export type EventOf<T extends Event["type"]> = Extract<Event, { type: T }>;

const decoder = new TextDecoder();
/** Bytes as text, one piece or several. */
export function text(b: Uint8Array | Uint8Array[]): string {
	if (!Array.isArray(b)) return decoder.decode(b);
	const d = new TextDecoder(); // a character can be split over two pieces
	return b.map((x) => d.decode(x, { stream: true })).join("") + d.decode();
}
/** The bytes that a call of the kind read or write moved: of what it offered, only as much as was taken. */
export function moved(e: CallEvent): Uint8Array[] {
	const writes = /^(p?write|send)/.test(e.name), out: Uint8Array[] = [];
	let left = e.ret ?? 0;
	// The second piece of these two is an address.
	for (const b of (writes ? e.given : e.got).slice(0, /^(sendto|recvfrom)$/.test(e.name) ? 1 : undefined)) { if (left <= 0) break; out.push(b.subarray(0, left)); left -= b.length; }
	return out;
}

const ERR: Record<number, string> = Object.fromEntries(`1 EPERM 2 ENOENT 3 ESRCH 4 EINTR 5 EIO 6 ENXIO 7 E2BIG 8 ENOEXEC 9 EBADF 10 ECHILD 11 EAGAIN 12 ENOMEM 13 EACCES 14 EFAULT 16 EBUSY 17 EEXIST 18 EXDEV 19 ENODEV 20 ENOTDIR 21 EISDIR 22 EINVAL 23 ENFILE 24 EMFILE 25 ENOTTY 26 ETXTBSY 27 EFBIG 28 ENOSPC 29 ESPIPE 30 EROFS 31 EMLINK 32 EPIPE 33 EDOM 34 ERANGE 35 EDEADLK 36 ENAMETOOLONG 38 ENOSYS 39 ENOTEMPTY 40 ELOOP 61 ENODATA 71 EPROTO 75 EOVERFLOW 88 ENOTSOCK 90 EMSGSIZE 92 ENOPROTOOPT 95 EOPNOTSUPP 97 EAFNOSUPPORT 98 EADDRINUSE 99 EADDRNOTAVAIL 100 ENETDOWN 101 ENETUNREACH 103 ECONNABORTED 104 ECONNRESET 105 ENOBUFS 106 EISCONN 107 ENOTCONN 43 EIDRM 74 EBADMSG 84 EILSEQ 87 EUSERS 89 EDESTADDRREQ 91 EPROTOTYPE 93 EPROTONOSUPPORT 102 ENETRESET 108 ESHUTDOWN 112 EHOSTDOWN 116 ESTALE 122 EDQUOT 125 ECANCELED 110 ETIMEDOUT 111 ECONNREFUSED 113 EHOSTUNREACH 114 EALREADY 115 EINPROGRESS`.split(" ").reduce<[number, string][]>((l, x, i, a) => (i % 2 ? [...l, [Number(a[i - 1]), x]] : l), []));
/** The number of an error, by its name. */
export const number = (error: string): number | undefined => { const k = Object.keys(ERR).find((k) => ERR[Number(k)] === error); return k === undefined ? undefined : Number(k); };
export const errno = (ret: number | undefined, os = "linux"): string | undefined => (ret !== undefined && ret < 0 && ret >= -4095 ? ((os === "freebsd" ? ERRORS : ERR)[-ret] ?? `errno ${-ret}`) : undefined);

/** A socket's address as the kernel has it, if it is one of IPv4. FreeBSD's begins with its length. */
export const addressIn = (e: { name: string; given: Uint8Array[]; got: Uint8Array[] }): string | undefined => {
	const b = /^(connect|bind)$/.test(e.name) ? e.given[0] : e.name === "sendto" ? e.given[1] : e.name === "recvfrom" ? e.got[1] : /^(accept4?|getsockname|getpeername)$/.test(e.name) ? e.got[0] : undefined;
	return b && b.length >= 8 && ((b[0] === 2 && b[1] === 0) || (b[0] === 16 && b[1] === 2)) ? `${b.subarray(4, 8).join(".")}:${b[2]! * 256 + b[3]!}` : undefined;
};
const quote = (b: Uint8Array): string => {
	if (b.subarray(0, 48).filter((c) => (c < 32 && c !== 10 && c !== 13 && c !== 9) || c > 126).length * 4 > Math.min(48, b.length)) return `${b.length} bytes`;
	const s = text(b.subarray(0, 48)).replace(/[^\x20-\x7e]/g, (c) => (c === "\n" ? "\\n" : c === "\r" ? "\\r" : "."));
	return `"${s}"${b.length > 48 ? ` and ${b.length - 48} more` : ""}`;
};
/** What a futex call is about: waiting is how locks and conditions of threads look from outside. */
const futex = (e: { name: string; args: bigint[] }): string => { if (e.name !== "futex") return ""; const op = Number((e.args[1] ?? 0n) & 0x7fn); return `${{ 0: "wait", 1: "wake", 3: "requeue", 4: "requeue", 5: "wake", 6: "lock", 7: "unlock", 9: "wait", 10: "wake" }[op] ?? `operation ${op}`} at 0x${(e.args[0] ?? 0n).toString(16)}`; };
/** A call under way, as one line of text. */
export const explainWaiting = (e: Waiting): string => `${show(e.began).padStart(15)}  ${e.machine}  ${base(e.program)}[${e.tid}] ${e.name}(${[futex(e), ...e.files, e.address].filter((x) => x).join(", ")}) hasn't ended`;
const base = (p: string): string => p.slice(p.lastIndexOf("/") + 1);
/** An event as one line of text. */
export function explain(e: Event): string {
	const say = (): string => {
		switch (e.type) {
			case "call": return `${base(e.program)}[${e.tid}] ${e.name}(${futex(e)}${[...e.files.filter((f) => f !== undefined), ...(e.address ? [e.address] : [])].join(", ")}${(e.files.some((f) => f) || e.address) && e.given.length && !(e.address && e.name !== "sendto") ? ", " : ""}${(e.address && e.name !== "sendto" ? [] : e.given).filter((g) => g.length).slice(0, 2).map(quote).join(", ")})${e.ret === undefined ? "" : ` = ${e.error ?? e.ret}`}${e.got.some((g) => g.length) ? ` ${e.got.filter((g) => g.length).slice(0, 2).map(quote).join(", ")}` : ""}${e.t - e.began > 1000 ? `  took ${show(e.t - e.began)}` : ""}${e.rule === undefined ? "" : `  (${e.rule})`}`;
			case "start": return `${e.program}[${e.pid}] started${e.parent ? ` by ${e.parent}` : ""}${e.argv ? `: ${e.argv.join(" ")}` : ""}`;
			case "exit": return `${e.program}[${e.pid}] ended, ${e.signal ? `signal ${e.signal}` : `code ${e.code}`}`;
			case "output": return `| ${e.text}`;
			case "disk": return `disk ${e.op}${e.op === "flush" ? "" : ` ${e.bytes} at ${e.offset}`} ${e.state === "submit" ? "submitted" : e.error ? `failed, ${errno(-e.error)}` : `done, ${e.inCache} in its cache`}`;
			case "frame": return `frame to ${e.to}, ${e.bytes.length} bytes, ${e.fate === "ok" ? `arrives after ${show(e.arrives - e.t)}${e.copies > 1 ? ", twice" : ""}${e.corrupt ? ", corrupted" : ""}` : e.fate}`;
			case "interrupt": return `${e.program ? `${base(e.program)}[${e.tid}] ` : ""}interrupted for ${show(e.ns)}`;
			case "power": return `POWER CUT, ${e.inCache} disk requests in the disk's cache, ${e.underWay} under way, and what the kernel hadn't written yet`;
			case "end": return `ended: ${e.kind} ${e.message.split("\n")[0]}`;
			case "compare": return explainCompare(e.record);
		}
	};
	return `${show(e.t).padStart(15)}  ${e.machine}  ${say()}`;
}

/** For `stop` and waitFor(): a program printed a line that matches. An "output" event is always one whole line, however it was written. */
export const printed = (what: string | RegExp, machine?: string): ((e: Event) => e is OutputEvent) =>
	Object.defineProperty((e: Event): e is OutputEvent => e.type === "output" && (machine === undefined || e.machine === machine) && (typeof what === "string" ? e.text === what : what.test(e.text)), "name", { value: `printed(${typeof what === "string" ? JSON.stringify(what) : what}${machine === undefined ? "" : `, ${JSON.stringify(machine)}`})` });
/** What a call sent into a socket, if a rule didn't stop it (write, writev, sendto, sendmsg and sendmmsg's like), if that is what the event is. */
export const sent = (e: Event): { socket: string; text: string } | undefined => (e.type === "call" && !e.error && e.rule === undefined && e.file?.startsWith("[socket") && /^(p?writev?(64|2)?|sendto|sendmsg)$/.test(e.name) ? { socket: `${e.machine} ${e.file}`, text: text(moved(e)) } : undefined);
/** What a call took from a socket. */
export const received = (e: Event): { socket: string; text: string } | undefined => (e.type === "call" && !e.error && e.file?.startsWith("[socket") && /^(p?readv?(64|2)?|recvfrom|recvmsg)$/.test(e.name) ? { socket: `${e.machine} ${e.file}`, text: text(moved(e)) } : undefined);

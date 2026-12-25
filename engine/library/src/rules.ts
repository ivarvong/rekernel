// SPDX-License-Identifier: MIT
// Rules for system calls: what a program may ask the kernel for, and what it is told instead. They are looked at outside of the machine, before its kernel sees the call, so nothing in the guest can
// change them or switch them off. That doesn't make the machine a sandbox for hostile code: LIMITS.md says what a rule doesn't catch.
import { type Attempt, type Gate, type Verdict, callNumber, givesData, namesAddress, namesFile } from "../../trace/src/calls.ts";
import { Prng, type PrngState } from "../../machine/src/util.ts";
import { number } from "./events.ts";
import { ppm } from "./time.ts";

/** A register: a number that it must be, or conditions that must all hold. `mask` is applied first. `from` and `to` take it as a signed number, both included. */
export type Arg = number | bigint | { mask?: number | bigint; is?: number | bigint; not?: number | bigint; from?: number | bigint; to?: number | bigint };
/** Conditions and one answer. The first rule whose conditions all hold decides. A call that no rule is about goes to the kernel. */
export interface Rule {
	/** For events and rules(). Default: "rule 1" and so on. */
	name?: string;
	/** Only these programs, by absolute path. As with `watch.programs`, links are followed. Not a script: the program is the one after its "#!". */
	program?: string | readonly string[];
	/** These programs and all that they start, whatever it turns into. */
	children?: boolean;
	/** Names, such as "openat". CALLS has some groups. */
	call?: string | readonly string[];
	/** The file, by the name that a program uses for it or opened it with: absolute, with "." and ".." resolved, links not. "*" stands for a part of a name, "**" for any path. If the call has several, one is enough, but an `allow` needs all. */
	file?: string | readonly string[];
	/** An IPv4 address that the call names: "10.0.0.1:80", "10.0.0.1:*", "*:53" or "*". */
	address?: string | readonly string[];
	/** By position. Leave out those that don't matter: `[, 2]` is about the second. */
	args?: readonly (Arg | undefined)[];
	/** Let the first so many calls pass, */ skip?: number;
	/** then answer only so many. Counted by machine. */ times?: number;
	/** Answer with this probability, drawn from the seed. */ chance?: number;

	/** The answer: it goes to the kernel, whatever the rules after this one say. */
	allow?: true;
	/** Or it fails with this error, such as "EPERM". */
	error?: string;
	/** Or it returns this, and nothing has happened. */
	returns?: number | bigint;
	/** Or the program gets this in its buffer, as much as there is room for, and the length as the result, unless `returns` says another. For calls such as read and clock_gettime. */
	data?: string | Uint8Array;
	/** Or the process ends, with this exit code. Its children go on. seccomp's SIGSYS would be 159. */
	end?: number;
}
/** Groups of calls, for `call`. */
export const CALLS = {
	/** All that is about sockets, but for read, write and close. */
	network: ["socket", "socketpair", "bind", "listen", "accept", "accept4", "connect", "getsockname", "getpeername", "sendto", "recvfrom", "setsockopt", "getsockopt", "shutdown", "sendmsg", "recvmsg", "sendmmsg", "recvmmsg"],
	/** What asks for data to be safe on the disk. io_submit can do that too, and is in `around`. */
	sync: ["fsync", "fdatasync", "sync", "syncfs", "sync_file_range", "msync"],
	/** Starting another program. */
	exec: ["execve", "execveat"],
	/** Processes and threads. */
	fork: ["clone", "clone3"],
	/** What does the work of other calls without making them. rekernel's Linux has no io_uring, and it has io_submit. */
	around: ["io_uring_setup", "io_uring_enter", "io_uring_register", "ptrace", "process_vm_readv", "process_vm_writev", "pidfd_getfd", "open_by_handle_at", "io_setup", "io_submit"],
} as const satisfies Record<string, readonly string[]>;

/** A rule as JSON can hold it, for recipes. */
export interface PlainRule { name: string; program?: string[]; children?: true; call?: string[]; file?: string[]; address?: string[]; args?: ({ [k in "mask" | "is" | "not" | "from" | "to"]?: string } | null)[]; skip?: number; times?: number; chance?: number; allow?: true; error?: string; returns?: string; data?: string; end?: number }
const SETTINGS = ["name", "program", "children", "call", "file", "address", "args", "skip", "times", "chance", "allow", "error", "returns", "data", "end"], ARG = ["mask", "is", "not", "from", "to"] as const;
const base64 = (b: Uint8Array): string => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
const say = (x: unknown): string => (typeof x === "bigint" ? `${x}n` : JSON.stringify(x) ?? typeof x);
/** The most that `data` may have. */
const DATA_MAX = 65536;

/** Checks the rules and writes them in one way. `program`: where a path leads. `script`: whether that file begins with "#!". */
export function plainRules(rules: readonly Rule[], where: string, program: (path: string) => string | undefined, script?: (path: string) => boolean): PlainRule[] {
	if (!Array.isArray(rules)) throw new TypeError(`${where} is a list of rules, not ${say(rules)}`);
	const names = new Set<string>();
	return rules.map((r: Rule, i): PlainRule => {
		const at = `${where}[${i}]`, name = r?.name ?? `rule ${i + 1}`;
		if (r === null || typeof r !== "object") throw new TypeError(`${at} is a rule, not ${say(r)}`);
		for (const k of Object.keys(r)) if (!SETTINGS.includes(k)) throw new TypeError(`${at} has no setting ${JSON.stringify(k)}. It takes ${SETTINGS.join(", ")}`);
		if (typeof name !== "string" || !name || names.has(name)) throw new TypeError(`${at}.name is a text that no other rule of the machine has, not ${say(name)}`);
		names.add(name);
		const texts = (k: "program" | "call" | "file" | "address"): string[] | undefined => {
			const v = r[k];
			if (v === undefined) return undefined;
			const l = [v].flat() as string[];
			if (!l.length || l.some((x) => typeof x !== "string" || !x)) throw new TypeError(`${at}.${k} is a text or a list of texts, not ${say(v)}`);
			return [...new Set(l)];
		};
		const count = (k: "skip" | "times"): Record<string, number> => { const v = r[k]; if (v === undefined) return {}; if (!Number.isSafeInteger(v) || v < 0 || (k === "times" && !v)) throw new RangeError(`${at}.${k} is a whole number${k === "times" ? " from 1" : ""}, not ${say(v)}`); return { [k]: v }; };
		const whole = (v: unknown, k: string): string => { if (typeof v === "bigint" ? v < -(2n ** 63n) || v >= 2n ** 64n : !Number.isSafeInteger(v)) throw new RangeError(`${at}.${k} is a whole number of 64 bits, not ${say(v)}`); return String(v); };
		const answers = (["allow", "error", "end"] as const).filter((k) => r[k] !== undefined), told = r.returns !== undefined || r.data !== undefined;
		if (answers.length + +told !== 1) throw new TypeError(`${at} needs one answer: allow, error, returns, data or end${answers.length + +told ? `, and has ${[...answers, ...(told ? [r.data === undefined ? "returns" : "data"] : [])].join(" and ")}` : ""}`);
		if (r.allow !== undefined && r.allow !== true) throw new TypeError(`${at}.allow is true, not ${say(r.allow)}`);
		if (r.error !== undefined && number(r.error) === undefined) throw new TypeError(`${at}.error is the name of an error, such as "EPERM", not ${say(r.error)}`);
		if (r.end !== undefined && !(Number.isInteger(r.end) && r.end >= 0 && r.end < 256)) throw new RangeError(`${at}.end is an exit code from 0 to 255, not ${say(r.end)}`);
		const call = texts("call"), file = texts("file"), address = texts("address"), programs = texts("program");
		for (const c of call ?? []) if (callNumber(c) === undefined) throw new TypeError(`${at}.call: no system call of arm64 Linux is known here as ${JSON.stringify(c)}. One without a name is written by its number, as "call_123"`);
		for (const c of call ?? []) if ([93, 94, 128, 139].includes(callNumber(c)!)) throw new TypeError(`${at}.call: ${c} can't have a rule. A program can always end and come back from a signal`);
		if (file && call && !call.some((c) => namesFile(callNumber(c)!))) throw new TypeError(`${at}.file: ${call.join(", ")} has no file and no descriptor among its arguments, so this rule would never hold`);
		if (address && call && !call.some((c) => namesAddress(callNumber(c)!))) throw new TypeError(`${at}.address: ${call.join(", ")} has no address among its arguments, so this rule would never hold. connect, bind, sendto, sendmsg and sendmmsg have`);
		for (const f of file ?? []) if (!/^(\/|\*\*|\[)/.test(f)) throw new TypeError(`${at}.file is an absolute path, not ${JSON.stringify(f)}`);
		for (const a of address ?? []) if (!/^(\*|(\d{1,3}(\.\d{1,3}){3}|\*):(\d{1,5}|\*))$/.test(a)) throw new TypeError(`${at}.address is an IPv4 address with a port, such as "10.0.0.1:80" or "*:53", not ${JSON.stringify(a)}`);
		if (r.children !== undefined && typeof r.children !== "boolean") throw new TypeError(`${at}.children is true or false, not ${say(r.children)}`);
		if (r.children && !programs) throw new TypeError(`${at}.children needs \`program\``);
		if (r.args !== undefined && (!Array.isArray(r.args) || r.args.length > 6)) throw new TypeError(`${at}.args is a list of at most 6, not ${say(r.args)}`);
		const args = r.args && Array.from(r.args as (Arg | undefined)[], (a, k) => {
			if (a === undefined || a === null) return null;
			if (typeof a !== "object") return { is: whole(a, `args[${k}]`) };
			for (const x of Object.keys(a)) if (!(ARG as readonly string[]).includes(x)) throw new TypeError(`${at}.args[${k}] has no setting ${JSON.stringify(x)}. It takes ${ARG.join(", ")}`);
			if (ARG.every((x) => x === "mask" || a[x] === undefined)) throw new TypeError(`${at}.args[${k}] needs is, not, from or to: otherwise it holds for every number`);
			return Object.fromEntries(ARG.flatMap((x) => (a[x] === undefined ? [] : [[x, whole(a[x], `args[${k}].${x}`)]])));
		});
		const data = typeof r.data === "string" ? new TextEncoder().encode(r.data) : r.data;
		if (data !== undefined) {
			if (!(data instanceof Uint8Array)) throw new TypeError(`${at}.data is a text or bytes, not ${say(r.data)}`);
			if (data.length > DATA_MAX) throw new RangeError(`${at}.data has at most ${DATA_MAX} bytes`);
			if (!call || !call.every((c) => givesData(callNumber(c)!))) throw new TypeError(`${at}.data needs \`call\`, with calls that answer in one buffer, such as read, pread64, recvfrom, getrandom, clock_gettime and uname${call ? `, and not ${call.find((c) => !givesData(callNumber(c)!))}` : ""}`);
		}
		if (r.chance !== undefined) ppm(r.chance, `${at}.chance`);
		return {
			name, ...(programs ? { program: programs.map((p) => { const to = program(p); if (!to) throw new Error(`${at}.program: this machine has no program ${JSON.stringify(p)}. Give the absolute path of a file from \`files\` or \`root\`, or "/bin/busybox" for the commands of a machine without a root`); if (script?.(to)) throw new TypeError(`${at}.program: ${p} is a script. The program that runs is the one after its "#!", so this rule would never hold`); return to; }) } : {}), ...(r.children ? { children: true } : {}),
			...(call ? { call } : {}), ...(file ? { file } : {}), ...(address ? { address } : {}), ...(args ? { args } : {}), ...count("skip"), ...count("times"), ...(r.chance === undefined ? {} : { chance: r.chance }),
			...(r.allow ? { allow: true } : {}), ...(r.error === undefined ? {} : { error: r.error }), ...(r.returns === undefined ? {} : { returns: whole(r.returns, "returns") }), ...(data ? { data: base64(data) } : {}), ...(r.end === undefined ? {} : { end: r.end }),
		};
	});
}

/** The rules of one machine and how far they are: `seen`, how often the conditions held, and `applied`, how often a rule then decided. It is a part of the world. */
export interface RulesState { rules: PlainRule[]; seen: number[]; applied: number[]; random: PrngState; /** How often the machine has been given other rules: what the earlier ones said of a call that waits doesn't count for these. */ turn: number }
export const newRules = (rules: PlainRule[], seed: string, machine: string, turn = 0): RulesState => ({ turn, rules, seen: rules.map(() => 0), applied: rules.map(() => 0), random: luck(seed, machine) });
export const luck = (seed: string, machine: string): PrngState => new Prng(seed, `rekernel/rules/${machine}`).state();

type Test = (a: Attempt) => boolean;
const LOW = 0xffffffffn, U64 = (x: bigint): bigint => BigInt.asUintN(64, x);
/** `allow`: many arguments are 32-bit numbers, and the kernel ignores what is above them. A rule that forbids something looks at both readings, so that nobody gets by with a bit up there, and one that allows something only takes a clean one. */
function argOf(a: NonNullable<NonNullable<PlainRule["args"]>[number]>, allow: boolean): (v: bigint) => boolean {
	const [mask, is, not, from, to] = ARG.map((k) => (a[k] === undefined ? undefined : BigInt(a[k]))), m = mask === undefined ? undefined : U64(mask);
	const holds = (v: bigint, bits: 32 | 64): boolean => {
		const u = BigInt.asUintN(bits, m === undefined ? v : v & m), s = BigInt.asIntN(bits, u), same = (x: bigint): boolean => (bits === 64 ? u === U64(x) : x >= -(2n ** 31n) && x <= LOW && u === (x & LOW));
		return (is === undefined || same(is)) && (not === undefined || !same(not)) && (from === undefined || s >= from) && (to === undefined || s <= to);
	};
	if (allow) return (v) => (holds(v, 64) || (v <= LOW && holds(v, 32)));
	return (v) => holds(v, 64) || holds(v, 32);
}
const patternOf = (p: string): ((s: string) => boolean) => {
	if (!p.includes("*")) return (s) => s === p;
	const below = p.endsWith("/**") ? p.slice(0, -3) : undefined, re = new RegExp(`^${p.replace(/\*\*|\*|[^*]+/g, (x) => (x === "**" ? "[^]*" : x === "*" ? "[^/]*" : x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")))}$`);
	return (s) => re.test(s) || s === below;
};
const addressOf = (p: string): ((s: string) => boolean) => { if (p === "*") return () => true; const [h, q] = p.split(":"); return (s) => { const [a, b] = s.split(":"); return (h === "*" || h === a) && (q === "*" || Number(q) === Number(b)); }; };

/** openat, openat2, chdir, and clone3, whose flags say what a child shares. */
const NAMES = new Set(["openat", "openat2", "chdir", "clone3"].map((c) => callNumber(c)!));
/** In world.unseen. */
export const NAMELESS = "files without a known name, in calls that a rule about files looked at";
/** The gate of one machine. In `passed`, after the turn of the rules, i is a rule that let a call pass, and ~i one that allowed it. `state` is read and counted in. `program` and `lineage`: of a process. `mine`: it is one of the machine's programs, and not rekernel's own. */
export function gateOf(state: () => RulesState | undefined, who: { /** A file whose name isn't known, though a rule asks for it. */ nameless(): void; mine(tgid: number): boolean; program(tgid: number): string | undefined; lineage(tgid: number): string[] }): Gate {
	let of: RulesState | undefined, named = false, made: { nrs: Set<number> | undefined; tests: Test[] }[] = [], random = new Prng(0);
	const make = (s: RulesState): void => {
		of = s;
		named = s.rules.some((r) => r.file);
		made = s.rules.map((r) => {
			const allow = !!r.allow, tests: Test[] = [], names = (want: ((s: string) => boolean)[], have: (string | undefined)[]): boolean => { const ok = (x: string | undefined): boolean => x !== undefined && want.some((f) => f(x)); return allow ? have.length > 0 && have.every(ok) : have.some(ok); };
			if (r.program) tests.push((a) => { const l = r.children ? who.lineage(a.tgid) : [who.program(a.tgid) ?? "?"]; return r.program!.some((p) => l.includes(p)); });
			for (const [i, c] of (r.args ?? []).entries()) if (c) { const f = argOf(c, allow); tests.push((a) => f(a.args[i]!)); }
			if (r.file) { const want = r.file.map(patternOf); tests.push((a) => { const have = a.files(); if (have.includes(undefined)) who.nameless(); return names(want, have); }); }
			// "*" is about whatever address there is, also one of another kind.
			if (r.address) { const want = r.address.map(addressOf), any = r.address.includes("*"); tests.push((a) => { const have = a.addresses(); return any ? have.length > 0 : names(want, have); }); }
			return { nrs: r.call && new Set(r.call.map((c) => callNumber(c)!)), tests };
		});
	};
	const answer = (r: PlainRule): Verdict | undefined => {
		if (r.allow) return undefined;
		if (r.end !== undefined) return { rule: r.name, end: r.end };
		if (r.error) return { rule: r.name, ret: BigInt(-number(r.error)!) };
		return { rule: r.name, ...(r.returns === undefined ? {} : { ret: BigInt(r.returns) }), ...(r.data === undefined ? {} : { data: Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0)) }) };
	};
	return (a, before) => {
		const s = state();
		if (!s?.rules.length || !who.mine(a.tgid)) return {};
		const { turn } = s, passed = before?.[0] === turn ? before.slice(1) : undefined;
		if (s !== of) make(s);
		// Whose names a descriptor or the current folder gets, a later call may ask for. So they must be read now, before another thread can change them.
		if (named && NAMES.has(a.nr)) a.files();
		// First what doesn't change anything: looking at the program's memory can break off, and then the same call comes again.
		const fits: number[] = [];
		for (const [i, m] of made.entries()) if ((!m.nrs || m.nrs.has(a.nr)) && m.tests.every((t) => t(a))) { fits.push(i); const r = s.rules[i]!; if (!r.skip && !r.times && r.chance === undefined) break; }
		const by: number[] = [];
		for (const i of fits) {
			const r = s.rules[i]!;
			// The kernel has it made again after a signal: it is the same call, and is counted once.
			if (passed?.includes(~i)) return { passed: before! };
			if (passed?.includes(i)) { by.push(i); continue; }
			const nth = s.seen[i]!++;
			if (nth < (r.skip ?? 0) || (r.times !== undefined && s.applied[i]! >= r.times)) { by.push(i); continue; }
			if (r.chance !== undefined) { random = Prng.from(s.random); const hit = random.chance(ppm(r.chance, "chance")); s.random = random.state(); if (!hit) { by.push(i); continue; } }
			s.applied[i]!++;
			return { verdict: answer(r), passed: [turn, ...by, ...(r.allow ? [~i] : [])] };
		}
		return { passed: [turn, ...by] };
	};
}

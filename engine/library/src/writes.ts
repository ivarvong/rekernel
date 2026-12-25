// SPDX-License-Identifier: MIT
// Which writes to a file are safe from a power cut? A fold over the events, for properties: its state is plain data.
import { type Event, moved, text } from "./events.ts";

export interface Write {
	/** When the call returned. */
	t: number;
	/** What was written, as text, up to `watch.data` bytes. */
	text: string;
	/** Whether it is safe. Only a file under /data can be: the others are in the machine's memory. A flush that began after it has succeeded, and if the file was renamed since, one of the directory as well. */
	flushed: boolean;
	/** A flush failed while it was unflushed. Linux then takes it for clean, so later flushes succeed without it: it never counts as flushed. */
	failed: boolean;
}
interface File { writes: Write[]; /** When it got its name by a rename that no flush covers yet. */ renamed: number | null }
declare const inside: unique symbol;
/** What seeWrites() remembers: plain data, for the state of a property. What is in it can change in any version: ask written() and unflushed(). */
export interface Writes { readonly [inside]: true }
/** `paths`: which file has a name now. `opened`: which one a program meant that opened that name last. `fds`: by machine, process and descriptor. */
interface Log { files: Record<number, File>; paths: Record<string, number>; opened: Record<string, number>; fds: Record<string, { file: number; sync: boolean }>; next: number }
/** The state to start with. */
export const writes = (): Writes => ({ files: {}, paths: {}, opened: {}, fds: {}, next: 1 }) satisfies Log as unknown as Writes;
const open = (w: Writes): Log => w as unknown as Log;

const WRITES = new Set(["write", "writev", "pwrite64", "pwritev", "pwritev2", "pwrite"]);
/** O_TRUNC, O_DSYNC (which O_SYNC includes on Linux) and the fcntl commands that make another descriptor. */
const FLAGS = { linux: { trunc: 0o1000n, sync: 0o10000n, dup: [0n, 1030n] }, freebsd: { trunc: 0x400n, sync: 0x1000080n, dup: [0n, 17n, 10n, 18n] } };
/**
 * Give it every event. It follows write, writev, pwrite64, pwritev and pwritev2, flushed by fsync, fdatasync, syncfs, sync or by a file opened with O_SYNC or
 * O_DSYNC, by any process (on FreeBSD none of these makes a write safe, because its UFS doesn't flush the disk's cache); renames, which need a flush of the directory; and power cuts, after which it starts anew. It doesn't see writes through mmap, sendfile,
 * splice, copy_file_range or io_uring (`world.unseen` counts those), hard links, sync_file_range (which makes nothing safe), and whether the directory of a *new* file was flushed.
 */
export function seeWrites(state: Writes, e: Event): void {
	const s = open(state);
	const m = `${e.machine} `, is = FLAGS[e.type === "call" && e.os === "freebsd" ? "freebsd" : "linux"];
	if (e.type === "power") {
		for (const k of Object.keys(s.paths)) if (k.startsWith(m)) delete s.files[s.paths[k]!];
		for (const o of [s.paths, s.opened, s.fds]) for (const k of Object.keys(o)) if (k.startsWith(m)) delete o[k];
		return;
	}
	if (e.type !== "call" || (e.rule !== undefined && !e.error)) return; // a rule told the program that it had worked, and nothing was written or flushed
	// FreeBSD's UFS doesn't ask the disk to flush, so no call of a program makes a write safe there (kernels/README.md).
	const safe = e.os !== "freebsd";
	const fd = (n: bigint | number | undefined): string => `${m}${e.pid} ${BigInt(n ?? 0) & 0xffffffffn}`;
	const at = (name: string): number => (s.paths[m + name] ??= (s.files[s.next] = { writes: [], renamed: null }, s.next++));
	// A descriptor that the process inherited isn't known by its number, but by the name it was opened with.
	const mine = (): number => s.fds[fd(e.args[0])]?.file ?? s.opened[m + e.file] ?? at(e.file!);
	const flush = (f: File | undefined): void => { for (const w of f?.writes ?? []) if (!w.flushed && !w.failed && w.t <= e.began) { if (e.error) w.failed = true; else if (safe) w.flushed = true; } };
	const named = (inside: (path: string) => boolean): void => { if (!e.error) for (const [k, id] of Object.entries(s.paths)) { const f = s.files[id]!; if (k.startsWith(m) && f.renamed !== null && f.renamed <= e.began && inside(k.slice(m.length))) f.renamed = null; } };
	if (WRITES.has(e.name)) {
		if (e.file?.startsWith("/") && !e.error) (s.files[mine()] ??= { writes: [], renamed: null }).writes.push({ t: e.t, text: text(moved(e)), flushed: safe && (!!s.fds[fd(e.args[0])]?.sync || (e.name === "pwritev2" && !!((e.args[5] ?? 0n) & 6n))), failed: false });
		return;
	}
	switch (e.name) {
		case "openat": case "open": {
			if (e.ret === undefined || e.error || !e.file?.startsWith("/")) return;
			const file = at(e.file), flags = e.args[e.name === "open" ? 1 : 2] ?? 0n;
			if (flags & is.trunc) s.files[file]!.writes = [];
			s.opened[m + e.file] = file;
			s.fds[fd(e.ret)] = { file, sync: !!(flags & is.sync) };
			return;
		}
		case "truncate": case "ftruncate": if (!e.error && e.file?.startsWith("/") && e.args[1] === 0n) (s.files[e.name === "ftruncate" ? mine() : at(e.file)] ??= { writes: [], renamed: null }).writes = []; return;
		case "close": delete s.fds[fd(e.args[0])]; return;
		case "dup": case "dup2": case "dup3": case "fcntl": {
			const from = s.fds[fd(e.args[0])];
			if (e.ret === undefined || e.error || (e.name === "fcntl" && !is.dup.includes(e.args[1] ?? -1n))) return;
			if (from) s.fds[fd(e.ret)] = { ...from }; else delete s.fds[fd(e.ret)];
			return;
		}
		case "fsync": case "fdatasync": if (!e.file?.startsWith("/")) return; flush(s.files[mine()]); named((p) => p.slice(0, p.lastIndexOf("/")) === (e.file === "/" ? "" : e.file)); return;
		case "sync": case "syncfs": for (const [k, id] of Object.entries(s.paths)) if (k.startsWith(m)) flush(s.files[id]); named(() => true); return;
		case "rename": case "renameat": case "renameat2": {
			const [from, to] = e.files;
			if (e.error || !from || !to || s.paths[m + from] === undefined) return;
			const file = (s.paths[m + to] = s.paths[m + from]!);
			delete s.paths[m + from];
			s.files[file]!.renamed = e.t;
			return;
		}
		case "unlink": case "unlinkat": if (!e.error && e.file) delete s.paths[m + e.file]; return;
	}
}
/** All writes to the file that has this name now, or those since the last power cut. */
export const written = (state: Writes, machine: string, file: string): Write[] => { const s = open(state), f = s.files[s.paths[`${machine} ${file}`]!]; return (f?.writes ?? []).map((w) => (f!.renamed === null && file.startsWith("/data/") ? w : { ...w, flushed: false })); };
/** Those of them that a power cut could lose. */
export const unflushed = (state: Writes, machine: string, file: string): Write[] => written(state, machine, file).filter((w) => !w.flushed);

// SPDX-License-Identifier: MIT
// What observer.ts tells, of a kernel that nobody has changed: which programs run, their system calls, and where they compute. That kernel says nothing
// about them, so all of it is read from outside. The machine stops at a system call, at the return to a program, at the functions with which the kernel
// starts and ends programs, and after so many instructions; here is what is looked at then. Where a kernel keeps what is in its kernel.json, which is made
// from its own headers or symbols. Nothing is written, so a run is the same with it and without.
import type { Outsider, WholeMachine } from "../../machine/src/whole.ts";
import { type Call, Calls, type CallStats, LINUX, type System } from "./calls.ts";
import { FREEBSD } from "./freebsd.ts";
import type { Known, Place, ProcessEvent } from "./observer.ts";
import { LEFT_OUT, NO_FILE, goStack } from "./profile.ts";
import type { Elf } from "./symbols.ts";

/** Where a kernel keeps its things: addresses as text, and offsets in structures. */
export interface Facts { hooks: Record<string, string>; symbols: Record<string, string>; offsets: Record<string, number> }
export interface WholeObserverOptions {
	os: string; facts: Facts; known?: Known;
	/** Programs whose calls to tell, by path. */ programs: (path: string) => boolean;
	calls?: false | { maxData?: number; onCall: (c: Call) => void };
	onProcess?: (e: ProcessEvent) => void;
	/** See ProfilerOptions. */ profile?: { every: number; want: (tgid: number) => boolean; file: (path: string) => Elf | undefined; onSample: (program: string, stack: Place[]) => void };
}
interface Proc { tgid: number; path: string; parent?: number; /** Threads that haven't ended. */ others: Set<number>; ended?: boolean; dead?: boolean; want: boolean }
interface Who { tid: number; tgid: number }
const DEEP = 512, u = (v: bigint): number => Number(v);

/** What it takes to look into a kernel: who runs, and what the hooks of kernel.json mean. */
abstract class Look {
	readonly m: WholeMachine; readonly f: Facts;
	constructor(m: WholeMachine, f: Facts) { this.m = m; this.f = f; }
	abstract readonly hooks: string[];
	/** The thread that has the processor. Undefined for the kernel's own. */ abstract who(): Who | undefined;
	/** The program of the process that runs, as it calls itself: from the root that it has. */ abstract program(): string;
	abstract parent(): number | undefined;
	/** The code that is mapped at an address of the process that runs. */ abstract mapped(address: number): Place | undefined;
	abstract hook(name: string, a: bigint[], to: { /** `files`, `folder`: it has them together with the one that made it. */ born(from: Who, w: Who, files: boolean, folder: boolean): void; runs(w: Who): void; ends(w: Who, code: number, all: boolean): void }): void;
	/** A word of a structure. */ at(p: bigint, field: string): bigint { return this.m.u64(p + BigInt(this.f.offsets[field]!)); }
	int(p: bigint, field: string): number { return this.m.u32(p + BigInt(this.f.offsets[field]!)); }
	symbol(name: string): bigint { return BigInt(this.f.symbols[name]!); }
}

class Linux extends Look {
	readonly hooks = ["exit", "fork", "exec"];
	get #task(): bigint { return this.m.u64(this.symbol("__entry_task") + this.m.reg(37)); }
	#of(t: bigint): Who { return { tid: this.int(t, "task.pid"), tgid: this.int(t, "task.tgid") }; }
	who(): Who | undefined { const t = this.#task; return t && this.at(t, "task.mm") ? this.#of(t) : undefined; }
	parent(): number | undefined { const p = this.at(this.#task, "task.parent"); return p ? this.int(p, "task.tgid") : undefined; }
	program(): string { const t = this.#task, mm = this.at(t, "task.mm"), f = mm && this.at(mm, "mm.exe"); return f ? this.#path(t, f) : ""; }
	/** As d_path() does. */
	#path(t: bigint, file: bigint): string {
		const o = this.f.offsets, fs = this.at(t, "task.fs"), root = fs ? [this.at(fs, "fs.root.mnt"), this.at(fs, "fs.root.dentry")] : [0n, 0n], parts: string[] = [];
		let mnt = this.at(file, "file.mnt"), d = this.at(file, "file.dentry");
		for (let k = 0; k < 4096 && d && !(d === root[1] && mnt === root[0]); k++) {
			const up = this.at(d, "dentry.parent");
			if (d === this.at(mnt, "vfsmount.root") || up === d) {
				const mount = mnt - BigInt(o["mount.mnt"]!), over = this.at(mount, "mount.parent");
				if (over === mount || !over) break;
				d = this.at(mount, "mount.mountpoint"); mnt = over + BigInt(o["mount.mnt"]!);
				continue;
			}
			parts.unshift(this.m.text(this.at(d, "dentry.name"), this.int(d, "dentry.len") + 1)); d = up;
		}
		return `/${parts.join("/")}`;
	}
	/** The maple tree of a process's mappings (include/linux/maple_tree.h): each node says how far its slots go. */
	mapped(address: number): Place | undefined {
		const t = this.#task, mm = this.at(t, "task.mm"), o = this.f.offsets, a = BigInt(address);
		let e = mm ? this.at(mm, "mm.tree") : 0n;
		if ((e & 3n) !== 2n) return undefined; // a tree of one entry or none, which no program has
		for (let depth = 0; e && depth < 16; depth++) {
			const node = e & ~255n, type = u(e >> 3n & 15n), k = type === o["node.arange"] ? "node" : "leaf", n = o[`${k}.slots`]!;
			let i = 0;
			for (; i < n - 1; i++) { const end = this.m.u64(node + BigInt(o[`${k}.pivot`]! + 8 * i)); if (a <= end || (!end && i)) break; }
			e = this.m.u64(node + BigInt(o[`${k}.slot`]! + 8 * i));
			if (type === o["node.leaf"]) break;
		}
		if (!e || e & 3n || a < this.at(e, "vma.start") || a >= this.at(e, "vma.end")) return undefined;
		const f = this.at(e, "vma.file");
		if (!f) return this.at(e, "vma.start") === this.at(mm, "mm.vdso") ? { file: "[vdso]", offset: address - u(this.at(e, "vma.start")) } : undefined;
		return { file: this.#path(t, f), offset: address - u(this.at(e, "vma.start")) + u(this.at(e, "vma.pgoff")) * 4096 };
	}
	hook(name: string, a: bigint[], to: Parameters<Look["hook"]>[2]): void {
		const t = this.#task;
		if (name === "fork") { const n = a[0]!; if (!this.at(n, "task.mm")) return; to.born(this.#of(t), this.#of(n), this.at(t, "task.files") === this.at(n, "task.files"), this.at(t, "task.fs") === this.at(n, "task.fs")); return; }
		if (!this.at(t, "task.mm")) return;
		if (name === "exec") to.runs(this.#of(t));
		else to.ends(this.#of(t), u(a[0]! & 0xffffffffn) | 0, false);
	}
}

class FreeBsd extends Look {
	readonly hooks = ["exit", "thread_exit", "fork", "exec"];
	get #td(): bigint { return this.at(this.m.reg(37), "pcpu.pc_curthread"); }
	#of(td: bigint): Who { return { tid: this.int(td, "thread.td_tid"), tgid: this.int(this.at(td, "thread.td_proc"), "proc.p_pid") }; }
	get #proc(): bigint { return this.at(this.#td, "thread.td_proc"); }
	who(): Who | undefined { const w = this.#of(this.#td); return w.tgid && !(this.int(this.#proc, "proc.p_flag") & 4) ? w : undefined; } // P_KPROC
	parent(): number | undefined { const p = this.at(this.#proc, "proc.p_pptr"); return p ? this.int(p, "proc.p_pid") : undefined; }
	/** By the folder and the name that it was started by, which tell hard links apart, or by its file. */
	program(): string {
		const p = this.#proc, pwd = this.at(this.at(p, "proc.p_pd"), "pwddesc.pd_pwd") & ~7n, root = pwd ? this.at(pwd, "pwd.pwd_rdir") : 0n, dir = this.at(p, "proc.p_textdvp"), name = this.at(p, "proc.p_binname"), file = this.at(p, "proc.p_textvp"), d = dir && this.#path(dir, root);
		return dir && name && d ? `${d === "/" ? "" : d}/${this.m.text(name)}` : (file && this.#path(file, root)) || "?";
	}
	/** As vn_fullpath() does, from the name cache (kern/vfs_cache.c). Undefined if the cache has lost it. */
	#path(vp: bigint, stop: bigint): string | undefined {
		const o = this.f.offsets, root = this.m.u64(this.symbol("rootvnode")), parts: string[] = [], flag = (n: bigint): number => this.int(n, "namecache.nc_flag") & 255;
		for (let k = 0; vp && vp !== root && vp !== stop && k < 4096; k++) {
			if (this.int(vp, "vnode.v_vflag") & o.VV_ROOT!) { vp = this.at(this.at(vp, "vnode.v_mount"), "mount.mnt_vnodecovered"); continue; }
			let n = this.at(vp, "vnode.v_cache_dd");
			if (!n || flag(n) & o.NCF_ISDOTDOT!) for (n = this.at(vp, "vnode.v_cache_dst"); n && flag(n) & o.NCF_ISDOTDOT!;) n = this.at(n, "namecache.nc_dst");
			if (!n) return undefined;
			parts.unshift(this.m.text(n + BigInt(o["namecache.nc_name"]!), (this.int(n, "namecache.nc_nlen") & 255) + 1)); vp = this.at(n, "namecache.nc_dvp");
		}
		return `/${parts.join("/")}`;
	}
	/** The tree of a process's mappings (vm/vm_map.c: vm_map_lookup_entry). A child that isn't there is a pointer back up. */
	mapped(address: number): Place | undefined {
		const p = this.#proc, map = this.at(p, "proc.p_vmspace") + BigInt(this.f.offsets["vmspace.vm_map"]!), head = map + BigInt(this.f.offsets["vm_map.header"]!), a = BigInt(address);
		let e = this.at(map, "vm_map.root"), low = head, high = head, start = 0n;
		for (let k = 0; ; k++) {
			if (!e || k > 256) return undefined;
			start = this.at(e, "vm_map_entry.start");
			if (a < start) { high = e; e = this.at(e, "vm_map_entry.left"); if (e === low) return undefined; }
			else if (a >= this.at(e, "vm_map_entry.end")) { low = e; e = this.at(e, "vm_map_entry.right"); if (e === high) return undefined; }
			else break;
		}
		let o = this.at(e, "vm_map_entry.object"), off = u(this.at(e, "vm_map_entry.offset") + a - start);
		for (let k = 0; o && k < 64; k++) { // private copies of pages lie in front of the file
			if ((this.int(o, "vm_object.type") & 255) === 2) { const pwd = this.at(this.at(p, "proc.p_pd"), "pwddesc.pd_pwd") & ~7n, file = this.at(o, "vm_object.handle"); return { file: file === this.at(p, "proc.p_textvp") ? this.program() : this.#path(file, this.at(pwd, "pwd.pwd_rdir")) ?? NO_FILE, offset: off }; }
			off += u(this.at(o, "vm_object.backing_object_offset")); o = this.at(o, "vm_object.backing_object");
		}
		return undefined;
	}
	hook(name: string, a: bigint[], to: Parameters<Look["hook"]>[2]): void {
		if (name === "fork") { if (a[1]) to.born(this.#of(a[0]!), this.#of(a[2]!), this.at(this.at(a[0]!, "thread.td_proc"), "proc.p_fd") === this.at(a[1], "proc.p_fd"), this.at(this.at(a[0]!, "thread.td_proc"), "proc.p_pd") === this.at(a[1], "proc.p_pd")); return; }
		if (name === "exec") { to.runs(this.#of(a[0]!)); return; }
		const w = this.who();
		if (!w) return;
		// A process ends in one of its threads, and then each thread does.
		if (name === "exit") to.ends(w, u(a[2]! & 127n) || u(a[1]! & 255n) << 8, true); else to.ends(w, -1, false);
	}
}
const LOOKS: Record<string, { look: new (m: WholeMachine, f: Facts) => Look; calls: System }> = { linux: { look: Linux, calls: LINUX }, freebsd: { look: FreeBsd, calls: FREEBSD } };
/** Systems whose programs can be followed. */
export const FOLLOWED: readonly string[] = Object.keys(LOOKS);

export class WholeObserver implements Outsider {
	#o: WholeObserverOptions; #m!: WholeMachine; #look!: Look; #calls: Calls | undefined;
	#procs = new Map<number, Proc>();
	wants: Outsider["wants"] = { calls: false, hooks: [] };
	constructor(o: WholeObserverOptions) { this.#o = o; }
	async attach(m: WholeMachine): Promise<void> {
		if (this.#m) throw new Error("observer: one for each machine, and a new one after a power cut");
		const o = this.#o, { look, calls } = LOOKS[o.os]!, c = o.calls;
		this.#m = m; this.#look = new look(m, o.facts);
		if (c) this.#calls = new Calls(m.x.memory, c.maxData ?? Infinity, c.onCall, () => m.vtime, undefined, calls, (va) => m.page(BigInt(va - (va % 4096))));
		this.wants = { calls: !!c, hooks: this.#look.hooks, every: o.profile?.every };
		for (const p of o.known?.procs ?? []) this.#procs.set(p.tgid, { tgid: p.tgid, path: p.path, parent: p.parent, others: new Set(p.others), ended: p.ended, dead: p.dead, want: o.programs(p.path) });
		if (o.known) this.#calls?.know(o.known.files);
		if (o.known?.open) this.#calls?.goOn(o.known.open);
	}
	/** The process that runs. One that was there before anybody looked is found now. */
	#of(w: Who): Proc {
		let p = this.#procs.get(w.tgid);
		if (!p) { const path = this.#look.program(); this.#procs.set(w.tgid, (p = { tgid: w.tgid, path, parent: this.#look.parent(), others: new Set(), want: this.#o.programs(path) })); }
		return p;
	}
	call(): void {
		const w = this.#look.who(), c = this.#calls!; if (!w) return;
		c.look(this.#m.x.memory, this.#m.frame); c.task(w.tid, w.tgid, this.#of(w).want); c.leave(this.#m.icount, 1);
	}
	back(): void {
		const w = this.#look.who(), c = this.#calls!; if (!w || !c.awaits(w.tid, w.tgid)) return;
		c.look(this.#m.x.memory, this.#m.frame); c.task(w.tid, w.tgid, this.#of(w).want); c.enter(this.#m.frame, 0, this.#m.icount);
	}
	hook(name: string, args: bigint[]): void {
		if (!this.#look.hooks.includes(name)) return;
		const t = this.#m.vtime;
		this.#look.hook(name, args, {
			born: (from, w, files, folder) => {
				if (from.tgid === w.tgid) { if (w.tid !== w.tgid) this.#of(from).others.add(w.tid); return; }
				const q = this.#procs.get(from.tgid);
				this.#procs.set(w.tgid, { tgid: w.tgid, path: q?.path ?? "", parent: from.tgid, others: new Set(), want: !!q?.want });
				this.#calls?.child(from.tgid, w.tgid, files, folder);
			},
			runs: (w) => {
				const path = this.#look.program(), want = this.#o.programs(path);
				this.#procs.set(w.tgid, { tgid: w.tgid, path, parent: this.#procs.get(w.tgid)?.parent ?? this.#look.parent(), others: new Set(), want });
				this.#calls?.exec(w.tgid);
				this.#o.onProcess?.({ what: "exec", t, tgid: w.tgid, path, want });
			},
			ends: (w, code, all) => {
				if (this.#calls) { this.#calls.look(this.#m.x.memory, this.#m.frame); if (!all) this.#calls.ended(w.tid); }
				const p = this.#of(w);
				if (code < 0 || p.dead) return; // a thread, of a system where a process ends by itself
				if (w.tid === w.tgid) p.ended = true; else p.others.delete(w.tid);
				if (!all && (!p.ended || p.others.size)) return;
				p.dead = true;
				this.#o.onProcess?.({ what: "exit", t, tgid: w.tgid, path: p.path, code, want: p.want });
			},
		});
	}
	sample(): void {
		const w = this.#look.who(), o = this.#o.profile!;
		if (!w || !o.want(w.tgid)) return;
		const m = this.#m, none: Place = { file: NO_FILE, offset: 0 }, at = (pc: number): Place => (pc > 0 && this.#look.mapped(pc)) || none, pc = u(m.reg(32)), lr = u(m.reg(30)), here = at(pc), out = [here], go = o.file(here.file);
		const read = (va: number): number => (va > 0 && va < 2 ** 48 && va % 8 === 0 ? u(m.u64(BigInt(va))) : 0);
		if (go?.isGo) goStack(out, go, at, u(m.reg(34)), lr, read);
		else {
			// By frame pointers, as profilers do. The innermost function may not have saved its return address yet, or never does: then it is in the
			// register, which says something else only while it points back into that same function, or to its start in a program that has no frame yet, as when FreeBSD begins one.
			let fp = u(m.reg(29)), saved = read(fp + 8);
			if (lr !== saved) { const p = at(lr - 4), f = o.file(p.file), same = (q: Place): boolean => q.file === here.file && !!f && f.func(q.offset)?.offset === f.func(here.offset)?.offset; if (p !== none && !same(p) && (fp || !same(at(lr)))) out.push(p); }
			while (saved) {
				const p = at(saved - 4), next = read(fp);
				if (p === none) break;
				if (out.length === DEEP) { out.push({ file: LEFT_OUT, offset: 0 }); break; }
				out.push(p);
				if (next <= fp) break; // the stack grows down, so callers are further up
				fp = next; saved = read(fp + 8);
			}
		}
		o.onSample(this.#of(w).path, out);
	}

	// ---- as an Observer (observer.ts) ---------------------------------------------------------------------------------------------------

	now(): number { return this.#m?.vtime ?? 0; }
	/** Everything is told at the moment that it happens. */ catchUp(): void {} flush(): void {}
	get missed(): number { return 0; }
	/** Who has the processor now. */
	get last(): Who { return this.#look?.who() ?? { tid: -1, tgid: -1 }; }
	program(tgid: number): string | undefined { return this.#procs.get(tgid)?.path; }
	parent(tgid: number): number | undefined { return this.#procs.get(tgid)?.parent; }
	get waiting(): Call[] { return (this.#calls?.underWay() ?? []).flatMap((x) => x.calls.map((o) => o.c)); }
	callStats(): CallStats | undefined { return this.#calls?.stats; }
	known(): Known {
		const live = [...this.#procs.values()].filter((p) => !p.dead), wanted = new Set(live.map((p) => p.parent)), here = new Set(live.map((p) => p.tgid));
		return {
			procs: [...live, ...[...this.#procs.values()].filter((p) => p.dead && wanted.has(p.tgid))].map((p) => ({ tgid: p.tgid, path: p.path, comm: "", ended: !!p.ended, ...(p.dead ? { dead: true } : {}), others: [...p.others], ...(p.parent === undefined ? {} : { parent: p.parent }), maps: [] })),
			files: this.#calls?.known(here), open: this.#calls?.underWay(),
		};
	}
	/** Comparisons can't be watched on such a machine, so nothing has any. */
	*decode(_: Iterable<Uint8Array>, _who?: unknown): Generator<never> {}
}

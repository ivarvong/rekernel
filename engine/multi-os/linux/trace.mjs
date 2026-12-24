// SPDX-License-Identifier: MIT
// Looks at a running Linux from outside: each system call with its process, and stack samples at exact instruction
// counts. Nothing is added to the guest and nothing in it changes; watched.mjs checks that.
import fs from "node:fs";
import { createHash } from "node:crypto";
import { dir } from "./host.mjs";
const hash = (b) => createHash("sha1").update(b).digest("latin1");
const calls = JSON.parse(fs.readFileSync(`${dir}/syscalls.json`));
const errors = { 1: "EPERM", 2: "ENOENT", 4: "EINTR", 5: "EIO", 6: "ENXIO", 9: "EBADF", 10: "ECHILD", 11: "EAGAIN", 12: "ENOMEM", 13: "EACCES", 14: "EFAULT", 16: "EBUSY", 17: "EEXIST", 20: "ENOTDIR", 21: "EISDIR", 22: "EINVAL", 25: "ENOTTY", 28: "ENOSPC", 29: "ESPIPE", 32: "EPIPE", 38: "ENOSYS", 39: "ENOTEMPTY", 88: "ENOTSOCK", 95: "EOPNOTSUPP", 97: "EAFNOSUPPORT", 104: "ECONNRESET", 111: "ECONNREFUSED", 115: "EINPROGRESS" };
// Which arguments are texts, and which are data that goes in (known at the call) or out (at the return, that many bytes).
const texts = { openat: [1], execve: [0], faccessat: [1], faccessat2: [1], newfstatat: [1], statx: [1], unlinkat: [1], mkdirat: [1], readlinkat: [1], renameat2: [1, 3], renameat: [1, 3], symlinkat: [0, 2], linkat: [1, 3], chdir: [0], mount: [0, 1, 2], fchmodat: [1], fchownat: [1], utimensat: [1], truncate: [0], statfs: [0] };
const into = { write: [1, 2], pwrite64: [1, 2], sendto: [1, 2] }, outof = { read: 1, pread64: 1, recvfrom: 1, getrandom: 0 };
const counts = { exit: 1, exit_group: 1, close: 1, brk: 1, read: 3, write: 3, openat: 3, execve: 1, dup: 1, fsync: 1, fdatasync: 1, getpid: 0, getppid: 0, gettid: 0, sync: 0, sched_yield: 0, rt_sigreturn: 0, getuid: 0, geteuid: 0, getgid: 0, getegid: 0, munmap: 2, mmap: 6, listen: 2, socket: 3, connect: 3, accept4: 4, bind: 3, wait4: 3, kill: 2, lseek: 3, dup3: 3, pipe2: 2, fcntl: 3, ioctl: 3, epoll_create1: 1, umask: 1, clone: 5 };
const quoted = (b) => JSON.stringify(Buffer.from(b).toString("latin1")).replace(/[\x7f-\xff]|\\u00(..)/g, (c, h) => h ? `\\x${h}` : `\\x${c.charCodeAt(0).toString(16)}`);

/** Names for addresses: the kernel's from its System.map, a program's from the files in the root archive. */
export class Names {
	constructor(map, cpio) {
		this.kernel = this.sort(fs.readFileSync(map, "latin1").split("\n").map((l) => l.split(" ")).filter((l) => /[tTwW]/.test(l[1])).map((l) => [BigInt(`0x${l[0]}`), l[2]]));
		this.at = Object.fromEntries(fs.readFileSync(map, "latin1").split("\n").map((l) => l.split(" ")).filter((l) => l[2]).map((l) => [l[2], BigInt(`0x${l[0]}`)]));
		this.known = new Map(); this.files = new Map(); const b = fs.readFileSync(cpio);
		for (let o = 0; o < b.length;) { const f = (i) => parseInt(b.toString("latin1", o + 6 + 8 * i, o + 14 + 8 * i), 16); const n = f(11), size = f(6), name = b.toString("latin1", o + 110, o + 110 + n - 1); const at = (o + 110 + n + 3) & ~3; if (name === "TRAILER!!!") break;
			if (size > 4096 && b.readUInt32LE(at) === 0x464c457f) this.index({ name, elf: b.subarray(at, at + size) }); o = (at + size + 3) & ~3; }
	}
	/** A page of a program's code is a page of its file, so what is in it says which. */
	index(file) { const e = file.elf, u = (o) => Number(e.readBigUInt64LE(o)); for (let i = 0; i < e.readUInt16LE(56); i++) { const p = u(32) + 56 * i; if (e.readUInt32LE(p) !== 1 || !(e.readUInt32LE(p + 4) & 1)) continue;
		for (let o = u(p + 8) & ~4095; o < u(p + 8) + u(p + 32); o += 4096) { const b = Buffer.alloc(4096); e.copy(b, 0, o, o + 4096); this.files.set(hash(b), { file, at: BigInt(o - u(p + 8) + u(p + 16)) }); } } }
	sort(l) { return l.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0); }
	symbols(file) {
		if (file.symbols) return file.symbols; const e = file.elf, u = (o) => Number(e.readBigUInt64LE(o)), so = u(40), out = [];
		for (let i = 0; i < e.readUInt16LE(60); i++) { const s = so + 64 * i, type = e.readUInt32LE(s + 4); if (type !== 2 && type !== 11) continue;
			const str = u(so + 64 * e.readUInt32LE(s + 40) + 24); for (let o = u(s + 24); o < u(s + 24) + u(s + 32); o += 24) if ((e[o + 4] & 15) === 2 && u(o + 8)) { const p = str + e.readUInt32LE(o); out.push([e.readBigUInt64LE(o + 8), e.toString("latin1", p, e.indexOf(0, p)), u(o + 16)]); } }
		return file.symbols = this.sort(out);
	}
	find(list, a) { let lo = 0, hi = list.length; while (lo < hi) { const k = (lo + hi) >> 1; if (list[k][0] <= a) lo = k + 1; else hi = k; } return list[lo - 1]; }
	of(m, a) { // the answer holds until a program maps or unmaps something
		const key = a >> 55n ? a : (BigInt.asUintN(64, m.x.reg(36)) << 64n) | a; let v = this.known.get(key); if (v === undefined) this.known.set(key, v = this.look(m, a)); return v; }
	look(m, a) {
		if (a >> 55n) return this.find(this.kernel, a - (this.slide ?? 0n))?.[1] ?? "?";
		const b = m.bytes(a & ~4095n, 4096); if (b.length < 4096) return "?"; const f = this.files.get(hash(b)); if (!f) return a >> 40n ? "[vdso or data]" : "?";
		const v = f.at + (a & 4095n), s = this.find(this.symbols(f.file), v), name = f.file.name.split("/").pop(); return s && v < s[0] + BigInt(s[2] || 4) ? `${name}:${s[1]}` : `${name}+0x${v.toString(16)}`;
	}
}

/** Follows a machine. call(event) gets each system call when it returns, sample(stack) comes every `every` instructions. */
export class Watcher {
	constructor(m, names, { call, sample, every = 0 }) {
		Object.assign(this, { m, names, call, sample, every: BigInt(every), open: new Map(), off: {}, comms: new Map() });
		m.bytes = function (va, n) { const out = Buffer.alloc(n), ram = new Uint8Array(this.x.memory.buffer, this.x.ram_ptr(), this.x.ram_len()); for (let i = 0; i < n;) { const o = this.x.whereis(va + BigInt(i)); if (o < 0) return out.subarray(0, i); const k = Math.min(n - i, 4096 - (o & 4095)); out.set(ram.subarray(o, o + k), i); i += k; } return out; };
		const nr = Object.fromEntries(Object.entries(calls).map(([k, v]) => [v, +k])), arg = (n, a, l) => m.x.watch_arg(BigInt(nr[n]), a, l);
		for (const n in texts) for (const a of texts[n]) arg(n, a, 8); for (const n in into) arg(n, ...into[n]); for (const n in outof) arg(n, outof[n], 9);
		this.next = this.every ? (m.x.vtime() / this.every + 1n) * this.every : 1n << 62n;
	}
	reg(i) { return BigInt.asUintN(64, this.m.x.reg(i)); }
	u64(va) { const b = this.m.bytes(va, 8); return b.length === 8 ? b.readBigUInt64LE() : 0n; }
	/** Learns where this kernel keeps what we need, from its symbols and two known tasks: number 0, "swapper", and number 1. */
	learn() {
		const N = this.names; N.slide = BigInt.asUintN(64, this.reg(39) - N.at.vectors); const at = (n) => N.at[n] + N.slide; const z = this.m.bytes(at("init_task"), 16384);
		const comm = z.indexOf("swapper"), task = this.u64(at("__entry_task") + this.reg(37)); if (comm < 0 || !task) { if (this.reg(33) === 0n && this.reg(39) >> 40n === 0xffffffn && !this.warned) { this.warned = true; console.error("this kernel hides its memory while programs run (page table isolation, which address randomization turns on): boot it with nokaslr to have process numbers"); } return false; }
		const t = this.m.bytes(task, comm + 16); if (t.length <= comm || this.reg(33) !== 0n) return false; // the first program that runs is process 1
		for (let o = 512; o < comm - 8; o += 8) if (t.readBigUInt64LE(o) === 0x1_0000_0001n && z.readBigUInt64LE(o) === 0n) { Object.assign(this.off, { pid: o, comm }); break; }
		for (let o = 0; o < comm; o += 8) if (z.readBigUInt64LE(o) === at("init_stack")) { this.off.stack = BigInt(o); break; }
		if (this.off.pid === undefined) return false;
		if (this.call) { this.m.x.watch_path(0, at("__entry_task")); this.m.x.watch_path(0, BigInt(this.off.pid)); this.m.x.watch_path(1, at("__entry_task")); this.m.x.watch_path(1, BigInt(this.off.pid + 4)); this.m.x.watch(1, 64); }
		return this.off.known = true;
	}
	who() {
		const task = this.off.known ? this.u64(this.names.at.__entry_task + this.names.slide + this.reg(37)) : 0n; if (!task) return { task, pid: 0, tid: 0, comm: "the start" };
		const t = this.m.bytes(task, this.off.comm + 16); return { task, comm: t.toString("latin1", this.off.comm).split("\0")[0], tid: t.readUInt32LE(this.off.pid), pid: t.readUInt32LE(this.off.pid + 4) };
	}
	stack(w) {
		const m = this.m, out = [this.reg(32)], fp = this.reg(29), kernel = this.reg(33) === 1n;
		const chain = (fp, high) => { for (let i = 0; i < 64 && fp && (fp >> 55n !== 0n) === high && !(fp & 7n); i++) { const next = this.u64(fp), ret = this.u64(fp + 8n); if (!ret) break; out.push(ret - 4n); if (next === fp) break; fp = next; } };
		// A function without a frame of its own, as most that call nothing: its caller is only in x30. Taken if the call there leads to this function.
		const direct = (pc, lr, fp) => { const b = this.m.bytes(lr - 4n, 4), i = b.length === 4 ? b.readUInt32LE() : 0; if (i >>> 26 !== 0x25 || this.u64(fp + 8n) === lr) return; const to = lr - 4n + BigInt.asIntN(28, BigInt(i & 0x3ffffff) << 2n), f = N.of(m, pc); if (N.of(m, to) === f && N.of(m, lr - 4n) !== f) out.push(lr - 4n); };
		const N = this.names; direct(out[0], this.reg(30), fp); chain(fp, kernel);
		if (kernel && w.task && this.off.stack !== undefined) { // the program's registers lie where the kernel saved them, at the top of the task's stack
			const top = this.u64(w.task + this.off.stack) + 16384n, e = this.open.get(w.tid);
			if (!this.off.regs && e) for (let n = 272n; n < 640n; n += 16n) if ([1, 2, 3, 4, 5, 6].every((k) => this.u64(top - n + BigInt(8 * k)) === e.a[k]) && e.a.slice(1).some((v) => v > 65535n)) { this.off.regs = n; break; }
			if (this.off.regs) { const r = top - this.off.regs, pc = this.u64(r + 256n); if (pc && !(pc >> 55n) && !(this.u64(r + 264n) & 15n)) { out.push(pc); direct(pc, this.u64(r + 240n), this.u64(r + 232n)); chain(this.u64(r + 232n), false); } } }
		return out.map((a) => this.names.of(m, a));
	}
	drain() {
		const x = this.m.x, n = x.events_len(); if (!n) return; const v = new BigUint64Array(x.memory.buffer, x.events_ptr(), n * 15), d = Buffer.from(x.memory.buffer, x.data_ptr(), x.data_len());
		for (let i = 0; i < n; i++) {
			const [kind, , at, tid, pid, nr] = v.subarray(i * 15, i * 15 + 6), name = calls[nr] ?? `call_${nr}`, bits = []; for (let o = Number(v[i * 15 + 13]), end = o + Number(v[i * 15 + 14]); o < end;) { const k = d.readUInt32LE(o); bits.push(Buffer.from(d.subarray(o + 4, o + 4 + k))); o += 4 + k; }
			if (kind === 0n) { const e = { at, tid: Number(tid), pid: Number(pid), name, a: [...v.slice(i * 15 + 6, i * 15 + 13)], texts: {} }; (texts[name] ?? []).forEach((k, j) => { e.texts[k] = quoted(bits[j]); }); if (into[name] && (bits[0].length || !e.a[into[name][1]])) e.data = [into[name][0], bits[0]];
				if (name === "exit" || name === "exit_group") this.done(e); else this.open.set(e.tid, e); }
			else { const e = this.open.get(Number(tid)); if (!e) continue; this.open.delete(e.tid); e.ret = BigInt.asIntN(64, v[i * 15 + 6]); e.until = at; const late = Number(v[i * 15 + 9]); // texts in pages that weren't there yet at the call
				(texts[name] ?? []).forEach((k) => { if (late >> k & 1) { const b = bits.shift(); if (name === "execve" && e.ret === 0n) e.texts[k] = "?"; else if (b.length) e.texts[k] = quoted(b); else delete e.texts[k]; } });
				if (outof[name] !== undefined && bits[0]) e.data = [outof[name], bits[0]]; this.done(e); }
		}
		x.events_clear();
	}
	done(e) {
		if (e.name === "execve" && e.ret === 0n) this.comms.set(e.pid, e.texts[0] === "?" ? "?" : e.texts[0].slice(1, -1).split("/").pop()); if ((e.name === "clone" || e.name === "clone3") && e.ret > 0n && this.comms.has(e.pid)) this.comms.set(Number(e.ret), this.comms.get(Number(e.ret)) ?? this.comms.get(e.pid));
		e.comm = this.comms.get(e.pid) ?? "init"; if (/^(execve|mmap|munmap|mprotect|mremap|exit_group)$/.test(e.name)) this.names.known.clear(); this.call(e);
	}
	run(until) {
		for (until = BigInt(until); ;) {
			let to = until < this.next ? until : this.next; if (!this.off.known) { const soon = this.m.x.vtime() + 50_000n; if (soon < to) to = soon; } else if (this.call) { const soon = this.m.x.vtime() + 20_000_000n; if (soon < to) to = soon; }
			const off = this.m.x.run(to) === 1; if (!this.off.known) this.learn(); this.drain(); if (off) return true; const t = this.m.x.vtime();
			if (t >= this.next) { const w = this.who(); this.sample?.({ at: this.m.x.icount(), who: w, stack: this.stack(w) }); this.next = (t / this.every + 1n) * this.every; } if (t >= until) return false;
		}
	}
}
const small = (v) => { const s = BigInt.asIntN(64, v), w = BigInt.asIntN(32, v); return s < 65536n && s > -65536n ? `${s}` : w < 0n && w > -4096n && v < 1n << 32n ? `${w}` : `0x${v.toString(16)}`; };
export const line = (e) => { const n = counts[e.name] ?? 4; const args = e.a.slice(0, Math.max(n, ...Object.keys(e.texts).map((k) => +k + 1))).map((v, k) => e.texts[k] ?? (e.data?.[0] === k ? quoted(e.data[1]) + (e.data[1].length === 64 ? "..." : "") : small(v)));
	return `${String(e.at).padStart(11)} ${e.pid}/${e.tid} ${e.comm}: ${e.name}(${args.join(", ")})${e.ret === undefined ? "" : ` = ${e.ret < 0n && e.ret > -4096n ? `-1 ${errors[-e.ret] ?? -e.ret}` : small(e.ret)}`}`; };

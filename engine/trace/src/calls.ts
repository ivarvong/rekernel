// SPDX-License-Identifier: MIT
// Every system call of a program: arguments, names, results, and for the calls with a rule in T below their data both ways. Clock reads
// and random bytes are among them, as are reads of the counter register, which don't enter the kernel. Seen from outside, like
// the decisions: the kernel's own telemetry isn't used for the data, so nothing is written in the guest and no ring overflows.

/** One system call, or one of the things that aren't: "start" (what exec put on the stack) and "counter" (MRS CNTVCT_EL0). */
export interface Call {
	name: string; nr: number;
	/** Machine.icount at the call and when its result reached the program. The same count as Rec.at, so both go in one order. */
	at: number; end: number;
	/** The same two moments in virtual time, in ns. `done` isn't a time if it didn't return. */
	t: number; done: number;
	tid: number; tgid: number;
	/** The registers x0 to x5 as they were. */
	args: bigint[];
	/** Undefined: it didn't return (exit, exec that worked, its thread was killed, the run ended). */
	ret?: bigint;
	/** Paths among the arguments, as written. */
	paths: string[];
	/** What the paths, or else the file descriptor, stand for: absolute, "." and ".." resolved, links not. Undefined if not known. */
	files: (string | undefined)[];
	/** Data the program gave: what it wrote or sent, addresses, structures. One piece for each buffer. */
	given: Uint8Array[];
	/** Data the program got, as it saw it on return: what it read, the time, random bytes. */
	got: Uint8Array[];
	/** Bytes of either that couldn't be read or were over `maxData`. */
	cut: number;
	/** The call may have moved data, or filled in a structure, that isn't here: sendfile and copy_file_range, most ioctls, control messages. With `cut` 0 and this false, all that the kernel took from the program's memory and put there is here (test/pointers.ts, test/written.ts). */
	noData: boolean;
	/** The kernel ran it again after a signal, so many times. */
	restarted: number;
	/** Its thread was killed in it. */
	killed?: boolean;
}
export interface CallStats {
	calls: number; /** Calls with something missing. */ cut: number; cutBytes: number;
	/** Calls that aren't in T: arguments and result only. */ unknown: number;
	/** Calls with `noData`. */ noData: number;
	/** Shared writable mappings made: data that goes through these is not seen. */ sharedMaps: number;
	/** Still waiting when their thread was killed or the run ended. */ open: number;
}

// What each call's pointers mean. p: a path (its directory is the argument before, if that is a descriptor: P). i<n>:<arg> data in,
// length in arg. o<n>: data out, length is the result, or that of the buffer if that is less: the next argument, or o<n>:<arg>. O<n>*<k>: the result times k. s<n>:<bytes> a structure out, on success. S<n>:<bytes> one in.
// b<n>:<arg> a buffer both ways of arg*8 bytes (poll). The kernel takes such counts as 32 bits. v<n> / V<n>: iovec in / out, count in the next argument. m<n> / M<n>: msghdr in / out. l<n>: address out, its length at the next argument.
// a<n>: argv-like list of strings. n<n>*<k> / N<n>*<k>: a list in / out of k bytes each, as many as argument 0 / the result says. e<n>: a set of descriptors, as many bits as argument 0 says, both ways. f: the first argument is a descriptor. g<n>: so is that one.
// x: data goes somewhere that isn't followed, or a structure isn't recorded (noData). x<n>: only if argument n isn't 0. c<n>: by request (BY): argument n, and the next one is a value or a pointer.
// t<n>: a string in. y<n>:<bytes>: out on success and if a signal ended it. j<n>:<bytes>: out only then. u: futex, whose timeout depends on the operation. k<n>: pselect6's signal mask. q: the thread's number and its pidfd.
const T: Record<number, string> = Object.fromEntries(`
5 setxattr p0 t1 i2:3;6 lsetxattr p0 t1 i2:3;7 fsetxattr f t1 i2:3;8 getxattr p0 t1 o2;9 lgetxattr p0 t1 o2;10 fgetxattr f t1 o2;11 listxattr p0 o1;12 llistxattr p0 o1;13 flistxattr f o1;14 removexattr p0 t1;15 lremovexattr p0 t1;16 fremovexattr f t1;17 getcwd o0;19 eventfd2;20 epoll_create1;21 epoll_ctl f S3:16;22 epoll_pwait f O1*16 S4:8;23 dup f;24 dup3 f;25 fcntl f c1;26 inotify_init1;27 inotify_add_watch f p1;29 ioctl f c1
32 flock f;33 mknodat P1;34 mkdirat P1;35 unlinkat P1;36 symlinkat p0 P2;37 linkat P1 P3;38 renameat P1 P3;39 umount2 p0;40 mount p0 p1 p2 x4;43 statfs p0 s1:120;44 fstatfs f s1:120;45 truncate p0;46 ftruncate f;47 fallocate f;48 faccessat P1;49 chdir p0
50 fchdir f;51 chroot p0;52 fchmod f;53 fchmodat P1;54 fchownat P1;55 fchown f;56 openat P1;57 close f;59 pipe2 s0:8;61 getdents64 f o1;62 lseek f;63 read f o1;64 write f i1:2;65 readv f V1;66 writev f v1;67 pread64 f o1;68 pwrite64 f i1:2;69 preadv f V1;70 pwritev f v1
71 sendfile f g1 x;72 pselect6 e1 e2 e3 S4:16 k5 y4:16;73 ppoll b0:1 S2:16 S3:8 y2:16;74 signalfd4 f S1:8;76 splice f g2 x;77 tee f g1 x;75 vmsplice f x;78 readlinkat P1 o2;79 newfstatat P1 s2:128;80 fstat f s1:128;81 sync;82 fsync f;83 fdatasync f;84 sync_file_range f;85 timerfd_create;86 timerfd_settime f S2:32 s3:32;87 timerfd_gettime f s1:32;88 utimensat P1 S2:32
90 capget x;91 capset x;92 personality;93 exit;94 exit_group;95 waitid s2:28 s4:144;96 set_tid_address;97 unshare;98 futex u;99 set_robust_list;100 get_robust_list x;101 nanosleep S0:16 j1:16;102 getitimer s1:32;103 setitimer S1:32 s2:32;107 timer_create S1:64 s2:4;108 timer_gettime s1:32;110 timer_settime S2:32 s3:32;111 timer_delete;112 clock_settime S1:16;113 clock_gettime s1:16;114 clock_getres s1:16;115 clock_nanosleep S2:16 j3:16
116 syslog x1;117 ptrace x;118 sched_setparam S1:4;119 sched_setscheduler S2:4;120 sched_getscheduler;121 sched_getparam s1:4;122 sched_setaffinity i2:1;123 sched_getaffinity o2:1;124 sched_yield;129 kill;130 tkill;131 tgkill;132 sigaltstack S0:24 s1:24;133 rt_sigsuspend S0:8;134 rt_sigaction S1:32 s2:32;135 rt_sigprocmask S1:8 s2:8;136 rt_sigpending s0:8;137 rt_sigtimedwait S0:8 S2:16 s1:128;138 rt_sigqueueinfo S2:128;139 rt_sigreturn
140 setpriority;141 getpriority;142 reboot x3;143 setregid;144 setgid;145 setreuid;146 setuid;147 setresuid;148 getresuid s0:4 s1:4 s2:4;149 setresgid;150 getresgid s0:4 s1:4 s2:4;153 times s0:32;154 setpgid;155 getpgid;156 getsid;157 setsid;158 getgroups N1*4;159 setgroups n1*4;160 uname s0:390;161 sethostname i0:1;162 setdomainname i0:1;163 getrlimit s1:16;164 setrlimit S1:16;165 getrusage s1:144;166 umask;167 prctl c0;168 getcpu s0:4 s1:4
169 gettimeofday s0:16 s1:8;172 getpid;173 getppid;174 getuid;175 geteuid;176 getgid;177 getegid;178 gettid;179 sysinfo s0:112;198 socket;199 socketpair s3:8;200 bind f i1:2;201 listen f;202 accept f l1;203 connect f i1:2;204 getsockname f l1;205 getpeername f l1;206 sendto f i1:2 i4:5;207 recvfrom f o1 l4;208 setsockopt f i3:4;209 getsockopt f l3;210 shutdown f;211 sendmsg f m1;212 recvmsg f M1;213 readahead f
214 brk;215 munmap;216 mremap;220 clone q;221 execve p0 a1 a2;222 mmap;223 fadvise64 f;226 mprotect;227 msync;228 mlock;229 munlock;230 mlockall;232 mincore x;233 madvise;242 accept4 f l1;260 wait4 s1:4 s3:144;261 prlimit64 S2:16 s3:16;267 syncfs f;276 renameat2 P1 P3;277 seccomp x2;278 getrandom o0;279 memfd_create p0;281 execveat P1 a2 a3;283 membarrier;284 mlock2;285 copy_file_range f g2 x;286 preadv2 f V1;287 pwritev2 f v1;291 statx P1 s4:256;293 rseq
424 pidfd_send_signal S2:128;434 pidfd_open;435 clone3 i0:1 q;436 close_range;437 openat2 P1 S2:24;439 faccessat2 P1;441 epoll_pwait2 f O1*16 S3:16 S4:8;452 fchmodat2 P1`.trim().split(/[;\n]/).map((x) => { const [nr, ...r] = x.split(" "); return [Number(nr), r.join(" ")]; }));
type Op = { k: string; n: number; x: number };
interface Spec { name: string; ops: Op[]; fd: boolean }
export const SPEC = new Map<number, Spec>(Object.entries(T).map(([nr, s]) => {
	const [name, ...r] = s.split(" ");
	return [Number(nr), { name: name!, fd: r.includes("f"), ops: r.filter((x) => x !== "f").map((x) => { const m = /^(\w)(\d?)(?:[:*](\d+))?$/.exec(x)!; return { k: m[1]!, n: m[2] ? +m[2] : -1, x: +(m[3] ?? (m[1] === "o" ? +m[2]! + 1 : 0)) }; }) }];
}));
export const callName = (nr: number): string => SPEC.get(nr)?.name ?? `call_${nr}`;

/** What ioctl, fcntl and prctl move, by request: in, out. A request that isn't here is noData, unless its argument can't be an address. */
const BY: Record<number, Record<number, [number, number]>> = { 29: { 0x5401: [0, 36], 0x5402: [36, 0], 0x5403: [36, 0], 0x5404: [36, 0], 0x540f: [0, 4], 0x5410: [4, 0], 0x5413: [0, 8], 0x5414: [8, 0], 0x541b: [0, 4], 0x5421: [4, 0], 0x5429: [0, 4], 0x5450: [0, 0], 0x5451: [0, 0], 0x8913: [40, 40], 0x8914: [40, 0], 0x8915: [40, 40], 0x8916: [40, 0], 0x891b: [40, 40], 0x891c: [40, 0], 0x8927: [40, 40], 0x8933: [40, 40] },
	// record locks, who gets the signals, how long data lives
	25: { 5: [32, 32], 6: [32, 0], 7: [32, 0], 15: [8, 0], 16: [0, 8], 36: [32, 32], 37: [32, 0], 38: [32, 0], 1035: [0, 8], 1036: [8, 0], 1037: [0, 8], 1038: [8, 0] },
	167: { 2: [0, 4], 16: [0, 16], 37: [0, 4], 40: [0, 8] } };
// These take a number or nothing, and a program may leave anything in the register.
for (const [nr, l] of [[25, [0, 1, 2, 3, 4, 8, 9, 10, 11, 1024, 1025, 1026, 1030, 1031, 1032, 1033, 1034]], [167, [1, 3, 4, 7, 8, 13, 14, 21, 23, 24, 27, 28, 29, 30, 33, 34, 36, 38, 39, 41, 42, 47, 52, 53, 55, 56]]] as [number, number[]][]) for (const k of l) BY[nr]![k] = [0, 0];
const EINTR = 4;
/** No read or write moves more (MAX_RW_COUNT), whatever length it is given. */
const MOST = 0x7ffff000;
/** For test/written.ts: is told from where each piece of `got` is. */
export const seen: { got?: ((va: number, n: number) => void) | undefined } = {};
const AT_FDCWD = -100, PAGE = 4096, text = new TextDecoder();
const i32 = (v: bigint): number => Number(BigInt.asIntN(32, v));
/** A process's descriptors and current directory. Threads share one, a child has a copy. */
class Files {
	fd = new Map<number, { name: string | undefined; cloexec: boolean }>(); cwd: string | undefined = "/";
	copy(): Files { const f = new Files(); for (const [k, v] of this.fd) f.fd.set(k, { ...v }); f.cwd = this.cwd; return f; }
}
export const resolve = (dir: string | undefined, p: string): string | undefined => {
	if (!p.startsWith("/")) { if (dir === undefined || !dir.startsWith("/")) return undefined; p = `${dir}/${p}`; }
	const out: string[] = [];
	for (const c of p.split("/")) if (c === "..") out.pop(); else if (c && c !== ".") out.push(c);
	return `/${out.join("/")}`;
};
interface Open { c: Call; spec: Spec | undefined; pc: number; sp: number; want: boolean; late: { list: Uint8Array[]; i: number; at: number; n: number }[]; names: { i: number; p: number; at: number; dir: string | undefined }[]; ns: number[]; /** Bytes it may still take: a program can name the same page any number of times. */ room: number; /** What an address had room for, -1 if that couldn't be read. */ len: number; /** A buffer that may stay as it was. */ before?: Uint8Array | undefined; again?: boolean }
export interface UnderWay { tid: number; calls: Omit<Open, "spec">[] }

export class Calls {
	readonly stats: CallStats = { calls: 0, cut: 0, cutBytes: 0, unknown: 0, noData: 0, sharedMaps: 0, open: 0 };
	#u8: Uint8Array; #dv: DataView; #max: number;
	#x = 0; #cpu = 0; #tid = 0; #tgid = 0; #want = false; #n = 0;
	#open = new Map<number, Open[]>(); #files = new Map<number, Files>(); #fresh = new Set<number>();
	#emit: (c: Call) => void; #now: () => number;

	/** Nobody looked at calls before: which files are open, and where the processes stand, isn't known. */
	#late = false;

	constructor(memory: any, maxData: number, emit: (c: Call) => void, now: () => number = () => 0) { this.#now = now; this.#u8 = new Uint8Array(memory.buffer); this.#dv = new DataView(memory.buffer); this.#max = maxData; this.#emit = emit; }

	// ---- from the observer ---------------------------------------------------------------------------------------------------
	/** The memory of the program that runs, if it is one compiled ahead of time: its addresses are in that, and not in the machine's. */
	own: (() => Uint8Array) | undefined;
	task(tid: number, tgid: number, want: boolean): void { this.#tid = tid; this.#tgid = tgid; this.#want = want; }
	/** exec: the next entry of this process is at its first instruction, with its arguments on the stack. */
	exec(tgid: number): void {
		this.#fresh.add(tgid);
		const f = this.#of(tgid);
		for (const [k, v] of f.fd) if (v.cloexec) f.fd.delete(k);
	}
	/** A child process. */
	/** A thread has ended. A call that it was in never returns. */
	ended(tid: number): void { for (const o of this.#open.get(tid) ?? []) this.#never(o); this.#open.delete(tid); }
	#never(o: Open): void { o.c.killed = true; if (o.want) this.stats.open++; this.#finish(o); }
	child(parent: number, tgid: number, shared: boolean): void { const f = this.#of(parent); this.#files.set(tgid, shared ? f : f.copy()); }
	/** The descriptors of the processes in `of`, as plain data; know() takes it. */
	known(of: Set<number>): { tgid: number; cwd: string | undefined; fd: [number, string | undefined, boolean][]; /** It has started a program that hasn't run yet. */ fresh?: boolean; /** It shares them with this process (CLONE_FILES). */ like?: number }[] {
		const first = new Map<Files, number>();
		return [...this.#files].filter(([tgid]) => of.has(tgid)).map(([tgid, f]) => {
			const like = first.get(f), fresh = this.#fresh.has(tgid);
			if (like !== undefined) return { tgid, cwd: undefined, fresh, like, fd: [] };
			first.set(f, tgid);
			return { tgid, cwd: f.cwd, fresh, fd: [...f.fd].map(([n, v]) => [n, v.name, v.cloexec]) };
		});
	}
	/** The calls under way, as plain data, for a machine restored from a snapshot taken now. */
	underWay(): UnderWay[] { return [...this.#open].filter(([, l]) => l.length).map(([tid, l]) => ({ tid, calls: structuredClone(l.map(({ spec: _, ...o }) => o)) })); }
	goOn(k: UnderWay[]): void { for (const { tid, calls } of k) this.#open.set(tid, structuredClone(calls).map((o) => ({ ...o, spec: SPEC.get(o.c.nr) }))); }
	know(k: ReturnType<Calls["known"]> | undefined): void { if (!k) { this.#late = true; return; } for (const p of k) { if (p.fresh) this.#fresh.add(p.tgid); if (p.like !== undefined) { this.#files.set(p.tgid, this.#of(p.like)); continue; } const f = new Files(); f.cwd = p.cwd; for (const [n, name, cloexec] of p.fd) f.fd.set(n, { name, cloexec }); this.#files.set(p.tgid, f); } }
	#of(tgid: number): Files { let f = this.#files.get(tgid); if (!f) { this.#files.set(tgid, (f = new Files())); if (this.#late) f.cwd = undefined; } return f; }
	#reg(i: number): bigint { return this.#dv.getBigUint64(this.#x + 8 * i, true); }
	#num(i: number): number { return this.#dv.getUint32(this.#x + 8 * i, true) + this.#dv.getUint32(this.#x + 8 * i + 4, true) * 4294967296; }

	enter(x: number, cpu: number, icount: number): void {
		this.#x = x; this.#cpu = cpu; this.#n = icount;
		// The kernel starts a program with every register 0 but SP and PC. Without that check, an exec that a restored machine still
		// has in its telemetry would be taken for one that comes now, and whatever is on the stack for a list of arguments.
		if (this.#fresh.size && this.#fresh.delete(this.#tgid) && this.#blank()) {
			// exec doesn't return. Text of its arguments that wasn't in memory at the call is in "start", which comes next.
			// A thread that isn't the first gets the number of the first by it, which is gone.
			for (const l of this.#open.values()) if (l[0]?.c.tgid === this.#tgid) for (const o of l.splice(0)) { if (o.c.nr === 221 || o.c.nr === 281) o.c.cut = 0; this.#finish(o); }
			this.#start();
			return;
		}
		const list = this.#open.get(this.#tid);
		if (!list?.length) return;
		const o = list[list.length - 1]!, pc = this.#num(32);
		// A handler runs first; the call's result is where the handler returns to.
		if (this.#num(31) !== o.sp || (pc !== o.pc + 4 && pc !== o.pc)) return;
		list.pop();
		if (pc === o.pc) { o.c.restarted++; list.push(o); o.again = true; return; }
		this.#done(o);
	}
	#blank(): boolean { for (let i = 0; i < 31; i++) if (this.#reg(i)) return false; return true; }
	/** Whose registers a call is made with, if somebody else has entered since. */
	at(x: number, cpu: number): void { this.#x = x; this.#cpu = cpu; }
	leave(icount: number, ev: number): void {
		if (!this.#x) return;
		this.#n = icount;
		if (ev !== 1) return;
		const pc = this.#num(32) - 4, sp = this.#num(31), list = this.#open.get(this.#tid) ?? [];
		this.#open.set(this.#tid, list);
		const nr = i32(this.#reg(8)), spec = SPEC.get(nr), args = [0, 1, 2, 3, 4, 5].map((i) => this.#reg(i));
		// A handler runs below what it interrupted, or on a stack of its own. So whoever calls from the same place on the stack is back in the program itself.
		for (let top; (top = list[list.length - 1]) && top.sp === sp;) {
			if (top.again && top.pc === pc && args.every((v, i) => v === top!.c.args[i])) { top.again = false; return; } // the kernel runs it again: one call
			list.pop(); this.#never(top); // a handler jumped out of it: siglongjmp()
		}
		const c: Call = { name: spec?.name ?? `call_${nr}`, nr, at: icount - 1, end: icount, t: this.#now(), done: -1, tid: this.#tid, tgid: this.#tgid, args, paths: [], files: [], given: [], got: [], cut: 0, noData: !spec, restarted: 0 };
		const o: Open = { c, spec, pc, sp, want: this.#want, late: [], names: [], ns: args.map(Number), room: this.#u8.length, len: 0 };
		if (nr === 139) { this.#finish(o); return; } // rt_sigreturn goes back to where the signal came
		const f = this.#of(this.#tgid), dir = (i: number): string | undefined => (i32(args[i]!) === AT_FDCWD ? f.cwd : f.fd.get(i32(args[i]!))?.name);
		if (spec?.fd) c.files.push(f.fd.get(i32(args[0]!))?.name);
		for (const op of spec?.ops ?? []) {
			const p = o.ns[op.n]!;
			if (op.k === "g") { c.files.push(f.fd.get(i32(args[op.n]!))?.name); continue; }
			if (op.k === "p" || op.k === "P") {
				const s = p ? this.#str(p) : "", at = op.k === "P" ? dir(op.n - 1) : f.cwd;
				if (s === undefined) { c.cut++; o.names.push({ i: c.files.length, p: c.paths.length, at: p, dir: at }); }
				c.paths.push(s ?? "");
				c.files.push(s === undefined ? undefined : s || op.k === "p" ? resolve(at, s) : at);
			}
			if (op.k === "x" && (op.n < 0 || p)) c.noData = true;
			if (op.k === "c") {
				const how = BY[nr]![o.ns[op.n]!], at = o.ns[op.n + 1]!;
				if (nr === 167 && o.ns[0] === 15) { if (o.want) this.#text(o, at); } // PR_SET_NAME
				else if (nr === 167 && o.ns[0] === 0x53564d41) { if (o.want) this.#text(o, o.ns[4]!); } // PR_SET_VMA: a name for memory
				else if (!how) c.noData ||= at >= PAGE || (nr === 167 && o.ns.slice(2, 5).some((v) => v >= PAGE));
				else if (o.want && how[0]) this.#take(o, c.given, at, how[0]);
				continue;
			}
			if (op.k === "u") { // WAIT, LOCK_PI, WAIT_BITSET, WAIT_REQUEUE_PI, LOCK_PI2: only these have a timeout there
				if (o.want && [0, 6, 9, 11, 13].includes(Number(args[1]! & 127n)) && o.ns[3]) this.#take(o, c.given, o.ns[3]!, 16);
				continue;
			}
			if (!o.want || !p) continue;
			if (op.k === "l") { const n = this.#read(o.ns[op.n + 1]!, 4); o.len = n ? new DataView(n.buffer).getUint32(0, true) : -1; }
			else if (op.k === "t") this.#text(o, p);
			else if (op.k === "k") { const b = this.#read(p, 16), at = b ? Number(new DataView(b.buffer).getBigUint64(0, true)) : 0; if (!b) c.cut++; if (at) this.#take(o, c.given, at, 8); }
			else if (op.k === "e") this.#take(o, c.given, p, Math.ceil(Math.max(0, i32(args[0]!)) / 64) * 8);
			else if (op.k === "n") this.#take(o, c.given, p, o.ns[0]! * op.x);
			else if (op.k === "i") this.#take(o, c.given, p, o.ns[op.x]!);
			else if (op.k === "S") this.#take(o, c.given, p, op.x);
			else if (op.k === "b") this.#take(o, c.given, p, (o.ns[op.x]! % 2 ** 32) * 8);
			else if (op.k === "v") for (const [a, n] of this.#iov(o, p, o.ns[op.n + 1]! % 2 ** 32)) this.#take(o, c.given, a, n);
			else if (op.k === "m") this.#msg(o, c.given, p, Infinity);
			else if (op.k === "a") for (let i = 0; i < 4096; i++) {
				const q = this.#read(p + 8 * i, 8), a = q ? Number(new DataView(q.buffer).getBigUint64(0, true)) : 0;
				if (!q) c.cut++;
				if (!a) break;
				const s = this.#str(a);
				if (s === undefined || i === 4095) c.cut++; else c.given.push(new TextEncoder().encode(s));
			}
		}
		if (o.want && nr === 207 && Number(args[3]) & 0x20) o.before = this.#read(o.ns[1]!, Math.min(o.ns[2]!, 65536), true);
		if (nr === 93 || nr === 94) { this.#finish(o); return; }
		list.push(o);
	}
	counter(pc: number, value: number): void {
		if (!this.#want) return;
		this.stats.calls++;
		// The value is the instruction count itself.
		this.#emit({ name: "counter", nr: -1, at: value, end: value, t: this.#now(), done: this.#now(), tid: this.#tid, tgid: this.#tgid, args: [BigInt(pc)], ret: BigInt(value), paths: [], files: [], given: [], got: [], cut: 0, noData: false, restarted: 0 });
	}
	/** Calls that haven't returned: reported without a result. */
	finish(): void { for (const l of this.#open.values()) for (const o of l.splice(0)) { if (o.want) this.stats.open++; this.#finish(o); } }

	// ---- results ---------------------------------------------------------------------------------------------------------------
	#done(o: Open): void {
		const c = o.c, ret = BigInt.asIntN(64, this.#reg(0)), r = Number(ret), ok = r >= 0 || r < -4095, a = o.ns;
		c.ret = ret; c.end = this.#n; c.done = this.#now();
		for (const l of o.late) { const had = l.list[l.i]!.length, b = this.#read(l.at, Math.min(l.n, had + o.room), true)!; if (b.length > had) { l.list[l.i] = b; c.cut -= b.length - had; o.room -= b.length - had; } }
		for (const l of o.names) { const s = this.#str(l.at); if (s !== undefined) { c.paths[l.p] = s; c.files[l.i] = resolve(l.dir, s); c.cut--; } }
		this.#track(c, r, ok);
		if (o.want && (ok || r === -EINTR)) for (const op of o.spec?.ops ?? []) {
			const p = a[op.n]!;
			if (op.k === "y" ? p : op.k === "j" && !ok && p && !(c.nr === 115 && a[1]! & 1)) this.#take(o, c.got, p, op.x, true);
			if (!ok) continue;
			if (op.k === "c") { const n = BY[c.nr]![a[op.n]!]?.[1]; if (n) this.#take(o, c.got, a[op.n + 1]!, n, true); }
			else if (op.k === "q" && r > 0) this.#born(o);
			if (!p) continue;
			if (op.k === "o") {
				if (r > 0) this.#take(o, c.got, p, Math.min(r, a[op.x]!), true);
				// With MSG_TRUNC, TCP throws the data away and says how much. Then these bytes were there before.
				const g = c.got[0], b = o.before; if (g?.length && b && b.length >= g.length && g.every((v, i) => v === b[i])) { c.got[0] = new Uint8Array(0); c.noData = true; }
			} // MSG_TRUNC, or a buffer of 0: the result says how much there is, not how much it got
			else if (op.k === "e") this.#take(o, c.got, p, Math.ceil(Math.max(0, i32(c.args[0]!)) / 64) * 8, true);
			else if (op.k === "N") { if (r > 0 && a[0]) this.#take(o, c.got, p, r * op.x, true); }
			else if (op.k === "O") { if (r > 0) this.#take(o, c.got, p, r * op.x, true); }
			else if (op.k === "s") { if (c.nr !== 260 || r > 0) this.#take(o, c.got, p, op.x, true); }
			else if (op.k === "b") this.#take(o, c.got, p, (a[op.x]! % 2 ** 32) * 8, true);
			else if (op.k === "V") { let left = r; for (const [q, n] of this.#iov(o, p, a[op.n + 1]! % 2 ** 32)) { if (left <= 0) break; this.#take(o, c.got, q, Math.min(n, left), true); left -= n; } }
			else if (op.k === "M") this.#msg(o, c.got, p, r);
			else if (op.k === "l") { const n = this.#read(a[op.n + 1]!, 4); const has = n ? new DataView(n.buffer).getUint32(0, true) : 0; if (o.len < 0 || !n) c.cut++; else if (has > o.len) c.noData = true; else seen.got?.(a[op.n + 1]!, 4); if (n) this.#take(o, c.got, p, o.len < 0 ? has : Math.min(o.len, has), true); }
		}
		this.#finish(o);
	}
	/** clone and clone3 with CLONE_PIDFD or CLONE_PARENT_SETTID. */
	#born(o: Open): void {
		const three = o.c.nr === 435, s = three ? o.c.given[0] : undefined;
		if (three && !(s && s.length >= 40)) { o.c.cut++; return; }
		const d = three ? new DataView(s!.buffer, s!.byteOffset) : undefined, flags = three ? d!.getUint32(0, true) : o.ns[0]! % 2 ** 32;
		if (three && s!.length >= 80 && d!.getUint32(72, true)) o.c.noData = true; // the numbers it asked for
		if (flags & 0x1000) this.#take(o, o.c.got, three ? Number(d!.getBigUint64(8, true)) : o.ns[2]!, 4, true);
		if (flags & 0x100000) this.#take(o, o.c.got, three ? Number(d!.getBigUint64(24, true)) : o.ns[2]!, 4, true);
	}
	#text(o: Open, p: number): void { const s = p ? this.#str(p) : ""; if (s === undefined) o.c.cut++; else o.c.given.push(new TextEncoder().encode(s)); }
	#finish(o: Open): void {
		if (!o.want) return;
		const s = this.stats, c = o.c;
		s.calls++;
		if (!o.spec) s.unknown++;
		if (c.noData) s.noData++;
		if (c.cut > 0) { s.cut++; s.cutBytes += c.cut; }
		if (c.nr === 222 && (Number(c.args[2]) & 2) && (Number(c.args[3]) & 1)) s.sharedMaps++;
		this.#emit(c);
	}
	#track(c: Call, r: number, ok: boolean): void {
		const f = this.#of(c.tgid), a = c.args.map((v) => i32(v)), put = (fd: number, name: string | undefined, cloexec: boolean): void => void f.fd.set(fd, { name, cloexec });
		if (c.nr === 57 || (c.nr === 24 && ok)) f.fd.delete(a[c.nr === 57 ? 0 : 1]!); // close() frees the number even if it reports an error
		if (!ok) return;
		const X = 0o2000000; // O_CLOEXEC, and the same bit for sockets, pipes, epoll
		switch (c.nr) {
			case 56: put(r, c.files[0], !!(a[2]! & X)); break;
			case 437: put(r, c.files[0], false); break;
			case 23: put(r, f.fd.get(a[0]!)?.name, false); c.files.push(f.fd.get(r)!.name); break;
			case 24: put(r, c.files[0], !!(a[2]! & X)); break;
			case 25: if (a[1] === 0 || a[1] === 1030) put(r, c.files[0], a[1] === 1030); else if (a[1] === 2) { const e = f.fd.get(a[0]!); if (e) e.cloexec = !!(a[2]! & 1); } break;
			case 29: { const e = f.fd.get(a[0]!); if (e && (a[1] === 0x5451 || a[1] === 0x5450)) e.cloexec = a[1] === 0x5451; break; } // FIOCLEX, FIONCLEX
			case 49: f.cwd = c.files[0]; break;
			case 50: f.cwd = c.files[0]; break;
			case 20: put(r, "[epoll]", !!(a[0]! & X)); break;
			case 19: put(r, "[eventfd]", !!(a[1]! & X)); break;
			case 85: put(r, "[timerfd]", !!(a[1]! & X)); break;
			case 26: put(r, "[inotify]", !!(a[0]! & X)); break;
			case 279: put(r, `[memfd ${c.paths[0]}]`, !!(a[1]! & 1)); break;
			case 198: case 202: case 242: { const name = `[socket ${c.at}]`; put(r, name, c.nr !== 202 && !!(a[c.nr === 198 ? 1 : 3]! & X)); c.files.push(name); break; }
			case 38: case 276: { // a folder that was moved takes those who stand in it along
				const [from, to] = c.files, flags = c.nr === 276 ? a[4]! : 0, go = (d: string | undefined, x: string, y: string): string | undefined => (d === x || d?.startsWith(`${x}/`) ? y + d.slice(x.length) : undefined);
				if (from && to) for (const p of new Set(this.#files.values())) p.cwd = go(p.cwd, from, to) ?? (flags & 2 ? go(p.cwd, to, from) : undefined) ?? p.cwd;
				break;
			}
			case 59: case 199: {
				const b = this.#read(Number(c.args[c.nr === 59 ? 0 : 3]!), 8), what = c.nr === 59 ? "pipe" : "socket";
				if (b) { const d = new DataView(b.buffer), e = !!(a[1]! & X); put(d.getInt32(0, true), `[${what} ${c.at} a]`, e); put(d.getInt32(4, true), `[${what} ${c.at} b]`, e); }
				break;
			}
			case 436: for (const k of [...f.fd.keys()]) if (k >= a[0]! >>> 0 && k <= a[1]! >>> 0) { if (a[2]! & 4) f.fd.get(k)!.cloexec = true; else f.fd.delete(k); } break;
		}
	}
	/** What a new program finds on its stack: arguments, environment, and 16 random bytes that seed its libc. */
	#start(): void {
		if (!this.#want) return;
		const c: Call = { name: "start", nr: -2, at: this.#n, end: this.#n, t: this.#now(), done: this.#now(), tid: this.#tid, tgid: this.#tgid, args: [], paths: [], files: [], given: [], got: [], cut: 0, noData: false, restarted: 0 };
		let p = this.#num(31);
		let end = false; // of what can be read: nothing after it means anything
		const word = (): number => { const b = end ? undefined : this.#read(p, 8); p += 8; if (!b) { if (!end) c.cut += 8; end = true; return 0; } return Number(new DataView(b.buffer).getBigUint64(0, true)); };
		const argc = word();
		for (let i = 0; i < argc && !end; i++) { const s = this.#str(word()); if (s === undefined) c.cut++; else c.paths.push(s); }
		word();
		for (let q; (q = word());) { const s = this.#str(q); if (s === undefined) c.cut++; else c.given.push(new TextEncoder().encode(s)); }
		for (let k; (k = word());) { const v = word(); if (k === 25) { const b = this.#read(v, 16); if (b) c.got.push(b); else c.cut += 16; } }
		this.stats.calls++; if (c.cut) { this.stats.cut++; this.stats.cutBytes += c.cut; }
		this.#emit(c);
	}

	// ---- the program's memory, through its page table (kw_emu.h: Sv48) -----------------------------------------------------------
	#page(va: number): number {
		const base = Number(this.#dv.getBigUint64(this.#cpu, true));
		let table = Number(this.#dv.getBigUint64(this.#cpu + 8, true));
		for (let level = 3; level >= 0; level--) {
			const i = Math.floor(va / 2 ** (12 + 9 * level)) % 512, e = this.#dv.getBigUint64(base + table + 8 * i, true);
			if (!(e & 1n)) return -1;
			const at = Number((e >> 10n) & 0xfffffffffffn) * PAGE;
			if (e & 14n) return level ? -1 : base + at;
			table = at;
		}
		return -1;
	}
	/** `n` bytes at `va`, or undefined if some aren't there. `some`: then as many as there are. Nothing is set aside for a length before its pages are seen: it is only a number that the program gave. */
	#read(va: number, n: number, some = false): Uint8Array<ArrayBuffer> | undefined {
		if (!(va >= 0 && va < 2 ** 48)) return some ? new Uint8Array(0) : undefined;
		if (this.own) { const b = this.own().slice(va, va + n); return some || b.length === n ? (b as Uint8Array<ArrayBuffer>) : undefined; }
		const at: number[] = [], first = PAGE - (va % PAGE);
		for (let k = 0; k < n; k += at.length === 1 ? first : PAGE) {
			const h = va + k < 2 ** 48 ? this.#page(va + k) : -1;
			if (h < 0) { if (!some) return undefined; n = k; break; }
			at.push(h);
		}
		const out = new Uint8Array(n);
		let k = 0;
		for (const h of at) { const off = (va + k) % PAGE, m = Math.min(PAGE - off, n - k); out.set(this.#u8.subarray(h + off, h + off + m), k); k += m; }
		return out;
	}
	#str(va: number): string | undefined {
		let s: number[] = [];
		if (this.own) { const m = this.own(), e = m.indexOf(0, va); return e < 0 || e - va >= 131072 ? undefined : text.decode(m.slice(va, e)); }
		for (let k = 0; k < 131072;) {
			const off = (va + k) % PAGE, h = this.#page(va + k);
			if (h < 0) return undefined;
			for (let i = off; i < PAGE; i++, k++) { const b = this.#u8[h + i]!; if (!b) return text.decode(Uint8Array.from(s)); s.push(b); }
		}
		return undefined;
	}
	/** Data at `va`. A page that isn't there yet at the call (after a fork, say) is there when the kernel has read it: then it is taken at the return. */
	#take(o: Open, list: Uint8Array[], va: number, n: number, last = false): void {
		if (!(n > 0)) { list.push(new Uint8Array(0)); return; }
		n = Math.min(n, MOST);
		const m = Math.min(n, this.#max, o.room), b = this.#read(va, m, true)!;
		o.c.cut += n - b.length; o.room -= b.length;
		if (last) seen.got?.(va, b.length);
		list.push(b);
		if (b.length < m && !last) o.late.push({ list, i: list.length - 1, at: va, n: m });
	}
	#iov(o: Open, p: number, n: number): [number, number][] {
		if (n > 1024) return []; // the kernel refuses it
		const b = this.#read(p, 16 * n);
		if (!b) { o.c.cut++; return []; }
		const d = new DataView(b.buffer);
		return Array.from({ length: b.length / 16 }, (_, i) => [Number(d.getBigUint64(16 * i, true)), Number(d.getBigUint64(16 * i + 8, true))]);
	}
	#msg(o: Open, list: Uint8Array[], p: number, left: number): void {
		const h = this.#read(p, 56);
		if (!h) { o.c.cut++; return; }
		const d = new DataView(h.buffer), u = (i: number): number => Number(d.getBigUint64(i, true));
		if ((u(0) && d.getUint32(8, true)) || (u(32) && u(40)) || (left !== Infinity && d.getUint32(48, true) & ~0x40000000)) o.c.noData = true; // an address, control data, MSG_TRUNC and its like
		for (const [a, n] of this.#iov(o, u(16), u(24))) { if (left <= 0) break; this.#take(o, list, a, Math.min(n, left), left !== Infinity); left -= n; }
	}
}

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
	/** The kernel never saw it: this rule of the gate's answered. */
	rule?: string;
}
/** A call that a program is about to make, for a Gate. `files` and `addresses` read its memory, and may break off: nothing may be counted before both were asked. */
export interface Attempt {
	nr: number; tgid: number; args: bigint[];
	/** As Call.files, of all its paths and descriptors. */ files(): (string | undefined)[];
	/** IPv4 addresses that it names, "10.0.0.1:80". Undefined: one of another kind. */ addresses(): (string | undefined)[];
}
/** What becomes of it, if it isn't let through. `end`: the program ends with this exit code. `data` goes into the buffer that the call has for its answer (room()), and `ret` is then the length unless it is given. */
export type Verdict = { rule: string; end: number } | { rule: string; ret?: bigint; data?: Uint8Array };
/**
 * Is asked about every call before the kernel sees it, except those that end a program or come back from a signal. `passed`: what it answered with when the kernel first had this call, if a signal has
 * interrupted it and the kernel has it made again. Its answer must follow from the calls alone, or a run can't be made again.
 */
export type Gate = (a: Attempt, passed: number[] | undefined) => { verdict?: Verdict | undefined; passed?: number[] };
export interface CallStats {
	calls: number; /** Calls with something missing. */ cut: number; cutBytes: number;
	/** Calls that aren't in T: arguments and result only. */ unknown: number;
	/** Calls with `noData`. */ noData: number;
	/** Shared writable mappings made: data that goes through these is not seen. */ sharedMaps: number;
	/** Still waiting when their thread was killed or the run ended. */ open: number;
	/** Calls that a gate stopped and whose thread was then somewhere else: they say ENOSYS. */ moved?: number;
}

// What each call's pointers mean. p: a path (its directory is the argument before, if that is a descriptor: P). i<n>:<arg> data in,
// length in arg. o<n>: data out, length is the result, or that of the buffer if that is less: the next argument, or o<n>:<arg>. O<n>*<k>: the result times k. s<n>:<bytes> a structure out, on success. S<n>:<bytes> one in.
// b<n>:<arg> a buffer both ways of arg*8 bytes (poll). The kernel takes such counts as 32 bits. v<n> / V<n>: iovec in / out, count in the next argument. m<n> / M<n>: msghdr in / out. l<n>: address out, its length at the next argument.
// a<n>: argv-like list of strings. n<n>*<k> / N<n>*<k>: a list in / out of k bytes each, as many as argument 0 / the result says. e<n>: a set of descriptors, as many bits as argument 0 says, both ways. f: the first argument is a descriptor. g<n>: so is that one.
// x: data goes somewhere that isn't followed, or a structure isn't recorded (noData). x<n>: only if argument n isn't 0. c<n>: by request (BY): argument n, and the next one is a value or a pointer.
// w<n>:<arg> and z<n>:<arg> data in of arg*4 and arg*64 bytes. B<n>:<arg> a buffer out on success, all of its arg bytes. T<n> a string out on success. U: _umtx_op. (These are for FreeBSD: freebsd.ts.)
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
/** A table like T, taken apart. */
export const specs = (t: Record<number, string>): Map<number, Spec> => new Map<number, Spec>(Object.entries(t).map(([nr, s]) => {
	const [name, ...r] = s.split(" ");
	return [Number(nr), { name: name!, fd: r.includes("f"), ops: r.filter((x) => x !== "f").map((x) => { const m = /^(\w)(\d?)(?:[:*](\d+))?$/.exec(x)!; return { k: m[1]!, n: m[2] ? +m[2] : -1, x: +(m[3] ?? (m[1] === "o" ? +m[2]! + 1 : 0)) }; }) }];
}));
export const SPEC = specs(T);
/** The other calls of arm64 Linux 7.3 (scripts/syscall.tbl), whose data isn't followed: names and files, for a Gate. Events call them call_123. */
const MORE = new Map<number, Spec>(`0 io_setup;1 io_destroy;2 io_submit;3 io_cancel;4 io_getevents;18 lookup_dcookie;28 inotify_rm_watch f;30 ioprio_set;31 ioprio_get;41 pivot_root p0 p1;42 nfsservctl;58 vhangup;60 quotactl;89 acct p0;104 kexec_load;105 init_module;106 delete_module;109 timer_getoverrun;125 sched_get_priority_max;126 sched_get_priority_min;127 sched_rr_get_interval;128 restart_syscall;151 setfsuid;152 setfsgid;170 settimeofday;171 adjtimex;180 mq_open;181 mq_unlink;182 mq_timedsend;183 mq_timedreceive;184 mq_notify;185 mq_getsetattr;186 msgget;187 msgctl;188 msgrcv;189 msgsnd;190 semget;191 semctl;192 semtimedop;193 semop;194 shmget;195 shmctl;196 shmat;197 shmdt;217 add_key;218 request_key;219 keyctl;224 swapon p0;225 swapoff p0;231 munlockall;234 remap_file_pages;235 mbind;236 get_mempolicy;237 set_mempolicy;238 migrate_pages;239 move_pages;240 rt_tgsigqueueinfo;241 perf_event_open;243 recvmmsg;262 fanotify_init;263 fanotify_mark P4;264 name_to_handle_at P1;265 open_by_handle_at;266 clock_adjtime;268 setns;269 sendmmsg f;270 process_vm_readv;271 process_vm_writev;272 kcmp;273 finit_module;274 sched_setattr;275 sched_getattr;280 bpf;282 userfaultfd;288 pkey_mprotect;289 pkey_alloc;290 pkey_free;292 io_pgetevents;294 kexec_file_load;425 io_uring_setup;426 io_uring_enter;427 io_uring_register;428 open_tree P1;429 move_mount P1 P3;430 fsopen;431 fsconfig;432 fsmount;433 fspick P1;438 pidfd_getfd;440 process_madvise;442 mount_setattr P1 i3:4;443 quotactl_fd f;444 landlock_create_ruleset;445 landlock_add_rule;446 landlock_restrict_self;447 memfd_secret;448 process_mrelease;449 futex_waitv;450 set_mempolicy_home_node;451 cachestat;453 map_shadow_stack;454 futex_wake;455 futex_wait;456 futex_requeue;457 statmount;458 listmount;459 lsm_get_self_attr;460 lsm_set_self_attr;461 lsm_list_modules;462 mseal;463 setxattrat P1 t3 i4:5;464 getxattrat P1 t3 i4:5;465 listxattrat P1;466 removexattrat P1 t3;467 open_tree_attr P1 i3:4;468 file_getattr P1;469 file_setattr P1 i2:3;470 listns;471 rseq_slice_yield;472 fchroot f`.split(";").map((s) => { const [nr, name, ...r] = s.split(" "); return [Number(nr), { name: name!, fd: r.includes("f"), ops: r.filter((x) => x !== "f").map((x) => ({ k: x[0]!, n: +x[1]!, x: +(x[3] ?? 0) })) }]; }));
const NUMBER = new Map([...SPEC, ...MORE].map(([nr, s]) => [s.name, nr]));
/** The number of a call, by its name or as call_123. */
export const callNumber = (name: string): number | undefined => NUMBER.get(name) ?? (/^call_\d{1,4}$/.test(name) ? Number(name.slice(5)) : undefined);
/** Where a call puts the data of its answer: at which argument, and for how many bytes there is room. A structure has a fixed size, and the result doesn't count its bytes. */
const room = (nr: number): { at: number; len?: number; size?: number } | undefined => { const o = SPEC.get(nr)?.ops.find((o) => o.k === "o" || o.k === "s"); return o && (o.k === "o" ? { at: o.n, len: o.x } : { at: o.n, size: o.x }); };
export const givesData = (nr: number): boolean => !!room(nr);
/** Whether it has a file or a descriptor among its arguments, or an address. */
export const namesFile = (nr: number): boolean => { const s = SPEC.get(nr) ?? MORE.get(nr); return nr !== 279 && (nr === 222 || (!!s && (s.fd || s.ops.some((o) => "pPg".includes(o.k))))); };
export const namesAddress = (nr: number): boolean => [200, 203, 206, 211, 269].includes(nr);
export const callName = (nr: number): string => SPEC.get(nr)?.name ?? `call_${nr}`;
/** The folder of a program that goes on in the root `to`. Names are as the program sees them, and FreeBSD's chroot(8) stands in the new root already when it asks for it. */
export const rooted = (cwd: string | undefined, to: string | undefined): string | undefined => (cwd && to && to !== "/" && (cwd === to || cwd.startsWith(`${to}/`)) ? cwd.slice(to.length) || "/" : cwd);

/** What ioctl, fcntl and prctl move, by request: in, out. A request that isn't here is noData, unless its argument can't be an address. */
const BY: Record<number, Record<number, [number, number]>> = { 29: { 0x5401: [0, 36], 0x5402: [36, 0], 0x5403: [36, 0], 0x5404: [36, 0], 0x540f: [0, 4], 0x5410: [4, 0], 0x5413: [0, 8], 0x5414: [8, 0], 0x541b: [0, 4], 0x5421: [4, 0], 0x5429: [0, 4], 0x5450: [0, 0], 0x5451: [0, 0], 0x8913: [40, 40], 0x8914: [40, 0], 0x8915: [40, 40], 0x8916: [40, 0], 0x891b: [40, 40], 0x891c: [40, 0], 0x8927: [40, 40], 0x8933: [40, 40] },
	// record locks, who gets the signals, how long data lives
	25: { 5: [32, 32], 6: [32, 0], 7: [32, 0], 15: [8, 0], 16: [0, 8], 36: [32, 32], 37: [32, 0], 38: [32, 0], 1035: [0, 8], 1036: [8, 0], 1037: [0, 8], 1038: [8, 0] },
	167: { 2: [0, 4], 16: [0, 16], 37: [0, 4], 40: [0, 8] } };
// These take a number or nothing, and a program may leave anything in the register.
for (const [nr, l] of [[25, [0, 1, 2, 3, 4, 8, 9, 10, 11, 1024, 1025, 1026, 1030, 1031, 1032, 1033, 1034]], [167, [1, 3, 4, 7, 8, 13, 14, 21, 23, 24, 27, 28, 29, 30, 33, 34, 36, 38, 39, 41, 42, 47, 52, 53, 55, 56]]] as [number, number[]][]) for (const k of l) BY[nr]![k] = [0, 0];
const EINTR = 4;
/** What is different from one kernel to another in how a program calls it and is answered. */
export interface System {
	/** By number. */ spec: Map<number, Spec>; by: typeof BY;
	/** What a request moves that isn't in `by`, if it says so itself. */ request?(nr: number, request: number): [number, number] | undefined;
	/** The Linux call for arm64 that has the same special cases, or -1. */ as(nr: number): number;
	/** Registers that arguments come in. */ args: number;
	/** The call itself, of one that says in its first argument which it is. */ direct?(nr: number, x0: bigint): boolean;
	/** The result as Linux has it: an error is a small negative number. */ ret?(nr: number, x0: bigint, flags: number): bigint;
	/** MSG_TRUNC. */ trunc: number; /** struct msghdr: its size, where its flags are, and whether its counts have 32 bits. */ msg: { size: number; flags: number; short: boolean };
	/** Who takes part in which file, instead of #track. */ track?(c: Call, r: number, ok: boolean, f: Files, all: Iterable<Files>, read: (va: number, n: number) => Uint8Array | undefined): void;
	/** What a child of fork() doesn't get. */ fork?(f: Files): void;
	/** Where a new program finds its arguments: the register. */ start: number; /** The entry of the list after them that has random bytes for it. */ random: number;
}
export const LINUX: System = { spec: SPEC, by: BY, as: (nr) => nr, args: 6, trunc: 0x20, msg: { size: 56, flags: 48, short: false }, start: 31, random: 25 };
/** No read or write moves more (MAX_RW_COUNT), whatever length it is given. */
const MOST = 0x7ffff000;
/** For test/written.ts: is told from where each piece of `got` is. */
export const seen: { got?: ((va: number, n: number) => void) | undefined } = {};
const AT_FDCWD = -100, PAGE = 4096, /** Of x0 in struct rt_sigframe. */ FRAME = 312, /** A name may begin with U+FEFF, which a decoder drops unless it is told not to. */ text = new TextDecoder("utf-8", { ignoreBOM: true });
const i32 = (v: bigint): number => Number(BigInt.asIntN(32, v));
/** An address of a program without the tag in its top byte, which the processor leaves out. As a number a tag would take the last bits away. */
const at48 = (v: bigint): number => Number(v >> 55n & 1n ? v : v & 0xff_ffff_ffff_ffffn);
type Entry = { name: string | undefined; cloexec: boolean };
/** A process's descriptors and current directory. Threads share one, a child has a copy. Processes can share either alone. */
export class Files {
	/** With CLONE_FILES, */ fd = new Map<number, Entry>(); /** and with CLONE_FS. */ fs: { cwd: string | undefined } = { cwd: "/" };
	get cwd(): string | undefined { return this.fs.cwd; }
	set cwd(v: string | undefined) { this.fs.cwd = v; }
	/** Shares its descriptors no longer, */ ownFd(): void { this.fd = new Map([...this.fd].map(([k, v]) => [k, { ...v }])); }
	/** nor its folder. */ ownFs(): void { this.fs = { cwd: this.cwd }; }
}
export const resolve = (dir: string | undefined, p: string): string | undefined => {
	if (!p.startsWith("/")) { if (dir === undefined || !dir.startsWith("/")) return undefined; p = `${dir}/${p}`; }
	const out: string[] = [];
	for (const c of p.split("/")) if (c === "..") out.pop(); else if (c && c !== ".") out.push(c);
	return `/${out.join("/")}`;
};
/** openat2() with RESOLVE_IN_ROOT: the folder of the descriptor is "/" for this name, and ".." doesn't lead out of it. */
const inside = (dir: string | undefined, p: string): string | undefined => (dir === undefined || !dir.startsWith("/") ? undefined : `${dir === "/" ? "" : dir}${resolve("/", p)}`.replace(/(.)\/$/, "$1"));
interface Open { c: Call; spec: Spec | undefined; pc: number; sp: number; want: boolean; late: { list: Uint8Array[]; i: number; at: number; n: number }[]; names: { i: number; p: number; at: number; dir: string | undefined }[]; /** The same as addresses. */ va: number[]; ns: number[]; /** Bytes it may still take: a program can name the same page any number of times. */ room: number; /** What an address had room for, -1 if that couldn't be read. */ len: number; /** A buffer that may stay as it was. */ before?: Uint8Array | undefined; again?: boolean; /** What the gate said of it. */ passed?: number[] | undefined; /** Of clone3. */ flags?: number;
	/** The kernel has run it, with this result. */ did?: number | undefined; /** Or nobody can say. */ lost?: boolean; /** What it did to the files is in the tables. */ tracked?: boolean; /** What close() and dup3() took out of them at once. */ was?: [number, Entry][] }
/**
 * A call that the kernel is kept busy in place of: what it is told to do instead is harmless, and before the program goes on, its registers are put right. `regs`: number and value. `back`: the call is
 * then made again. `x0`: what the harmless one must answer with, or its error is the answer. `data` goes to `to` in the program's memory.
 */
interface Held { tid: number; pc: number; sp: number; regs: [number, bigint][]; back?: boolean; x0?: bigint; to?: number; data?: Uint8Array; /** A structure: all of it, or an error. */ whole?: boolean; tries?: number }
/** A page that a Gate has to look at and that isn't there yet. */
class Absent { readonly va: number; constructor(va: number) { this.va = va; } }
export interface UnderWay { tid: number; calls: Omit<Open, "spec" | "va">[] }

export class Calls {
	readonly stats: CallStats = { calls: 0, cut: 0, cutBytes: 0, unknown: 0, noData: 0, sharedMaps: 0, open: 0 };
	#u8: Uint8Array; #dv: DataView; #max: number;
	#x = 0; #cpu = 0; #tid = 0; #tgid = 0; #want = false; #n = 0;
	#open = new Map<number, Open[]>(); #files = new Map<number, Files>(); #fresh = new Set<number>();
	#emit: (c: Call) => void; #now: () => number;

	/** Nobody looked at calls before: which files are open, and where the processes stand, isn't known. */
	#late = false;

	#gate: Gate | undefined; #held = new Map<number, Held>();

	#sys: System; #where: ((va: number) => number) | undefined;
	/** `gate`: only on rekernel's own kernel, which looks at the registers again. `where`: finds the page of an address, for a machine that has other page tables than the emulator's. */
	constructor(memory: any, maxData: number, emit: (c: Call) => void, now: () => number = () => 0, gate?: Gate, sys: System = LINUX, where?: (va: number) => number) { this.#sys = sys; this.#where = where; this.#gate = gate; this.#now = now; this.#u8 = new Uint8Array(memory.buffer); this.#dv = new DataView(memory.buffer); this.#max = maxData; this.#emit = emit; }

	// ---- from the observer ---------------------------------------------------------------------------------------------------
	/** The memory of the program that runs, if it is one compiled ahead of time: its addresses are in that, and not in the machine's. */
	own: (() => Uint8Array) | undefined;
	/** Write into that. */
	put: ((at: number, b: Uint8Array) => void) | undefined;
	/** The machine's memory is another object after it has grown, and its registers stand somewhere else. */
	look(memory: any, x: number): void { if (this.#u8.buffer !== memory.buffer) { this.#u8 = new Uint8Array(memory.buffer); this.#dv = new DataView(memory.buffer); } this.#x = x; }
	/** Does a return to a program of this process, or by this thread, tell anything? */
	awaits(tid: number, tgid: number): boolean { return this.#fresh.has(tgid) || !!this.#open.get(tid)?.length; }
	task(tid: number, tgid: number, want: boolean): void { this.#tid = tid; this.#tgid = tgid; this.#want = want; }
	/** exec: the next entry of this process is at its first instruction, with its arguments on the stack. */
	exec(tgid: number): void {
		this.#fresh.add(tgid);
		const f = this.#of(tgid);
		f.ownFd();
		for (const [k, v] of f.fd) if (v.cloexec) f.fd.delete(k);
	}
	/** A child process. */
	/** A thread has ended. A call that it was in never returns. */
	ended(tid: number): void { for (const o of this.#open.get(tid) ?? []) this.#never(o); this.#open.delete(tid); this.#held.delete(tid); }
	#never(o: Open): void { this.#undo(o); o.c.killed = true; if (o.want) this.stats.open++; this.#finish(o); }
	child(parent: number, tgid: number, shared: boolean, sameFolder = false): void { const f = this.#of(parent), g = new Files(); g.fd = f.fd; g.fs = f.fs; if (!shared) g.ownFd(); if (!shared) this.#sys.fork?.(g); if (!sameFolder) g.ownFs(); this.#files.set(tgid, g); }
	/** From the kernel's telemetry: it has run this call. One that a seccomp filter of the program answers isn't there, and has done nothing. It comes before anybody can use what the call changed, and the return can come after. */
	ran(tid: number, nr: number, ret: number): void {
		const o = this.#open.get(tid)?.at(-1);
		if (!o || o.c.nr !== nr || o.c.ret !== undefined || o.c.rule !== undefined || o.did !== undefined) return;
		o.did = ret;
		if (o.names.length || nr === 59 || nr === 199) return; // that is read from the memory of the program, which needn't be the one that runs now
		o.tracked = true; this.#track(o, ret);
	}
	/** Something of that telemetry is missing, or there is none: what the program is told has to do. */
	unsure(): void { for (const l of this.#open.values()) for (const o of l) if (o.did === undefined) o.lost = true; }
	/** close() and dup3() change the numbers at once, and can return much later, when the old file was a socket that lingers. By then the number can be another file's. */
	#begin(o: Open): void {
		const { nr } = o.c, a = o.c.args.map(i32), { fd } = this.#of(o.c.tgid), out = (n: number): boolean => { const e = fd.get(n); if (e) o.was!.push([n, e]); return fd.delete(n); };
		o.did = undefined; o.tracked = false; o.was = [];
		if (this.#sys.track) return; // another system: other numbers, and it says itself what a call does
		if (this.#where) o.lost = true; // a kernel that nobody has changed has no telemetry
		if (nr === 57) out(a[0]!);
		else if (nr === 436 && !a[2]) { for (const n of [...fd.keys()]) if (n >= a[0]! >>> 0 && n <= a[1]! >>> 0) out(n); }
		else if (nr === 24 && a[0] !== a[1] && out(a[1]!)) fd.set(a[1]!, { name: o.c.files[0], cloexec: !!(a[2]! & 0o2000000) });
	}
	/** It didn't: it failed, or the kernel never had it. */
	#undo(o: Open): void {
		if (this.#sys.track) return;
		if (o.did !== undefined ? o.did >= 0 || o.c.nr !== 24 : o.lost) return;
		const { fd } = this.#of(o.c.tgid);
		for (const [n, e] of o.was ?? []) if (o.c.nr === 24 ? fd.get(n)?.name === o.c.files[0] : !fd.has(n)) fd.set(n, e);
		o.was = [];
	}
	/** Processes that are making others now, with the flags. A child of vfork() runs before the kernel has said whose it is, and its parent needn't be the one that made it (CLONE_PARENT). */
	makers(): { tgid: number; at: number; flags: number }[] {
		return [...this.#open.values()].flatMap((l) => { const o = l.at(-1), three = o?.c.nr === 435; if (!o || o.c.ret !== undefined || o.c.rule !== undefined || (!three && o.c.nr !== 220)) return []; return [{ tgid: o.c.tgid, at: o.c.at, flags: three ? o.flags ?? 0 : o.ns[0]! % 2 ** 32 }]; });
	}
	/** The descriptors of the processes in `of`, as plain data; know() takes it. */
	known(of: Set<number>): { tgid: number; cwd: string | undefined; fd: [number, string | undefined, boolean][]; /** It has started a program that hasn't run yet. */ fresh?: boolean; /** It shares them with this process (CLONE_FILES). */ like?: number; /** And the current folder with this one (CLONE_FS), itself if with none. */ in?: number }[] {
		const tables = new Map<object, number>(), folders = new Map<object, number>(), first = (m: Map<object, number>, x: object, tgid: number): number | undefined => { const k = m.get(x); if (k === undefined) m.set(x, tgid); return k; };
		return [...this.#files].filter(([tgid]) => of.has(tgid)).map(([tgid, f]) => {
			const like = first(tables, f.fd, tgid), same = first(folders, f.fs, tgid);
			return { tgid, cwd: f.cwd, fresh: this.#fresh.has(tgid), fd: like === undefined ? [...f.fd].map(([n, v]) => [n, v.name, v.cloexec]) : [], ...(like === undefined ? {} : { like, in: tgid }), ...(same === undefined ? {} : { in: same }) };
		});
	}
	/** The calls under way, as plain data, for a machine restored from a snapshot taken now. */
	underWay(): UnderWay[] { return [...this.#open].filter(([, l]) => l.length).map(([tid, l]) => ({ tid, calls: structuredClone(l.map(({ spec: _, va: __, ...o }) => o)) })); }
	goOn(k: UnderWay[]): void { for (const { tid, calls } of k) this.#open.set(tid, structuredClone(calls).map((o) => ({ ...o, va: o.c.args.map(at48), spec: this.#sys.spec.get(o.c.nr) }))); }
	/** Calls that the gate has answered and whose thread hasn't heard yet. The same, for a restored machine. */
	held(): Held[] { return structuredClone([...this.#held.values()]); }
	hold(h: Held[]): void { for (const x of structuredClone(h)) this.#held.set(x.tid, x); }
	know(k: ReturnType<Calls["known"]> | undefined): void { if (!k) { this.#late = true; return; } for (const p of k) { if (p.fresh) this.#fresh.add(p.tgid); const f = new Files(), folder = p.in ?? p.like; /* alone, as up to 0.1.0, `like` is about both */ if (folder === undefined || folder === p.tgid) f.cwd = p.cwd; else f.fs = this.#of(folder).fs; if (p.like !== undefined) f.fd = this.#of(p.like).fd; for (const [n, name, cloexec] of p.fd) f.fd.set(n, { name, cloexec }); this.#files.set(p.tgid, f); } }
	#of(tgid: number): Files { let f = this.#files.get(tgid); if (!f) { this.#files.set(tgid, (f = new Files())); if (this.#late) f.cwd = undefined; } return f; }
	#reg(i: number): bigint { return this.#dv.getBigUint64(this.#x + 8 * i, true); }
	#num(i: number): number { return this.#dv.getUint32(this.#x + 8 * i, true) + this.#dv.getUint32(this.#x + 8 * i + 4, true) * 4294967296; }

	enter(x: number, cpu: number, icount: number): void {
		this.#x = x; this.#cpu = cpu; this.#n = icount;
		const held = this.#held.get(this.#tid);
		if (held) { this.#held.delete(this.#tid); if (this.#settle(held)) return; }
		// The kernel starts a program with every register 0 but SP and PC. Without that check, an exec that a restored machine still
		// has in its telemetry would be taken for one that comes now, and whatever is on the stack for a list of arguments.
		if (this.#fresh.size && this.#fresh.delete(this.#tgid) && (this.#where || this.#blank())) {
			// exec doesn't return. Text of its arguments that wasn't in memory at the call is in "start", which comes next. The path that it was given isn't.
			// A thread that isn't the first gets the number of the first by it, which is gone.
			for (const l of this.#open.values()) if (l[0]?.c.tgid === this.#tgid) for (const o of l.splice(0)) { if ([221, 281].includes(this.#sys.as(o.c.nr))) o.c.cut = o.names.length; this.#finish(o); }
			this.#start();
			return;
		}
		const list = this.#open.get(this.#tid);
		if (!list?.length) return;
		const o = list[list.length - 1]!, pc = this.#num(32);
		this.#undo(o); // the program goes on, and so may the handler of a signal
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
		if (ev !== 1 || this.#held.has(this.#tid)) return;
		const pc = this.#num(32) - 4, sp = this.#num(31), list = this.#open.get(this.#tid) ?? [];
		this.#open.set(this.#tid, list);
		const sys = this.#sys, x8 = i32(this.#reg(8)), by = +!!sys.direct?.(x8, this.#reg(0)), nr = by ? i32(this.#reg(0)) : x8, as = sys.as(nr), spec = sys.spec.get(nr), args = Array.from({ length: sys.args - by }, (_, i) => this.#reg(i + by));
		// A handler runs below what it interrupted, or on a stack of its own. So whoever calls from the same place on the stack is back in the program itself.
		let top: Open | undefined, again = false;
		while ((top = list[list.length - 1]) && top.sp === sp) {
			again = !!top.again && top.pc === pc;
			if (again && ((nr === 128 && sys === LINUX) || (top.c.nr === nr && args.every((v, i) => v === top!.c.args[i])))) break;
			list.pop();
			// A handler has made another call of it: the first one never returned to the program, and says EINTR here. Or a handler jumped out of it, with siglongjmp().
			if (again) { top.c.ret = BigInt(-EINTR); this.#finish(top); again = false; } else this.#never(top);
		}
		// Before anything is made of the call: if a page is missing, it comes again.
		const said = this.#gate && this.#ask(pc, sp, again ? top!.passed : undefined);
		if (said === "wait") return;
		if (again) { // the kernel runs it again: one call
			top!.again = false; top!.passed = said?.passed;
			// The registers are the same, and a handler can have changed the names that they lead to.
			const c = top!.c;
			if (said?.files && c.nr === nr) c.files = c.files.map((x, i) => (i < said.files!.length ? said.files![i] : x));
			if (said?.verdict) { if (this.#answer(top!, said.verdict)) { list.pop(); this.#finish(top!); } } else this.#begin(top!);
			return;
		}
		const c: Call = { name: spec?.name ?? `call_${nr}`, nr, at: icount - 1, end: icount, t: this.#now(), done: -1, tid: this.#tid, tgid: this.#tgid, args, paths: [], files: [], given: [], got: [], cut: 0, noData: !spec, restarted: 0 };
		const o: Open = { c, spec, pc, sp, want: this.#want, late: [], names: [], ns: args.map(Number), va: args.map(at48), room: this.#u8.length, len: 0, passed: said?.passed };
		if (as === 139) { this.#finish(o); return; } // rt_sigreturn goes back to where the signal came
		const f = this.#of(this.#tgid), dir = (i: number): string | undefined => (i32(args[i]!) === AT_FDCWD ? f.cwd : f.fd.get(i32(args[i]!))?.name);
		if (spec?.fd) c.files.push(f.fd.get(i32(args[0]!))?.name);
		for (const op of spec?.ops ?? []) {
			const p = o.va[op.n]!;
			if (op.k === "g") { c.files.push(f.fd.get(i32(args[op.n]!))?.name); continue; }
			if (op.k === "p" || op.k === "P") {
				const s = p && !(p === 1 && sys.track) ? this.#str(p) : "", at = op.k === "P" ? dir(op.n - 1) : f.cwd;
				if (s === undefined) { c.cut++; o.names.push({ i: c.files.length, p: c.paths.length, at: p, dir: at }); }
				c.paths.push(s ?? "");
				c.files.push(s === undefined ? undefined : this.#rooted(nr, args) ? inside(at, s) : s || op.k === "p" ? resolve(at, s) : at);
			}
			if (op.k === "x" && (op.n < 0 || p)) c.noData = true;
			if (op.k === "c") {
				const how = this.#how(o, op), at = o.va[op.n + 1]!;
				if (as === 167 && o.ns[0] === 15) { if (o.want) this.#text(o, at); } // PR_SET_NAME
				else if (as === 167 && o.ns[0] === 0x53564d41) { if (o.want) this.#text(o, o.va[4]!); } // PR_SET_VMA: a name for memory
				else if (!how) c.noData ||= at >= PAGE || (as === 167 && o.ns.slice(2, 5).some((v) => v >= PAGE));
				else if (o.want && how[0]) this.#take(o, c.given, at, how[0]);
				if (how && !sys.by[nr]![o.ns[op.n]!] && how[0] + how[1]) c.noData = true; // a structure may point to more
				continue;
			}
			if (op.k === "u") { // WAIT, LOCK_PI, WAIT_BITSET, WAIT_REQUEUE_PI, LOCK_PI2: only these have a timeout there
				if (o.want && [0, 6, 9, 11, 13].includes(Number(args[1]! & 127n)) && o.ns[3]) this.#take(o, c.given, o.va[3]!, 16);
				continue;
			}
			if (op.k === "U") { // the time to wait, of the operations that have one
				const n = o.ns[1]! % 256;
				if (o.want && [2, 5, 8, 11, 12, 13, 15, 17, 19, 23].includes(n) && o.ns[4]) this.#take(o, c.given, o.va[4]!, n === 8 ? 16 : Math.max(16, Math.min(40, o.ns[3]!)));
				continue;
			}
			if (!o.want || !p) continue;
			if (op.k === "w" || op.k === "z") this.#take(o, c.given, p, (o.ns[op.x]! % 2 ** 32) * (op.k === "w" ? 4 : 64));
			else if (op.k === "l") { const n = this.#read(o.va[op.n + 1]!, 4); o.len = n ? new DataView(n.buffer).getUint32(0, true) : -1; }
			else if (op.k === "t") this.#text(o, p);
			else if (op.k === "k") { const b = this.#read(p, 16), at = b ? at48(new DataView(b.buffer).getBigUint64(0, true)) : 0; if (!b) c.cut++; if (at) this.#take(o, c.given, at, 8); }
			else if (op.k === "e") this.#take(o, c.given, p, Math.ceil(Math.max(0, i32(args[0]!)) / 64) * 8);
			else if (op.k === "n") this.#take(o, c.given, p, o.ns[0]! * op.x);
			else if (op.k === "i") this.#take(o, c.given, p, o.ns[op.x]!);
			else if (op.k === "S") this.#take(o, c.given, p, op.x);
			else if (op.k === "b") this.#take(o, c.given, p, (o.ns[op.x]! % 2 ** 32) * 8);
			else if (op.k === "v") for (const [a, n] of this.#iov(o, p, o.ns[op.n + 1]! % 2 ** 32)) this.#take(o, c.given, a, n);
			else if (op.k === "m") this.#msg(o, c.given, p, Infinity);
			else if (op.k === "a") for (let i = 0; i < 4096; i++) {
				const q = this.#read(p + 8 * i, 8), a = q ? at48(new DataView(q.buffer).getBigUint64(0, true)) : 0;
				if (!q) c.cut++;
				if (!a) break;
				const s = this.#str(a);
				if (s === undefined || i === 4095) c.cut++; else c.given.push(new TextEncoder().encode(s));
			}
		}
		if (o.want && as === 207 && Number(args[3]) & sys.trunc) o.before = this.#read(o.va[1]!, Math.min(o.ns[2]!, 65536), true);
		if (as === 435) { const b = this.#read(o.va[0]!, 8); if (b) o.flags = new DataView(b.buffer).getUint32(0, true); }
		if (as === 93 || as === 94 || (said?.verdict && this.#answer(o, said.verdict))) { this.#finish(o); return; }
		if (!said?.verdict) this.#begin(o);
		list.push(o);
	}

	// ---- the gate ----------------------------------------------------------------------------------------------------------------
	// The kernel reads the number of the call from the registers after it has left the program (arch/wasm/kernel/traps.c, do_syscall). So what is written there now is what it does, and with the
	// number -1 it does nothing at all. What the program finds in its registers is put right before its next instruction, and in the frame of a signal that comes first.

	/** exit, exit_group, rt_sigreturn, and restart_syscall, which goes on with one that was let through. */
	static readonly #FREE = new Set([93, 94, 128, 139]);
	#ask(pc: number, sp: number, passed: number[] | undefined): (ReturnType<Gate> & { files?: (string | undefined)[] | undefined }) | "wait" | undefined {
		const nr = i32(this.#reg(8));
		if (Calls.#FREE.has(nr)) return undefined;
		const args = [0, 1, 2, 3, 4, 5].map((i) => this.#reg(i));
		let files: (string | undefined)[] | undefined, addresses: (string | undefined)[] | undefined;
		try {
			const said = this.#gate!({ nr, tgid: this.#tgid, args, files: () => (files ??= this.#filesOf(nr, args)), addresses: () => (addresses ??= this.#addressesOf(nr, args)) }, passed);
			return { ...said, files };
		} catch (e) {
			if (!(e instanceof Absent)) throw e;
			// The kernel fetches it (madvise, MADV_POPULATE_READ), and then the call is made again. If there is nothing at that address, the call ends as it does when the kernel finds out.
			this.#hold({ tid: this.#tid, pc, sp, regs: this.#save(0, 1, 2, 8), back: true, x0: 0n }, [[0, BigInt(e.va - (e.va % PAGE))], [1, BigInt(PAGE)], [2, 22n], [8, 233n]]);
			return "wait";
		}
	}
	#save(...r: number[]): [number, bigint][] { return r.map((i) => [i, this.#reg(i)]); }
	#set(i: number, v: bigint): void { this.#dv.setBigUint64(this.#x + 8 * i, BigInt.asUintN(64, v), true); }
	#hold(h: Held, regs: [number, bigint][]): void { this.#held.set(h.tid, h); for (const [i, v] of regs) this.#set(i, v); }
	/** Has the kernel do nothing, or nearly, in place of this call. True: the program ends. */
	#answer(o: Open, v: Verdict): boolean {
		o.c.rule = v.rule; o.late = []; o.names = [];
		if ("end" in v) { this.#set(0, BigInt(v.end)); this.#set(8, 94n); return true; }
		const h: Held = { tid: this.#tid, pc: o.pc, sp: o.sp, regs: [[0, v.ret ?? 0n], [8, this.#reg(8)]] }, to = v.data && room(o.c.nr);
		if (!to) { this.#hold(h, [[8, -1n]]); return false; }
		if (to.size && !o.ns[to.at]) { this.#hold(h, [[8, -1n]]); return false; } // it didn't want to know
		let n = Math.min(v.data!.length, to.size ?? o.ns[to.len!]!);
		if (to.size) { n = to.size; o.c.got = [new Uint8Array(n)]; o.c.got[0]!.set(v.data!.subarray(0, n)); } else o.c.got = [v.data!.slice(0, n)];
		if (v.ret === undefined && !to.size) h.regs[0]![1] = BigInt(n);
		if (!n) { this.#hold(h, [[8, -1n]]); return false; }
		// Only the kernel can make the pages that the program may write to. getrandom() does it, and then the data goes over its bytes.
		h.regs.push(...this.#save(1, 2));
		this.#hold({ ...h, x0: BigInt(n), to: o.ns[to.at]!, data: o.c.got[0]!, whole: !!to.size }, [[0, BigInt(o.ns[to.at]!)], [1, BigInt(n)], [2, 4n], [8, 278n]]);
		return false;
	}
	/** The kernel is done, and the program is about to go on: at the call, or in the handler of a signal, whose frame then has the registers. True: the call is made again, and nothing has happened yet. */
	#settle(h: Held): boolean {
		const set = (i: number, v: bigint): void => this.#set(i, v);
		let put = set, x0 = this.#reg(0);
		if (this.#num(32) !== h.pc + 4 || this.#num(31) !== h.sp) {
			// struct rt_sigframe: siginfo, ucontext, and in that x0 to x30, sp and pc at FRAME. Several signals leave one on top of another.
			let at = this.#num(31), f: DataView | undefined;
			for (let i = 0; i < 64; i++) {
				const b = this.#read(at + FRAME, 33 * 8);
				if (!b) break;
				const d = new DataView(b.buffer), sp = Number(d.getBigUint64(31 * 8, true));
				if (sp === h.sp && Number(d.getBigUint64(32 * 8, true)) === h.pc + 4) { f = d; break; }
				at = sp;
			}
			// A debugger in the guest has moved it. The call wasn't made, and it says ENOSYS.
			if (!f) { this.stats.moved = (this.stats.moved ?? 0) + 1; return false; }
			x0 = f.getBigUint64(0, true);
			put = (i, v) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt.asUintN(64, v), true); this.#write(at + FRAME + 8 * i, b); };
		}
		let regs = h.regs, back = h.back;
		const instead = (v: bigint): void => { back = false; regs = [[0, v], ...h.regs.slice(1)]; };
		if (h.data ? BigInt.asIntN(64, x0) < 0n : h.x0 !== undefined && x0 !== h.x0) instead(h.data ? x0 : -14n); // EFAULT
		else if (h.data && h.whole && x0 !== h.x0) instead(-14n);
		else if (h.data && !this.#write(h.to!, x0 === h.x0 ? h.data : h.data.subarray(0, Number(x0)))) {
			// Somebody has taken the pages back, with a fork for example: once more. The registers still say what to do.
			if (put === set && (h.tries ?? 0) < 100) { this.#held.set(h.tid, { ...h, tries: (h.tries ?? 0) + 1 }); set(0, BigInt(h.to!)); set(32, BigInt(h.pc)); return true; }
			instead(-4n); // EINTR
		} else if (h.data && x0 !== h.x0 && h.regs[0]![1] === h.x0) instead(x0); // a signal came in between, so it got a part, as it can from the kernel
		for (const [i, v] of regs) put(i, v);
		if (back) put(32, BigInt(h.pc));
		return !!back;
	}
	/** Names, from the program's memory. Throws Absent. */
	#bytes(va: number, n: number): Uint8Array | undefined {
		const b = this.#read(va, n, true)!;
		if (b.length === n) return b;
		if (this.own || !(va >= 0 && va + n < 2 ** 48)) return undefined;
		throw new Absent(va + b.length);
	}
	/** All pages of it are, up to 64 KiB: the kernel takes nothing larger here. */
	#there(p: number, n: number): void { n = Math.min(n, 65536); if (p && n > 0) { for (let k = 0; k < n; k += PAGE) this.#bytes(p + k, 1); this.#bytes(p + n - 1, 1); } }
	#name(va: number): string | undefined {
		const out: number[] = [];
		while (out.length < PAGE) {
			const at = va + out.length, b = this.#read(at, Math.min(PAGE - (at % PAGE), PAGE - out.length), true)!, e = b.indexOf(0);
			if (!b.length) { this.#bytes(at, 1); return undefined; }
			out.push(...(e < 0 ? b : b.subarray(0, e)));
			if (e >= 0) return text.decode(Uint8Array.from(out));
		}
		return undefined; // longer than any that the kernel takes
	}
	/** openat2() with RESOLVE_IN_ROOT. */
	#rooted(nr: number, args: bigint[]): boolean { const b = this.#sys === LINUX && nr === 437 && Number(args[3]!) >= 24 ? this.#read(Number(args[2]!), 24) : undefined; return !!b && !!(b[16]! & 0x10); }
	#filesOf(nr: number, args: bigint[]): (string | undefined)[] {
		if (nr === 279) return []; // a label
		if (nr === 435) this.#bytes(Number(args[0]!), 8); // clone3: its flags say what the child shares
		const spec = SPEC.get(nr) ?? MORE.get(nr), f = this.#of(this.#tgid), name = (i: number): string | undefined => (i32(args[i]!) === AT_FDCWD ? f.cwd : f.fd.get(i32(args[i]!))?.name), out: (string | undefined)[] = [];
		if (!spec) return out;
		if (spec.fd) out.push(f.fd.get(i32(args[0]!))?.name);
		if (nr === 222 && !(Number(args[3]! & 0x20n))) out.push(f.fd.get(i32(args[4]!))?.name); // mmap of a file
		// What else it reads must be there too. Otherwise the kernel could sleep over it before it has copied the name, and another thread could change that.
		if (spec.ops.some((o) => o.k === "p" || o.k === "P")) for (const op of spec.ops) {
			const p = Number(args[op.n]!);
			if (p && op.k === "t") this.#name(p);
			if (p && op.k === "x") this.#bytes(p, 1);
			// The size of openat2()'s structure is an argument too, and it may be a later version's.
			if (op.k === "S" || op.k === "i") this.#there(p, nr === 437 ? Number(args[3]!) : op.k === "S" ? op.x : Number(args[op.x]!));
		}
		if (nr === 463) { const b = this.#bytes(Number(args[4]!), 12), d = b && new DataView(b.buffer, b.byteOffset); if (d) this.#there(Number(d.getBigUint64(0, true)), d.getUint32(8, true)); } // setxattrat: the value
		for (const op of spec.ops) {
			if (op.k === "g") out.push(f.fd.get(i32(args[op.n]!))?.name);
			if ((op.k !== "p" && op.k !== "P") || (nr === 40 && op.n === 2)) continue; // the third of mount() is a kind of file system
			const p = Number(args[op.n]!), at = op.k === "P" ? name(op.n - 1) : f.cwd, s = p ? this.#name(p) : "";
			out.push(s === undefined ? undefined : this.#rooted(nr, args) ? inside(at, s) : s || op.k === "p" ? resolve(at, s) : at);
		}
		for (const [p, len] of this.#sockets(nr, args)) { // one with a name in the file system
			const n = Math.min(len, 110), b = n > 2 ? this.#bytes(p, n) : undefined;
			if (b && b[0] === 1 && b[1] === 0 && b[2]) { const e = b.indexOf(0, 2); out.push(resolve(f.cwd, text.decode(b.slice(2, e < 0 ? n : e)))); }
		}
		return out;
	}
	/** Where the addresses are that a call names, and how long they are. */
	#sockets(nr: number, args: bigint[]): [number, number][] {
		const a = args.map(Number), msg = (p: number): [number, number] => { const b = this.#bytes(p, 16), d = b && new DataView(b.buffer, b.byteOffset); return d ? [Number(d.getBigUint64(0, true)), d.getInt32(8, true)] : [0, 0]; };
		const all: [number, number][] = nr === 200 || nr === 203 ? [[a[1]!, i32(args[2]!)]] : nr === 206 ? [[a[4]!, i32(args[5]!)]] : nr === 211 ? [msg(a[1]!)] : nr === 269 ? Array.from({ length: Math.min(1024, a[2]! % 2 ** 32) }, (_, i) => msg(a[1]! + 64 * i)) : [];
		return all.filter(([p, n]) => p && n);
	}
	#addressesOf(nr: number, args: bigint[]): (string | undefined)[] {
		return this.#sockets(nr, args).map(([p, n]) => {
			const b = n < 8 ? undefined : this.#bytes(p, 8);
			// Family 0 is IPv4 too, for sendto() and bind(). connect() takes a connection back with it.
			return b && (b[0] === 2 || (b[0] === 0 && nr !== 203)) && b[1] === 0 ? `${b.subarray(4, 8).join(".")}:${b[2]! * 256 + b[3]!}` : undefined;
		});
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
		const c = o.c, sys = this.#sys, as = sys.as(c.nr), ret = BigInt.asIntN(64, sys.ret ? sys.ret(c.nr, this.#reg(0), this.#num(33)) : this.#reg(0)), r = Number(ret), ok = r >= 0 || r < -4095, a = o.ns, va = o.va;
		c.ret = ret; c.end = this.#n; c.done = this.#now();
		for (const l of o.late) { const had = l.list[l.i]!.length, b = this.#read(l.at, Math.min(l.n, had + o.room), true)!; if (b.length > had) { l.list[l.i] = b; c.cut -= b.length - had; o.room -= b.length - had; } }
		for (const l of o.names) { const s = this.#str(l.at); if (s !== undefined) { c.paths[l.p] = s; c.files[l.i] = resolve(l.dir, s); c.cut--; } }
		if (c.rule !== undefined) { if (!ok) c.got = []; this.#finish(o); return; } // nothing was opened, closed or moved
		if (sys.track) sys.track(c, r, ok, this.#of(c.tgid), new Set(this.#files.values()), (va, n) => this.#read(va, n));
		else {
			if (o.lost) o.did ??= r;
			if (!o.tracked && o.did !== undefined) this.#track(o, o.did);
		}
		if (o.want && (ok || r === -EINTR)) for (const op of o.spec?.ops ?? []) {
			const p = va[op.n]!;
			if (op.k === "y" ? p : op.k === "j" && !ok && p && !(as === 115 && a[1]! & 1)) this.#take(o, c.got, p, op.x, true);
			if (!ok) continue;
			if (op.k === "c") { const n = this.#how(o, op)?.[1]; if (n) this.#take(o, c.got, va[op.n + 1]!, n, true); }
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
			else if (op.k === "s") { if (as !== 260 || r > 0) this.#take(o, c.got, p, op.x, true); }
			else if (op.k === "b") this.#take(o, c.got, p, (a[op.x]! % 2 ** 32) * 8, true);
			else if (op.k === "V") { let left = r; for (const [q, n] of this.#iov(o, p, a[op.n + 1]! % 2 ** 32)) { if (left <= 0) break; this.#take(o, c.got, q, Math.min(n, left), true); left -= n; } }
			else if (op.k === "M") this.#msg(o, c.got, p, r);
			else if (op.k === "B") this.#take(o, c.got, p, a[op.x]!, true);
			else if (op.k === "T") { const s = this.#str(p); if (s === undefined) c.cut++; else c.got.push(new TextEncoder().encode(s)); }
			else if (op.k === "l") { const n = this.#read(va[op.n + 1]!, 4); const has = n ? new DataView(n.buffer).getUint32(0, true) : 0; if (o.len < 0 || !n) c.cut++; else if (has > o.len) c.noData = true; else seen.got?.(va[op.n + 1]!, 4); if (n) this.#take(o, c.got, p, o.len < 0 ? has : Math.min(o.len, has), true); }
		}
		this.#finish(o);
	}
	/** What the request moves in and out. */
	#how(o: Open, op: Op): [number, number] | undefined { const { nr } = o.c, n = o.ns[op.n]!; return this.#sys.by[nr]![n] ?? this.#sys.request?.(nr, n % 2 ** 32); }
	/** clone and clone3 with CLONE_PIDFD or CLONE_PARENT_SETTID. */
	#born(o: Open): void {
		const three = o.c.nr === 435, s = three ? o.c.given[0] : undefined;
		if (three && !(s && s.length >= 40)) { o.c.cut++; return; }
		const d = three ? new DataView(s!.buffer, s!.byteOffset) : undefined, flags = three ? d!.getUint32(0, true) : o.ns[0]! % 2 ** 32;
		if (three && s!.length >= 80 && d!.getUint32(72, true)) o.c.noData = true; // the numbers it asked for
		if (flags & 0x1000) this.#take(o, o.c.got, three ? at48(d!.getBigUint64(8, true)) : o.va[2]!, 4, true);
		if (flags & 0x100000) this.#take(o, o.c.got, three ? at48(d!.getBigUint64(24, true)) : o.va[2]!, 4, true);
	}
	#text(o: Open, p: number): void { const s = p ? this.#str(p) : ""; if (s === undefined) o.c.cut++; else o.c.given.push(new TextEncoder().encode(s)); }
	#finish(o: Open): void {
		if (!o.want) return;
		const s = this.stats, c = o.c;
		s.calls++;
		if (!o.spec) s.unknown++;
		if (c.noData) s.noData++;
		if (c.cut > 0) { s.cut++; s.cutBytes += c.cut; }
		if (this.#sys.as(c.nr) === 222 && (Number(c.args[2]) & 2) && (Number(c.args[3]) & 1)) s.sharedMaps++;
		this.#emit(c);
	}
	#track(o: Open, r: number): void {
		if (r < 0 && r >= -4095) { this.#undo(o); return; }
		const c = o.c, f = this.#of(c.tgid), a = c.args.map((v) => i32(v)), put = (fd: number, name: string | undefined, cloexec: boolean): void => void f.fd.set(fd, { name, cloexec });
		const X = 0o2000000; // O_CLOEXEC, and the same bit for sockets, pipes, epoll
		switch (c.nr) {
			case 56: put(r, c.files[0], !!(a[2]! & X)); break;
			case 437: put(r, c.files[0], false); break;
			case 23: put(r, f.fd.get(a[0]!)?.name, false); c.files.push(f.fd.get(r)!.name); break;
			case 24: if (!o.was?.length) put(r, c.files[0], !!(a[2]! & X)); break;
			case 25: if (a[1] === 0 || a[1] === 1030) put(r, c.files[0], a[1] === 1030); else if (a[1] === 2) { const e = f.fd.get(a[0]!); if (e) e.cloexec = !!(a[2]! & 1); } break;
			case 29: { const e = f.fd.get(a[0]!); if (e && (a[1] === 0x5451 || a[1] === 0x5450)) e.cloexec = a[1] === 0x5451; break; } // FIOCLEX, FIONCLEX
			case 97: if (a[0]! & 0x400) f.ownFd(); if (a[0]! & 0x10120200) f.ownFs(); break; // unshare. New mounts or users take a folder of their own along
			case 268: if (a[1]! & 0x20000 || (!a[1] && !/\/(cgroup|ipc|net|(pid|time)(_for_children)?|user|uts)$/.test(f.fd.get(a[0]!)?.name ?? ""))) f.cwd = "/"; break; // setns: into other mounts, and there one stands at the top
			case 49: f.cwd = c.files[0]; break;
			case 50: f.cwd = c.files[0]; break;
			case 51: f.cwd = rooted(f.cwd, c.files[0]); break;
			case 20: put(r, "[epoll]", !!(a[0]! & X)); break;
			case 19: put(r, "[eventfd]", !!(a[1]! & X)); break;
			case 85: put(r, "[timerfd]", !!(a[1]! & X)); break;
			case 26: put(r, "[inotify]", !!(a[0]! & X)); break;
			case 279: put(r, `[memfd ${c.paths[0]}]`, !!(a[1]! & 1)); break;
			case 198: case 202: case 242: { const name = `[socket ${c.at}]`; put(r, name, c.nr !== 202 && !!(a[c.nr === 198 ? 1 : 3]! & X)); c.files.push(name); break; }
			case 38: case 276: { // a folder that was moved takes those who stand in it along
				const [from, to] = c.files, flags = c.nr === 276 ? a[4]! : 0, go = (d: string | undefined, x: string, y: string): string | undefined => (d === x || d?.startsWith(`${x}/`) ? y + d.slice(x.length) : undefined);
				if (from && to) for (const p of new Set([...this.#files.values()].map((f) => f.fs))) p.cwd = go(p.cwd, from, to) ?? (flags & 2 ? go(p.cwd, to, from) : undefined) ?? p.cwd;
				break;
			}
			case 59: case 199: {
				const b = this.#read(at48(c.args[c.nr === 59 ? 0 : 3]!), 8), what = c.nr === 59 ? "pipe" : "socket";
				if (b) { const d = new DataView(b.buffer), e = !!(a[1]! & X); put(d.getInt32(0, true), `[${what} ${c.at} a]`, e); put(d.getInt32(4, true), `[${what} ${c.at} b]`, e); }
				break;
			}
			case 436: if (!a[2]) break; if (a[2]! & 2) f.ownFd(); for (const k of [...f.fd.keys()]) if (k >= a[0]! >>> 0 && k <= a[1]! >>> 0) { if (a[2]! & 4) f.fd.get(k)!.cloexec = true; else f.fd.delete(k); } break;
		}
	}
	/** What a new program finds on its stack: arguments, environment, and 16 random bytes that seed its libc. */
	#start(): void {
		if (!this.#want) return;
		const c: Call = { name: "start", nr: -2, at: this.#n, end: this.#n, t: this.#now(), done: this.#now(), tid: this.#tid, tgid: this.#tgid, args: [], paths: [], files: [], given: [], got: [], cut: 0, noData: false, restarted: 0 };
		let p = this.#num(this.#sys.start);
		let end = false; // of what can be read: nothing after it means anything
		const word = (): number => { const b = end ? undefined : this.#read(p, 8); p += 8; if (!b) { if (!end) c.cut += 8; end = true; return 0; } return Number(new DataView(b.buffer).getBigUint64(0, true)); };
		const argc = word();
		for (let i = 0; i < argc && !end; i++) { const s = this.#str(word()); if (s === undefined) c.cut++; else c.paths.push(s); }
		word();
		for (let q; (q = word());) { const s = this.#str(q); if (s === undefined) c.cut++; else c.given.push(new TextEncoder().encode(s)); }
		for (let k; (k = word());) { const v = word(); if (k === this.#sys.random) { const b = this.#read(v, 16); if (b) c.got.push(b); else c.cut += 16; } }
		this.stats.calls++; if (c.cut) { this.stats.cut++; this.stats.cutBytes += c.cut; }
		this.#emit(c);
	}

	// ---- the program's memory, through its page table (kw_emu.h: Sv48) -----------------------------------------------------------
	/** Over bytes of the program, on pages that it may write to and has written to: the others may be shared, or nobody would know that they have changed. */
	#write(va: number, b: Uint8Array): boolean {
		if (this.own) { if (va + b.length > this.own().length) return false; this.put!(va, b); return true; }
		const at: [number, number, number][] = [];
		for (let k = 0; k < b.length;) { const m = Math.min(PAGE - ((va + k) % PAGE), b.length - k), h = va + k < 2 ** 48 ? this.#page(va + k, 0x84n) : -1; if (h < 0) return false; at.push([h + ((va + k) % PAGE), k, m]); k += m; }
		for (const [h, k, m] of at) this.#u8.set(b.subarray(k, k + m), h);
		return true;
	}
	#page(va: number, need = 0n): number {
		if (this.#where) return this.#where(va);
		const base = Number(this.#dv.getBigUint64(this.#cpu, true));
		let table = Number(this.#dv.getBigUint64(this.#cpu + 8, true));
		for (let level = 3; level >= 0; level--) {
			const i = Math.floor(va / 2 ** (12 + 9 * level)) % 512, e = this.#dv.getBigUint64(base + table + 8 * i, true);
			if (!(e & 1n)) return -1;
			const at = Number((e >> 10n) & 0xfffffffffffn) * PAGE;
			if (e & 14n) return level || (e & need) !== need ? -1 : base + at;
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
		return Array.from({ length: b.length / 16 }, (_, i) => [at48(d.getBigUint64(16 * i, true)), Number(d.getBigUint64(16 * i + 8, true))]);
	}
	#msg(o: Open, list: Uint8Array[], p: number, left: number): void {
		const { size, flags, short } = this.#sys.msg, h = this.#read(p, size);
		if (!h) { o.c.cut++; return; }
		const d = new DataView(h.buffer), u = (i: number): number => Number(d.getBigUint64(i, true)), count = (i: number): number => (short ? d.getUint32(i, true) : u(i));
		if ((u(0) && d.getUint32(8, true)) || (u(32) && count(40)) || (left !== Infinity && d.getUint32(flags, true) & ~(short ? 0x40000 : 0x40000000))) o.c.noData = true; // an address, control data, MSG_TRUNC and its like
		for (const [a, n] of this.#iov(o, at48(d.getBigUint64(16, true)), count(24))) { if (left <= 0) break; this.#take(o, list, a, Math.min(n, left), left !== Infinity); left -= n; }
	}
}

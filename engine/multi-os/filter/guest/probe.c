// SPDX-License-Identifier: MIT
// Looks at a filter from inside, on Linux and on FreeBSD. No C library: every system call here is one that this file writes out.
//   probe sweep deny|fake LAST    each call number from 0 to LAST, with a mark that tells the host to answer it
//   probe first | exec PATH       what the first call of a new program, of a child (fork, vfork) and of a thread's stand-in is told
//   probe restart | sigreturn     a call that signals interrupt, and one whose return from a signal handler is refused
//   probe exit | clock | open PATH | save PATH | loop N | odd | kernel | bad | ring PATH (Linux)
typedef unsigned long u64; typedef unsigned int u32;
#ifdef __FreeBSD__
#define GETPPID_ "39"
enum { EXIT = 1, FORK = 2, READ = 3, WRITE = 4, WAIT = 7, GETPPID = 39, EXECVE = 59, SIGACTION = 416, SETITIMER = 83, CLOCK = 232, OPENAT = 499, FSYNC = 95, PIPE2 = 542, VFORK = 66, GETPID = 20, CREAT = 0x200 };
#define FREEBSD 1
#else
#define GETPPID_ "173"
enum { EXIT = 94, FORK = 220, READ = 63, WRITE = 64, WAIT = 260, GETPPID = 173, EXECVE = 221, SIGACTION = 134, SETITIMER = 103, CLOCK = 113, OPENAT = 56, FSYNC = 82, PIPE2 = 59, VFORK = 220, GETPID = 172, CREAT = 0x40 };
#define FREEBSD 0
#endif
#define MARK 0x5157
void *memset(void *p, int c, u64 n) { for (char *q = p; n--;) *q++ = c; return p; }
void *memcpy(void *d, const void *s, u64 n) { for (char *q = d; n--;) *q++ = *(const char *)s++; return d; }

// The first instruction of the program is a call, before anything else. x19 keeps what it said, x20 the carry flag.
__asm__(".globl _start\n_start: mov x21, x0\n mov x8, " GETPPID_ "\n svc 0\n mov x19, x0\n cset x20, cs\n mov x0, sp\n mov x1, x21\n mov x2, x19\n mov x3, x20\n and sp, x0, -16\n b begin\n");
// raw(r): x0 to x30 and the flags from r[0..31], one SVC, and all of them back into r. Nothing else happens between.
void raw(u64 *r);
__asm__("raw: sub sp, sp, 112\n stp x19, x20, [sp]\n stp x21, x22, [sp, 16]\n stp x23, x24, [sp, 32]\n stp x25, x26, [sp, 48]\n stp x27, x28, [sp, 64]\n stp x29, x30, [sp, 80]\n str x0, [sp, 96]\n sub sp, sp, 256\n"
	" mov x1, 0\n1: ldr x2, [x0, x1]\n str x2, [sp, x1]\n add x1, x1, 8\n cmp x1, 256\n b.ne 1b\n ldr x0, [sp, 248]\n msr nzcv, x0\n"
	" ldp x0, x1, [sp]\n ldp x2, x3, [sp, 16]\n ldp x4, x5, [sp, 32]\n ldp x6, x7, [sp, 48]\n ldp x8, x9, [sp, 64]\n ldp x10, x11, [sp, 80]\n ldp x12, x13, [sp, 96]\n ldp x14, x15, [sp, 112]\n ldp x16, x17, [sp, 128]\n ldp x18, x19, [sp, 144]\n ldp x20, x21, [sp, 160]\n ldp x22, x23, [sp, 176]\n ldp x24, x25, [sp, 192]\n ldp x26, x27, [sp, 208]\n ldp x28, x29, [sp, 224]\n ldr x30, [sp, 240]\n"
	" .globl here\nhere: svc 0\n"
	" stp x0, x1, [sp]\n stp x2, x3, [sp, 16]\n stp x4, x5, [sp, 32]\n stp x6, x7, [sp, 48]\n stp x8, x9, [sp, 64]\n stp x10, x11, [sp, 80]\n stp x12, x13, [sp, 96]\n stp x14, x15, [sp, 112]\n stp x16, x17, [sp, 128]\n stp x18, x19, [sp, 144]\n stp x20, x21, [sp, 160]\n stp x22, x23, [sp, 176]\n stp x24, x25, [sp, 192]\n stp x26, x27, [sp, 208]\n stp x28, x29, [sp, 224]\n str x30, [sp, 240]\n mrs x0, nzcv\n str x0, [sp, 248]\n"
	" ldr x3, [sp, 352]\n mov x1, 0\n2: ldr x2, [sp, x1]\n str x2, [x3, x1]\n add x1, x1, 8\n cmp x1, 256\n b.ne 2b\n add sp, sp, 256\n"
	" ldp x19, x20, [sp]\n ldp x21, x22, [sp, 16]\n ldp x23, x24, [sp, 32]\n ldp x25, x26, [sp, 48]\n ldp x27, x28, [sp, 64]\n ldp x29, x30, [sp, 80]\n add sp, sp, 112\n ret\n");
// -errno for an error on both systems.
static inline long sys(long n, long a, long b, long c, long d, long e, long f) {
	register long x0 __asm__("x0") = a, x1 __asm__("x1") = b, x2 __asm__("x2") = c, x3 __asm__("x3") = d, x4 __asm__("x4") = e, x5 __asm__("x5") = f, x8 __asm__("x8") = n; long bad;
	__asm__ volatile("svc 0\n cset %1, cs" : "+r"(x0), "=&r"(bad), "+r"(x1) : "r"(x8), "r"(x2), "r"(x3), "r"(x4), "r"(x5) : "memory", "cc");
	return FREEBSD && bad ? -x0 : x0;
}
#define S(n, a, b, c) sys(n, (long)(a), (long)(b), (long)(c), 0, 0, 0)
static char out[8192]; static int len;
static void flush(void) { S(WRITE, 1, out, len); len = 0; }
static void text(const char *s) { while (*s) out[len++] = *s++; if (len > 7000) flush(); }
static void hex(u64 v) { text("0x"); int k = 60; while (k && !(v >> k)) k -= 4; for (; k >= 0; k -= 4) out[len++] = "0123456789abcdef"[v >> k & 15]; }
static void num(long v) { char b[24]; int i = 24; u64 u = v < 0 ? -v : v; b[--i] = 0; do b[--i] = '0' + u % 10; while (u /= 10); if (v < 0) b[--i] = '-'; text(b + i); }
static void say(const char *s, long v) { text(s); num(v); }
static void done(int code) { flush(); S(EXIT, code, 0, 0); for (;;) __asm__("brk 1"); }
static int is(const char *a, const char *b) { while (*a && *a == *b) a++, b++; return *a == *b; }
static long value(const char *s) { long v = 0; while (*s) v = v * 10 + *s++ - '0'; return v; }

// The host answers a marked call with errno 77 + number % 1000 % 50, or with 0x1234567800000000 + number and, on FreeBSD, number + 5 as the second result.
static int shown;
static int look(int kind, u32 nr, int via) { // via 0: the number is in x8. 1, 2: FreeBSD's syscall() and __syscall(), where x8 is 0 or 198 and all else moves up by one
	u64 r[32], w[32]; int bad = 0, s = via ? 1 : 0;
	for (int i = 0; i < 31; i++) r[i] = 0x9e3779b97f4a7c15ul * (nr + 1) * (i + 3) ^ i;
	r[5 + s] = MARK; r[8] = (r[8] & ~0xfffffffful) | (via == 1 ? 0 : via == 2 ? 198 : nr); if (via) r[0] = nr;
	r[31] = (u64)(nr & 1 ? 0xf : kind ? 2 : FREEBSD ? 0xd : 5) << 28; // flags, so that the carry flag has to change in half of the cases and the others have to stay
	memcpy(w, r, sizeof r);
	if (kind == 0) { w[0] = FREEBSD ? 77 + nr % 50 : -(long)(77 + nr % 50); if (FREEBSD) w[31] |= 1u << 29; }
	else { w[0] = 0x1234567800000000 + nr; if (FREEBSD) { w[1] = (u64)nr + 5; w[31] &= ~(1ul << 29); } }
	raw(r);
	for (int i = 0; i < 32; i++) if (r[i] != w[i]) { if (!bad++ && shown++ < 5) { say("  call ", nr); say(" via ", via); say(i == 31 ? ": flags " : ": x", i); text(" is "); hex(r[i]); text(", not "); hex(w[i]); text("\n"); } }
	return !bad;
}
static void sweep(int kind, u32 last) {
	for (int via = 0; via < (FREEBSD ? 3 : 1); via++) {
		u32 ok = 0, of = 0; for (u32 nr = 0; nr <= last; nr++) { if (FREEBSD && (nr == 0 || nr == 198)) continue; of++; // those two are the ways, not calls
			 ok += look(kind, nr, via); }
		static const u32 more[] = { 1023, 1024, 4096, 0x0f0005, 0x7fffffff, 0x80000000, 0xffffffff }; for (int i = 0; i < 7; i++) { of++; ok += look(kind, more[i], via); }
		text(via == 0 ? "number in x8: " : via == 1 ? "by syscall(): " : "by __syscall(): "); num(ok); say(" of ", of); text(kind ? " faked\n" : " denied\n");
	}
}

static volatile long ticks;
#define SIG 14 // SIGALRM on both
static void tick(int s) { ticks++; }
static void handler(void) {
#if FREEBSD
	struct { void *f; int flags; u32 mask[4]; } a = { tick, 2, { 0 } }; S(SIGACTION, SIG, &a, 0); // SA_RESTART
#else
	struct { void *f; u64 flags; void *r; u64 mask; } a = { tick, 0x10000000, 0, 0 }; sys(SIGACTION, SIG, (long)&a, 0, 8, 0, 0);
#endif
}
static void timer(long us, long again) { long t[4] = { 0, again, 0, us }; S(SETITIMER, 0, t, 0); }

#if !FREEBSD
// Opens and reads a file by io_uring: the kernel finds the work in shared memory, and openat and read are never called.
static void ring(const char *path) {
	static u32 p[30]; long r = S(425, 4, p, 0); if (r < 0) { say("io_uring_setup ", r); text("\n"); return; } // p[10]: sq_off, p[20]: cq_off
	char *q = (char *)sys(222, 0, 8192, 3, 1, r, 0); struct { unsigned char op, flags; unsigned short prio; int fd; u64 off, addr; u32 len, open; u64 data[4]; } *e = (void *)sys(222, 0, 4096, 3, 1, r, 0x10000000);
	static char b[65]; long said = 0;
	for (int k = 0; k < 2; k++) {
		memset(&e[k], 0, 64); if (!k) { e[k].op = 18; e[k].fd = -100; e[k].addr = (u64)path; } else { e[k].op = 22; e[k].fd = said; e[k].addr = (u64)b; e[k].len = 64; }
		((u32 *)(q + p[16]))[k] = k; *(volatile u32 *)(q + p[11]) = k + 1; sys(426, r, 1, k + 1, 1, 0, 0);
		said = *(int *)(q + p[25] + 16 * k + 8); if (said < 0) break; }
	say("by io_uring ", said); text(" "); text(b); if (said <= 0) text("\n");
}
#endif

__attribute__((used)) static void begin(long *sp, long *x0, long first, long carry) {
#if FREEBSD
	long *a = x0;
#else
	long *a = sp;
#endif
	int argc = a[0]; char **argv = (char **)(a + 1), *none[1] = { 0 };
	if (argc < 2) done(9);
#define cmd(s) is(argv[1], s)
	if (cmd("sweep")) sweep(is(argv[2], "fake"), value(argv[3]));
	else if (cmd("first")) { // ours, then a child's, then a vfork child's, which borrows this stack: so it stays in one piece of assembly
		say("program ", FREEBSD && carry ? -first : first);
		long p = sys(FORK, FREEBSD ? 0 : 17, 0, 0, 0, 0, 0); int s = 0; if (!p) { long r = S(GETPPID, 0, 0, 0); S(EXIT, -r, 0, 0); } sys(WAIT, p, (long)&s, 0, 0, 0, 0); say(" child ", -(s >> 8));
		register long x0r __asm__("x0") = FREEBSD ? 0 : 0x4111; register long n __asm__("x8") = VFORK;
		__asm__ volatile("mov x1, 0\n svc 0\n cbnz x0, 1f\n mov x8, %2\n svc 0\n cmp x0, 0\n cneg x0, x0, lt\n mov x8, %3\n svc 0\n1:\n" : "+r"(x0r), "+r"(n) : "i"(GETPPID), "i"(EXIT) : "x1", "x2", "x3", "x4", "x5", "x6", "x7", "memory", "cc");
		s = 0; sys(WAIT, x0r, (long)&s, 0, 0, 0, 0); say(" vfork child ", -(s >> 8)); text("\n");
	}
	else if (cmd("exec")) { char *v[] = { argv[2], "first", 0 }; long r = S(EXECVE, argv[2], v, none); say("exec ", r); text("\n"); }
	else if (cmd("restart")) { int p[2]; char c; sys(PIPE2, (long)p, 0, 0, 0, 0, 0); handler(); timer(2000, 2000); long r = S(READ, p[0], &c, MARK); timer(0, 0); say("read said ", r); say(" after signals: ", ticks); text("\n"); }
	else if (cmd("sigreturn")) { handler(); say("before", 0); text("\n"); flush(); timer(1000, 0); for (long i = 0; i < 3000000; i++) __asm__ volatile(""); say("after ", ticks); text("\n"); }
	else if (cmd("exit")) { flush(); long r = S(EXIT, 5, 0, 0); say("exit said ", r); text("\n"); flush(); __asm__("brk 1"); }
	else if (cmd("clock")) { long t[2] = { 1, 1 }; u64 c; long r = S(CLOCK, 0, t, 0); __asm__ volatile("mrs %0, cntvct_el0" : "=r"(c)); say("clock_gettime ", r); say(" seconds ", t[0]); text(c > 1000000 ? " and the counter can be read\n" : " no counter\n"); }
	else if (cmd("open")) { long f = sys(OPENAT, -100, (long)argv[2], 0, 0, 0, 0); say("open ", f < 0 ? f : 0); if (f >= 0) { char b[65]; long n = S(READ, f, b, 64); b[n > 0 ? n : 0] = 0; text(" "); text(b); } text("\n"); }
	else if (cmd("save")) { long f = sys(OPENAT, -100, (long)argv[2], 2 | CREAT, 0644, 0, 0); say("open ", f < 0 ? f : 0); say(" write ", S(WRITE, f, "saved\n", 6)); say(" fsync ", S(FSYNC, f, 0, 0)); text("\n"); }
	else if (cmd("loop")) { long n = value(argv[2]); for (long i = 0; i < n; i++) S(GETPPID, 0, 0, 0); say("calls ", n); text("\n"); }
	else if (cmd("step")) { // a child goes one instruction at a time under a debugger, 20 calls among them: how many steps?
		enum { TRACE = FREEBSD ? 26 : 117, KILL = FREEBSD ? 37 : 129 }; long me, p = sys(FORK, FREEBSD ? 0 : 17, 0, 0, 0, 0, 0), steps = 0; int s = 0;
		if (!p) { S(TRACE, 0, 0, 0); me = S(GETPID, 0, 0, 0); S(KILL, me, FREEBSD ? 17 : 19, 0); long sum = 0; for (int i = 0; i < 20; i++) sum += S(GETPPID, 0, 0, 0) == -5; S(EXIT, sum, 0, 0); }
		for (;;) { sys(WAIT, p, (long)&s, 0, 0, 0, 0); if ((s & 127) == 0 || (s & 255) != 127) break; steps++; if (sys(TRACE, 9, p, 1, 0, 0, 0) < 0 && sys(TRACE, 9, p, 0, 0, 0, 0) < 0) break; }
		say("steps ", steps); say(" refused ", s >> 8); text("\n"); }
	else if (cmd("odd")) { // svc 1: Linux takes it for a call, FreeBSD sends SIGILL
		register long x0r __asm__("x0") = 0; register long n __asm__("x8") = GETPPID; flush(); __asm__ volatile("svc 1" : "+r"(x0r) : "r"(n) : "x1", "memory", "cc"); say("svc 1 said ", x0r); text("\n"); }
	else if (cmd("kernel")) { // what a real call leaves in the registers, so that an answer from outside can look the same
		for (int k = 0; k < 2; k++) { u64 r[32], w[32]; for (int i = 0; i < 31; i++) r[i] = 0x9e3779b97f4a7c15ul * (i + 3); r[8] = (r[8] & ~0xfffffffful) | (k ? GETPID : FSYNC); r[0] = 9999; r[31] = (u64)(k ? 0xf : 0) << 28; memcpy(w, r, sizeof r); raw(r); text(k ? "a real getpid changes" : "a real fsync(9999) changes"); for (int i = 0; i < 32; i++) if (r[i] != w[i]) { say(i == 31 ? " flags:" : " x", i); text("="); hex(r[i]); } text("\n"); } }
#if !FREEBSD
	else if (cmd("ring")) ring(argv[2]);
#endif
	else if (cmd("bad")) { say("open(16) said ", sys(OPENAT, -100, 16, 0, 0, 0, 0)); text("\n"); }
	done(0);
}

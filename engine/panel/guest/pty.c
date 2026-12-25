// SPDX-License-Identifier: MIT
// A terminal inside the machine:   pty FIFO COLUMNS ROWS PROGRAM [ARGUMENT...]
// It runs the program on a pseudo-terminal of its own. What is written into the FIFO is typed there. What the terminal shows is read from /dev/ptmx and
// dropped: the page sees that read as a system call, with its data, like every other. So the page needs no channel of its own into the machine.
typedef unsigned long u64;
static long sys(long n, long a, long b, long c, long d, long e) {
	register long x8 asm("x8") = n, x0 asm("x0") = a, x1 asm("x1") = b, x2 asm("x2") = c, x3 asm("x3") = d, x4 asm("x4") = e;
	asm volatile("svc 0" : "+r"(x0) : "r"(x8), "r"(x1), "r"(x2), "r"(x3), "r"(x4) : "memory", "cc");
	return x0;
}
enum { DUP3 = 24, IOCTL = 29, OPENAT = 56, CLOSE = 57, READ = 63, WRITE = 64, PPOLL = 73, EXIT = 93, SIGACTION = 134, SETSID = 157, CLONE = 220, EXECVE = 221 };
enum { HERE = -100, RDWR = 2, NOCTTY = 0400, SIGCHLD = 17, POLLIN = 1, TIOCGPTN = 0x80045430, TIOCSPTLCK = 0x40045431, TIOCSCTTY = 0x540e, TIOCSWINSZ = 0x5414 };
struct pollfd { int fd; short events, revents; };
static int number(const char *s) { int n = 0; while (*s >= '0' && *s <= '9') n = n * 10 + *s++ - '0'; return n; }
static void fail(const char *s) { long n = 0; while (s[n]) n++; sys(WRITE, 2, (long)s, n, 0, 0); sys(EXIT, 1, 0, 0, 0, 0); }
__attribute__((used)) void run(u64 *sp) {
	long argc = sp[0]; char **argv = (char **)(sp + 1), **env = argv + argc + 1, buf[1024];
	if (argc < 5) fail("usage: pty FIFO COLUMNS ROWS PROGRAM [ARGUMENT...]\n");
	long in = sys(OPENAT, HERE, (long)argv[1], RDWR, 0, 0), m = sys(OPENAT, HERE, (long)"/dev/ptmx", RDWR | NOCTTY, 0, 0); // both ends of the FIFO, so that it never ends
	int unlock = 0, pts = 0;
	if (in < 0 || m < 0 || sys(IOCTL, m, TIOCSPTLCK, (long)&unlock, 0, 0) || sys(IOCTL, m, TIOCGPTN, (long)&pts, 0, 0)) fail("pty: no terminal to be had\n");
	unsigned short size[4] = { number(argv[3]), number(argv[2]), 0, 0 };
	sys(IOCTL, m, TIOCSWINSZ, (long)size, 0, 0);
	char name[] = "/dev/pts/000"; name[9] += pts / 100; name[10] += pts / 10 % 10; name[11] += pts % 10;
	char *slave = name; if (pts < 100) { name[9] = name[10]; name[10] = name[11]; name[11] = 0; } if (pts < 10) { name[9] = name[10]; name[10] = 0; }
	if (!sys(CLONE, SIGCHLD, 0, 0, 0, 0)) {
		u64 normal[4] = { 0, 0, 0, 0 };
		for (int i = 2; i < 4; i++) sys(SIGACTION, i, (long)normal, 0, 8, 0); // a shell lets its background jobs ignore Ctrl-C, and they would inherit that
		sys(SETSID, 0, 0, 0, 0, 0);
		long s = sys(OPENAT, HERE, (long)slave, RDWR, 0, 0);
		sys(IOCTL, s, TIOCSCTTY, 0, 0, 0);
		for (int i = 0; i < 3; i++) if (s != i) sys(DUP3, s, i, 0, 0, 0);
		if (s > 2) sys(CLOSE, s, 0, 0, 0, 0);
		sys(CLOSE, in, 0, 0, 0, 0); sys(CLOSE, m, 0, 0, 0, 0);
		sys(EXECVE, (long)argv[4], (long)(argv + 4), (long)env, 0, 0);
		fail("pty: the program doesn't start\n");
	}
	struct pollfd p[2] = { { in, POLLIN, 0 }, { m, POLLIN, 0 } };
	for (;;) {
		if (sys(PPOLL, (long)p, 2, 0, 0, 0) < 0) continue;
		if (p[1].revents) { if (sys(READ, m, (long)buf, sizeof buf, 0, 0) <= 0) sys(EXIT, 0, 0, 0, 0, 0); } // the last program on the terminal has ended
		else if (p[0].revents) { long n = sys(READ, in, (long)buf, 256, 0, 0); if (n > 0) sys(WRITE, m, (long)buf, n, 0, 0); }
	}
}
asm(".global _start\n_start: mov x29, #0\n mov x0, sp\n and sp, x0, #-16\n b run\n");

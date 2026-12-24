// SPDX-License-Identifier: MIT
// One small program with a mode for each thing that could go wrong when it is compiled ahead of time. the tests run it.
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <math.h>
#include <poll.h>
#include <setjmp.h>
#include <signal.h>
#include <spawn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/shm.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

extern char **environ;
static uint64_t mix(uint64_t h, uint64_t x) { h ^= x; h *= 0x9e3779b97f4a7c15u; return h ^ h >> 29; }
static uint64_t bits(double d) { uint64_t u; memcpy(&u, &d, 8); return u; }
static double from(uint64_t u) { double d; memcpy(&d, &u, 8); return d; }
static uint32_t bitsf(float d) { uint32_t u; memcpy(&u, &d, 4); return u; }
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1e3 + t.tv_nsec / 1e6; }

// Bits of NaNs that arithmetic makes of two others, in code that is first cold and then hot.
static volatile double nans[4];
static volatile float nansf[4];
static __attribute__((noinline)) double sum(double a, double b) { return a + b; }
static __attribute__((noinline)) double product(double a, double b) { return a * b; }
static __attribute__((noinline)) float sumf(float a, float b) { return a + b; }
static uint64_t nan_round(uint64_t h, int i) {
	double a = nans[i & 1], b = nans[1 + (i & 1)], c = nans[3];
	h = mix(h, bits(a + b)); h = mix(h, bits(b + a)); h = mix(h, bits(a * b)); h = mix(h, bits(b - a)); h = mix(h, bits(c / c)); h = mix(h, bits(sqrt(c - 1)));
	double x = b, y = a, u = a * 2; // which operand's register gets the result is the compiler's choice, and with it the bits
	for (int k = 0; k < 4; k++) { x = a + x; y = x * y; u = nans[k & 1] + u; h = mix(h, bits(x)); h = mix(h, bits(y)); h = mix(h, bits(u)); }
	float f = nansf[i & 1], g = nansf[1 + (i & 1)], v = g, w = f, z = f * 2;
	for (int k = 0; k < 4; k++) { v = f + v; w = v * w; z = nansf[k & 1] + z; h = mix(h, bitsf(v)); h = mix(h, bitsf(w)); h = mix(h, bitsf(z)); }
	h = mix(h, bitsf(sumf(f, g))); h = mix(h, bitsf(sumf(g, f)));
	h = mix(h, bitsf(f - g)); h = mix(h, bitsf(nansf[3] / nansf[3])); h = mix(h, bits((double)f * 2));
	h = mix(h, bits(sum(a, b))); h = mix(h, bits(product(a, b)));
	h = mix(h, bitsf((float)a * (float)b)); h = mix(h, bits(fabs(-(a + c)))); h = mix(h, bits((double)(float)b));
	return h;
}
static int nan_(int n) {
	uint64_t h = 1, first = 0;
	int other = 0;
	nans[0] = from(0x7ff8000000000001); nans[1] = from(0xfff8000000000002); nans[2] = from(0x7ff8000000000003); nans[3] = 0;
	uint32_t fs[4] = { 0x7fc00001, 0xffc00002, 0x7fc00003, 0 }; memcpy((void *)nansf, fs, 16);
	for (int i = 0; i < n; i++) { uint64_t r = nan_round(1, i & 1); if (i < 2) first = i ? first : r; else if (!(i & 1) && r != first) other++; h = mix(h, r); }
	printf("nan %016llx, other than at first: %d\n", (unsigned long long)h, other);
	return 0;
}

// Calls without end, with small frames and with large ones.
static volatile int sink;
static __attribute__((noinline)) int deep(int n, int stop) { if (n == stop) return 0; sink = n; int r = deep(n + 1, stop); sink = r; return r + 1; }
static __attribute__((noinline)) double wide(int n, int stop, double a, double b, double c, double d, long e, long f, long g, long h) {
	if (n == stop) return a;
	sink = n;
	double x = wide(n + 1, stop, b * 1.5, c + a, d - b, a, f ^ n, g + e, h * 3, e), y = a * x + b, z = c * y + d;
	long p = e * n + f, q = g ^ h, r = p * q + e;
	return x + y * z + a * b * c * d + p + q + r + e * f * g * h;
}

// Arguments that don't fit into registers.
static __attribute__((noinline)) long many(long a, long b, long c, long d, long e, long f, long g, long h, long i, long j, long k, long l, long m, long n, long o, long p, long q, long r, long s, long t) {
	if (a == b) return c;
	sink = a;
	return many(a + 1, b, d, e, f, g, h, i, j, k, l, m, n, o, p, q, r, s, t, c) + d * e + sink;
}
static int map(void) { // a mapping made before the first malloc, and many of these after it
	int f = open("/bin/busybox", O_RDONLY), n = 0;
	unsigned char *p = mmap(0, 300000, PROT_READ, MAP_PRIVATE, f, 0);
	uint64_t was = 1, is = 1;
	for (int i = 0; i < 300000; i++) was = mix(was, p[i]);
	for (; n < 20000; n++) { char *volatile q = malloc(1000); if (!q) break; memset(q, 1, 1000); }
	for (int i = 0; i < 300000; i++) is = mix(is, p[i]);
	printf("%d blocks, and the mapping is %s\n", n, was == is ? "the same" : "another");
	void *a[3000]; // holes between what is in use, and all of them asked for again as one
	for (int i = 0; i < 3000; i++) a[i] = mmap(0, 4096, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
	for (int i = 0; i < 3000; i += 2) munmap(a[i], 4096);
	for (int i = 1; i < 3000; i += 2) munmap(a[i], 4096);
	munmap(a[7], 4096); munmap(a[0], 1 << 30);
	char *b = mmap(0, 3000 * 4096, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0), *c = mmap(0, 4096, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
	int left = 0; for (int i = 0; i < 3000 * 4096; i++) left += b[i];
	printf("%s, %d left, %s\n", b == a[0] ? "the same place" : "another place", left, c < b || c >= b + 3000 * 4096 ? "apart" : "TWICE");
	return 0;
}
static int bytes(void) { pid_t p; char *a[] = { "printf", "%s", "\xff\xfe|\xc3\xa9\n", 0 }; posix_spawnp(&p, "printf", 0, 0, a, environ); waitpid(p, 0, 0); return posix_spawnp(&p, "", 0, 0, a, environ); }

static int refused(void) {
	char *p = mmap(0, 65536, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0); memset(p, 7, 65536);
	int r = madvise(p, 65536, MADV_DONTNEED); printf("madvise: %s, %d\n", r ? strerror(errno) : "ok", p[0]);
	printf("shmat: %s\n", shmat(shmget(IPC_PRIVATE, 4096, IPC_CREAT | 0600), 0, 0) == (void *)-1 ? strerror(errno) : "ok");
	return 0;
}

static int spawn(void) {
	int p[2]; pipe(p);
	posix_spawn_file_actions_t fa; posix_spawn_file_actions_init(&fa);
	posix_spawn_file_actions_adddup2(&fa, p[1], 1); posix_spawn_file_actions_addclose(&fa, p[0]); posix_spawn_file_actions_addclose(&fa, p[1]);
	pid_t pid; char *av[] = { "uname", "-m", 0 };
	int r = posix_spawnp(&pid, "uname", &fa, 0, av, environ), st = 0;
	close(p[1]); char buf[64] = { 0 }; int n = read(p[0], buf, 63);
	waitpid(pid, &st, 0);
	printf("spawnp %d %.*s %d\n", r, n > 0 ? n - 1 : 0, buf, WEXITSTATUS(st));
	char *bad[] = { "nope", 0 };
	r = posix_spawn(&pid, "/no/such/program", 0, 0, bad, environ); printf("missing: %s\n", strerror(r));
	fflush(stdout);
	FILE *f = popen("echo popen-$((6*7)); exit 5", "r"); fgets(buf, sizeof buf, f); r = WEXITSTATUS(pclose(f)); printf("popen: %s %d\n", strtok(buf, "\n"), r);
	fflush(stdout);
	printf("system: %d\n", WEXITSTATUS(system("t exit 3")));
	r = fork(); printf("fork: %s\n", r < 0 ? strerror(errno) : "?");
	return 0;
}

static jmp_buf jb;
static __attribute__((noinline)) int jumper(int n) { sink = n; if (n) { int r = jumper(n - 1); sink = r; return r + 1; } longjmp(jb, 7); }
static int jump(int rounds) { volatile int got = 0; for (volatile int i = 0; i < rounds; i++) { int r = setjmp(jb); if (r) got += r; else jumper(50); } printf("jumped %d\n", got); return 0; }

static int fault(const char *how) {
	if (!strcmp(how, "far")) { *(volatile char *)(1ul << 40) = 1; }
	if (!strcmp(how, "null")) { *(volatile char *)0 = 1; puts("wrote to address 0"); }
	if (!strcmp(how, "abort")) abort();
	if (!strcmp(how, "trap")) __builtin_trap();
	if (!strcmp(how, "zero")) { volatile int z = 0, a = 7; printf("%d\n", a / z); }
	if (!strcmp(how, "wild")) { volatile size_t n = -1; char *volatile p = malloc(8); memset(p, 0, n); }
	if (!strcmp(how, "argv")) { pid_t p; posix_spawn(&p, "/bin/true", 0, 0, (char **)0x7ffffffff000, environ); }
	if (!strcmp(how, "pid")) { char *a[] = { "true", 0 }; posix_spawn((pid_t *)0x7ffffffff000, "/bin/true", 0, 0, a, environ); }
	if (!strcmp(how, "many")) printf("%ld\n", many(0, 100000000, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18));
	if (!strcmp(how, "efault")) { int r = write(1, (void *)(1ul << 40), 5); printf("%d %s\n", r, strerror(errno)); }
	return 9;
}

static int serve(int port) {
	int s = socket(AF_INET, SOCK_STREAM, 0), one = 1, n = 1;
	struct sockaddr_in a = { .sin_family = AF_INET, .sin_port = htons(port), .sin_addr.s_addr = INADDR_ANY };
	setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
	if (bind(s, (void *)&a, sizeof a) || listen(s, 16)) { perror("serve"); return 1; }
	struct pollfd p[32] = { { .fd = s, .events = POLLIN } };
	puts("serving"); fflush(stdout);
	for (;;) {
		poll(p, n, -1);
		if (p[0].revents && n < 32) { p[n].fd = accept(s, 0, 0); p[n].events = POLLIN; p[n++].revents = 0; }
		for (int i = 1; i < n; i++) if (p[i].revents) {
			char b[4096]; int r = read(p[i].fd, b, sizeof b);
			if (r <= 0) { close(p[i].fd); p[i--] = p[--n]; continue; }
			for (int k = 0; k < r; k++) if (b[k] >= 'a' && b[k] <= 'z') b[k] -= 32;
			write(p[i].fd, b, r);
		}
	}
}
static int ask(const char *host, int port, int rounds) {
	struct sockaddr_in a = { .sin_family = AF_INET, .sin_port = htons(port) };
	inet_pton(AF_INET, host, &a.sin_addr);
	int s = socket(AF_INET, SOCK_STREAM, 0);
	while (connect(s, (void *)&a, sizeof a)) { close(s); usleep(20000); s = socket(AF_INET, SOCK_STREAM, 0); }
	uint64_t h = 1;
	for (int i = 0; i < rounds; i++) {
		char m[64], b[64]; int n = sprintf(m, "round %d of %d", i, rounds), got = 0;
		write(s, m, n);
		while (got < n) { // a server whose power went doesn't answer
			struct pollfd p = { .fd = s, .events = POLLIN }; int r = poll(&p, 1, 40) == 1 ? read(s, b + got, n - got) : -1;
			if (r <= 0) { printf("lost at %d\n", i); return 1; }
			got += r;
		}
		for (int k = 0; k < n; k++) h = mix(h, b[k]);
	}
	printf("asked %d %016llx\n", rounds, (unsigned long long)h);
	return 0;
}

int main(int argc, char **argv) {
	const char *m = argc > 1 ? argv[1] : "";
	long n = argc > 2 ? atol(argv[2]) : 0;
	if (!strcmp(m, "nan")) return nan_(n);
	if (!strcmp(m, "deep")) { printf("deep %d\n", deep(0, n)); return 0; }
	if (!strcmp(m, "wide")) { printf("wide %d\n", wide(0, n, 1, 2, 3, 4, 5, 6, 7, 8) != 0); return 0; }
	if (!strcmp(m, "spin")) { puts("spinning"); fflush(stdout); for (volatile long i = 0;; i++); }
	if (!strcmp(m, "count")) { double t = now(); volatile long i = 0; while (i < n) i++; printf("counted in %.3f ms\n", now() - t); return 0; }
	if (!strcmp(m, "clock")) { double t = now(); while (now() - t < n) { } puts("clocked"); return 0; }
	if (!strcmp(m, "memory")) { long k = 0; void *p; while ((p = malloc(1 << 20))) { *(volatile char *)p = 1; k++; } printf("%ld MiB, then %s\n", k, strerror(errno)); return 0; }
	if (!strcmp(m, "copy")) { char *a = malloc(1 << 24), *b = malloc(1 << 24); double t = now(); for (int i = 0; i < n; i++) { memset(a, i, 1 << 24); memcpy(b, a, 1 << 24); } printf("copied in %.1f ms, %d\n", now() - t, b[12345]); return 0; }
	if (!strcmp(m, "spawn")) return spawn();
	if (!strcmp(m, "jump")) return jump(n);
	if (!strcmp(m, "fault")) return fault(argv[2]);
	if (!strcmp(m, "serve")) return serve(n);
	if (!strcmp(m, "ask")) return ask(argv[2], atoi(argv[3]), atoi(argv[4]));
	if (!strcmp(m, "exit")) return n;
	if (!strcmp(m, "map")) return map();
	if (!strcmp(m, "refused")) return refused();
	if (!strcmp(m, "bytes")) return bytes();
	if (!strcmp(m, "random")) { unsigned char b[8]; int f = open("/dev/urandom", O_RDONLY); read(f, b, 8); for (int i = 0; i < 8; i++) printf("%02x", b[i]); printf(" pid %d\n", getpid()); return 0; }
	if (!strcmp(m, "eat")) { char *b = malloc(1 << 20); uint64_t h = 1; long left = argc > 3 ? atol(argv[3]) << 20 : 1L << 60; for (int r; left > 0 && (r = read(0, b, 1 << 20)) > 0; left -= r) for (int i = 0; i < r; i += 512) h = mix(h, b[i]); printf("ate %016llx\n", (unsigned long long)h); fflush(stdout); sleep(n); return 0; }
	if (!strcmp(m, "wipe")) { char *b = malloc(1 << 16); memset(b, 7, 1 << 16); int r = read(0, b, 1 << 16), k = 0; for (int i = 0; i < 1 << 16; i++) k += b[i]; printf("wiped %d, %d left\n", r, k); fflush(stdout); sleep(n); return 0; }
	if (!strcmp(m, "lines")) { // computes for longer than its turn, then says something
		int f = open(argv[3], O_WRONLY | O_CREAT | O_TRUNC, 0644);
		for (int i = 0; i < n; i++) { char b[32]; for (int k = 0; k < 100000; k++) sink = k; write(f, b, sprintf(b, "%s %d\n", argv[3], i)); }
		return 0;
	}
	if (!strcmp(m, "ledger")) { // numbers, each on the disk before it is confirmed
		int f = open(argv[3], O_WRONLY | O_CREAT | O_APPEND, 0644);
		for (long i = 0; i < n; i++) { char b[32]; int k = sprintf(b, "%ld\n", i); if (write(f, b, k) != k || (argc < 5 && fsync(f))) { perror("ledger"); return 1; } printf("confirmed %ld\n", i); fflush(stdout); }
		return 0;
	}
	if (!strcmp(m, "caught")) { signal(SIGTERM, SIG_IGN); raise(SIGTERM); puts("ignored one"); fflush(stdout); signal(SIGUSR1, (void (*)(int))exit); raise(SIGUSR1); puts("not here"); return 0; }
	fprintf(stderr, "t: no mode %s\n", m);
	return 2;
}

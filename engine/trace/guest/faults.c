// SPDX-License-Identifier: MIT
// Programs that an earlier version of the observer got wrong. test/faults.ts runs them; each prints or does what the test then looks for.
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <spawn.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <sys/select.h>
#include <sys/sendfile.h>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <sys/uio.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
#define NI __attribute__((noinline))
typedef uint64_t u64;
static void ms(int n) { struct timespec t = { 0, n * 1000000l }; while (nanosleep(&t, &t)); }
static char buf[1 << 16];

// x == y is decided on flags put back with MSR, after a == b was compared and gave the same ones. This is what Go's runtime does after it interrupts a goroutine.
NI u64 msr(u64 x, u64 y, u64 a, u64 b) {
	__asm__ volatile("cmp %0, %1\n mrs x9, nzcv\n cmp %2, %3\n cset x10, eq\n msr nzcv, x9\n b.eq 1f\n add %0, %0, x10\n1:\n" : "+r"(x) : "r"(y), "r"(a), "r"(b) : "x9", "x10", "cc"); return x;
}
NI void count(u64 n) { __asm__ volatile("1: subs %0, %0, #1\n b.ne 1b\n" : "+r"(n) : : "cc"); }

NI int mine(u64 x) { __asm__ volatile("" : "+r"(x)); return x == 0x5eed1; }
static int null;
static void *thread(void *p) { long t = (long)p; ms(20); for (int i = 0; i < 50; i++) { null += mine(0x5eed0 + (i & 3)); char s[16]; if (i % 10 == 0) write(3, s, (size_t)sprintf(s, "%ld:%d", t, i)); if (i == 25) ms(3); } return 0; }

static uint32_t *put(uint32_t *p, unsigned imm, int ne) {	// subs xzr, x0, #imm; cset w0, eq (or ne); ret
	p[0] = 0xF100001F | imm << 10; p[1] = ne ? 0x1A9F07E0 : 0x1A9F17E0; p[2] = 0xD65F03C0; __builtin___clear_cache((char *)p, (char *)(p + 3)); return p;
}
typedef int (*F)(u64);
static int code(void) { int fd = open("/run/code", O_RDWR | O_CREAT, 0755); static uint32_t w[1024]; put(w, 1, 0); write(fd, w, 4096); return fd; }

int main(int c, char **v) {
	const char *m = c > 1 ? v[1] : ""; int n = c > 2 ? atoi(v[2]) : 0, s = 0; setvbuf(stdout, 0, _IONBF, 0);
	if (!strcmp(m, "child")) return 0;
	if (!strcmp(m, "kid")) { for (int i = 0; i < n; i++) s += mine(0x5eed0 + (i & 3)); ms(1); for (int i = 0; i < n; i++) s += mine(0x5eed0 + (i & 3)); write(open("/run/kid", O_WRONLY | O_CREAT | O_APPEND, 0644), "k", 1); return 0; }
	if (!strcmp(m, "start")) {	// n programs of another name, started in each way there is; every third ends at once
		extern char **environ;
		for (int i = 0; i < n; i++) {
			char *a[] = { "/bin/kid", i % 3 == 2 ? "child" : "kid", "20", 0 }; pid_t p = 0; int way = i % 5;
			if (way == 0) { if (!(p = vfork())) { execve(a[0], a, environ); _exit(1); } } else if (way == 1) { if (!(p = fork())) { execve(a[0], a, environ); _exit(1); } } else if (way == 2) posix_spawn(&p, a[0], 0, 0, a, environ);
			else if (way == 3) system(i % 3 == 2 ? "/bin/kid child" : "/bin/kid kid 20"); else { FILE *f = popen(i % 3 == 2 ? "exec /bin/kid child" : "exec /bin/kid kid 20", "r"); while (fgetc(f) != EOF); pclose(f); }
			if (i % 4 == 3) while (wait(0) > 0);
		}
		while (wait(0) > 0);
	}
	if (!strcmp(m, "msr")) for (int i = 0; i < n; i++) s += (int)msr(5, 5, 77, 77);
	if (!strcmp(m, "count")) count((u64)n);
	if (!strcmp(m, "leader")) { dup2(open("/dev/null", O_RDWR), 3); for (long t = 0; t < 4; t++) { pthread_t p; pthread_create(&p, 0, thread, (void *)t); } pthread_exit(0); }
	if (!strcmp(m, "fork")) {	// a descriptor that exec would close, and programs started now and then
		int fd = open("/run/log", O_WRONLY | O_CREAT | O_CLOEXEC, 0644); extern char **environ;
		for (int i = 0; i < n; i++) { char t[16], *a[] = { v[0], "child", t, 0 }; int k = sprintf(t, "%d", i); write(fd, t, (size_t)k); ms(1); if (i % 5 == 2) { pid_t p = vfork(); if (!p) { execve(v[0], a, environ); _exit(1); } waitpid(p, 0, 0); } }
	}
	if (!strcmp(m, "long")) {
		memset(buf, 'x', sizeof buf); int d = open("/dev/null", O_RDWR); struct iovec q[2] = { { "abc", 3 }, { buf, 1ul << 41 } };
		printf("write %ld\n", syscall(SYS_write, d, buf, 1ul << 40)); printf("writev %ld\n", syscall(SYS_writev, d, q, 2)); printf("minus %ld\n", syscall(SYS_write, d, buf, -1l));
		printf("ppoll %ld\n", syscall(SYS_ppoll, buf, 1ul << 30, 0, 0, 8)); printf("iov %ld\n", syscall(SYS_writev, d, buf, 5000ul));
	}
	if (!strcmp(m, "got")) {	// results that say more than what was received, and calls whose data isn't recorded
		int k[2], a = 0; struct { char b[4], behind[60]; } q; memset(&q, 'S', sizeof q); socketpair(AF_UNIX, SOCK_DGRAM, 0, k); send(k[0], "0123456789abcdefghij", 20, 0);
		printf("recv %zd\n", recv(k[1], q.b, 4, MSG_TRUNC)); send(k[0], "xyz", 3, 0); ioctl(k[1], FIONREAD, &a); printf("fionread %d\n", a);
		fd_set f; FD_ZERO(&f); FD_SET(k[1], &f); struct timeval t = { 0 }; printf("select %d\n", select(k[1] + 1, &f, 0, 0, &t));
		struct { short f; char p[2], behind[60]; } o; memset(&o, 'S', sizeof o); socklen_t l = 4; int u = socket(AF_INET, SOCK_DGRAM, 0); getsockname(u, (void *)&o, &l); printf("name %u\n", l);
		int in = open(v[0], O_RDONLY), out = open("/run/copy", O_RDWR | O_CREAT, 0644); printf("sendfile %zd\n", sendfile(out, in, 0, 2600)); loff_t at = 0; int copy = open("/run/copy2", O_RDWR | O_CREAT, 0644); printf("copied %zd\n", copy_file_range(out, &at, copy, 0, 2600, 0));
	}
	if (!strcmp(m, "many")) { int fd = code(); for (int i = 0; i < n; i++) s += ((F)mmap((void *)(0x10000000000ul + (u64)i * 0x10000), 4096, PROT_READ | PROT_EXEC, MAP_PRIVATE, fd, 0))((u64)i); s += mine(0x5eed1); }
	if (!strcmp(m, "code")) { uint32_t *p = mmap(0, 4096, PROT_READ | PROT_WRITE | PROT_EXEC, MAP_PRIVATE, code(), 0); s = ((F)p)(1); put(p, 1, 1); s += ((F)p)(5) * 2; }
	if (!strcmp(m, "vec")) { __asm__ volatile("ld1 {v0.16b}, [%0]\n ld1r {v1.4s}, [%0]\n" : : "r"(buf) : "v0", "v1"); u64 e[2] __attribute__((aligned(16))) = { 1, 2 };
		__asm__ volatile(".arch armv8.1-a\n mov x4, #1\n mov x5, #2\n mov x6, #3\n mov x7, #4\n casp x4, x5, x6, x7, [%0]\n" : : "r"(e) : "x4", "x5", "x6", "x7", "memory"); }
	printf("%s %d\n", m, s); return 0;
}

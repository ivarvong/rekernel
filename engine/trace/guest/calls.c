// SPDX-License-Identifier: MIT
// Does things with files, clocks and random bytes, and says on stdout what it did and was told, one line each:
//   clock N | random HEX | counter N | file PATH SIZE HASH (at the end). test/calls.ts compares that with what was recorded.
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <spawn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/random.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <sys/uio.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
extern char **environ;
static uint32_t fnv(const unsigned char *p, size_t n) { uint32_t h = 2166136261u; while (n--) h = (h ^ *p++) * 16777619u; return h; }
static char big[300000];
static void clk(int id) { struct timespec t; clock_gettime(id, &t); printf("clock %lld\n", (long long)t.tv_sec * 1000000000 + t.tv_nsec); }
static void on(int s) { (void)s; struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); }
static void file(const char *p) { int f = open(p, O_RDONLY); ssize_t n = f < 0 ? -1 : read(f, big, sizeof big); printf("file %s %zd %08x\n", p, n, n < 0 ? 0 : fnv((void *)big, n)); close(f); }

int main(int argc, char **argv) {
	if (argc > 1 && !strcmp(argv[1], "child")) { write(1, "from the child\n", 15); unlink("gone"); return 0; }
	setvbuf(stdout, malloc(1 << 16), _IOFBF, 1 << 16);
	unsigned char r[40]; char b[64];
	for (int i = 0; i < 3; i++) clk(CLOCK_REALTIME), clk(CLOCK_MONOTONIC);
	struct timeval tv; gettimeofday(&tv, 0); printf("clock %lld\n", ((long long)tv.tv_sec * 1000000 + tv.tv_usec) * 1000);
	uint64_t c; __asm__ volatile("mrs %0, cntvct_el0" : "=r"(c)); printf("counter %llu\n", (unsigned long long)c);
	getrandom(r, sizeof r, 0); printf("random "); for (int i = 0; i < 40; i++) printf("%02x", r[i]); puts("");
	int u = open("/dev/urandom", O_RDONLY); read(u, r, 9); close(u); printf("random "); for (int i = 0; i < 9; i++) printf("%02x", r[i]); puts("");

	mkdir("/run/d", 0755); chdir("/run/d"); mkdir("sub", 0755);
	int f = open("a", O_CREAT | O_RDWR | O_TRUNC, 0644);
	for (unsigned i = 0; i < sizeof big; i++) big[i] = i * 7 + (i >> 9);
	write(f, big, sizeof big); fdatasync(f); pwrite(f, "HOLE", 4, 400000); lseek(f, 10, SEEK_SET); write(f, "middle", 6); fsync(f);
	struct iovec v[3] = { { "one ", 4 }, { "", 0 }, { "three", 5 } }; pwritev(f, v, 3, 70000);
	rename("a", "./sub/../b"); write(f, "after the rename", 16); ftruncate(f, 350000); fsync(f); close(f);
	int d = open("sub", O_RDONLY | O_DIRECTORY); f = openat(d, "x", O_CREAT | O_WRONLY, 0600); write(f, "x marks", 7);
	int g = dup(f); close(f); write(g, " the spot", 9); lseek(g, 0, SEEK_SET); write(g, "X", 1); close(g);
	f = open("sub/log", O_CREAT | O_WRONLY | O_APPEND, 0600); for (int i = 0; i < 200; i++) { int n = sprintf(b, "line %d\n", i); write(f, b, n); } close(f);
	renameat(d, "log", AT_FDCWD, "log.1"); close(open("gone", O_CREAT | O_WRONLY, 0600)); access("nothing/here", R_OK); stat("b", &(struct stat){ 0 });
	// A buffer the kernel is the first to touch: its pages aren't there yet at the call.
	int bf = open("b", O_RDONLY); char *m = mmap(0, 65536, PROT_READ, MAP_PRIVATE, bf, 65536); f = open("copy", O_CREAT | O_WRONLY, 0600); write(f, m, 65536); close(f); close(bf);

	// Two ways to a child: fork, and posix_spawn, which is a vfork underneath.
	pid_t p = fork(); if (!p) { int o = open("child.out", O_CREAT | O_WRONLY, 0600); dup2(o, 1); close(o); execl("/proc/self/exe", "calls", "child", (char *)0); _exit(9); } waitpid(p, 0, 0);
	posix_spawn_file_actions_t fa; posix_spawn_file_actions_init(&fa); posix_spawn_file_actions_addopen(&fa, 1, "spawn.out", O_CREAT | O_WRONLY, 0600);
	posix_spawn(&p, "/proc/self/exe", &fa, 0, (char *[]){ "calls", "child", 0 }, environ); waitpid(p, 0, 0);

	// A call that a signal interrupts, once restarted by the kernel and once not. The handler makes a call of its own.
	int s[2]; socketpair(AF_UNIX, SOCK_STREAM, 0, s);
	struct sigaction sa = { .sa_handler = on, .sa_flags = SA_RESTART }; sigaction(SIGALRM, &sa, 0);
	struct itimerval it = { .it_value = { 0, 2000 } };
	p = fork(); if (!p) { usleep(8000); write(s[1], "late", 4); _exit(0); }
	setitimer(ITIMER_REAL, &it, 0); ssize_t n = read(s[0], b, 64); printf("said read %zd %.*s\n", n, (int)n, b); waitpid(p, 0, 0);
	sa.sa_flags = 0; sigaction(SIGALRM, &sa, 0); setitimer(ITIMER_REAL, &it, 0); n = read(s[0], b, 64); printf("said read %zd errno %d\n", n, errno);
	clk(CLOCK_BOOTTIME); clk(CLOCK_REALTIME);
	for (char **q = (char *[]){ "b", "sub/x", "log.1", "copy", "child.out", "spawn.out", 0 }; *q; q++) file(*q);
	fflush(stdout); return 0;
}

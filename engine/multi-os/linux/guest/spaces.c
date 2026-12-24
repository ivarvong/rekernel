// SPDX-License-Identifier: MIT
// Many processes whose memory differs at the same addresses. Each one checks its own, by plain and by tagged pointers,
// while they take turns, write shared and copied pages, change protections, move and huge-map memory, and write code.
// Prints one line; anything but zeros is another process's or an old page.  spaces [PROCESSES] [ROUNDS]
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <stdint.h>
#include <signal.h>
#include <setjmp.h>
#include <sched.h>
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/wait.h>
#define P 4096
static sigjmp_buf jb; static void on(int s) { siglongjmp(jb, s); }
#define FAULTS(code) ({ int s_ = sigsetjmp(jb, 1); if (!s_) { code; } s_ != 0; })
static uint64_t *tag(void *p, unsigned t) { return (uint64_t *)((uint64_t)p | (uint64_t)t << 56); }
enum { PRIV, TAGGED, COW, PROT, GONE, MOVED, HUGE_, CODE, SHARED, KINDS }; static const char *name[] = { "private", "tagged", "copy-on-write", "protect", "unmap", "move", "huge", "code", "shared" };
static int *bad;
static void checked(char *w, unsigned *tags, int *bad) { for (size_t o = 0; o < 2 << 20; o += P) if (*(volatile uint64_t *)tag(w + o, tags[o / P % 6]) != 0) bad[HUGE_]++; }
static int child(int id, int rounds, char *cow, char *huge, volatile uint64_t *shared) {
	uint64_t me = 0x1000000ull * (id + 1); unsigned tags[] = { 0, 1, 0x7f, 0x80, 0xab, 0xff }; char *a = mmap((void *)0x70000000, 64 * P, 3, MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED, -1, 0);
	uint32_t *code = mmap((void *)0x60000000, P, 7, MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED, -1, 0);
	for (int i = 0; i < 64; i++) *(uint64_t *)(a + i * P) = me + i;
	for (int r = 0; r < rounds; r++) {
		for (int i = 0; i < 64; i++) for (int k = 0; k < 6; k++) { volatile uint64_t *q = tag(a + i * P, tags[k]); uint64_t is = me + i + 64 * (6 * r + k); if (*q != is) bad[k ? TAGGED : PRIV]++; *q = is + 64; }
		uint64_t *c = (uint64_t *)(cow + (r % 16) * P); if (r < 16 && *c != 77) bad[COW]++; *tag(c, 0x80) = me + r; if (*c != me + r) bad[COW]++;
		code[0] = 0xd2800000 | (id * 7 + r) % 65536 << 5; code[1] = 0xd65f03c0; __builtin___clear_cache((char *)code, (char *)(code + 2)); if (((uint64_t (*)(void))code)() != (unsigned)(id * 7 + r) % 65536) bad[CODE]++;
		__atomic_add_fetch(shared, 1, __ATOMIC_SEQ_CST); sched_yield();
		if (r % 4 == 0) { char *m = a + (r % 64) * P; uint64_t was = *(uint64_t *)m; mprotect(m, P, 1); if (!FAULTS(*tag(m, 0xab) = 1)) bad[PROT]++; if (!FAULTS(*tag(m, 0) = 1)) bad[PROT]++; mprotect(m, P, 3); if (*(uint64_t *)m != was) bad[PROT]++; }
		if (r % 4 == 1) { char *m = mmap((void *)0x71000000, 4 * P, 3, MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED, -1, 0); *tag(m, 0x80) = me; *(uint64_t *)(m + P) = me; char *n = mremap(m, 4 * P, 4 * P, MREMAP_MAYMOVE | MREMAP_FIXED, (void *)0x72000000); if (*tag(n, 0xff) != me || *(uint64_t *)(n + P) != me) bad[MOVED]++; for (int k = 0; k < 6; k++) if (!FAULTS((void)*(volatile uint64_t *)tag(m, tags[k]))) bad[GONE]++; munmap(n, 4 * P); for (int k = 0; k < 6; k++) if (!FAULTS((void)*(volatile uint64_t *)tag(n + P, tags[k]))) bad[GONE]++; }
		if (huge && r % 8 == 2) { for (int o = 0; o < 2 << 20; o += 37 * P) { if (*tag(huge + o, tags[o / P % 6]) != (r == 2 ? 99u : me + o)) bad[HUGE_]++; *tag(huge + o, tags[(o / P + 1) % 6]) = me + o; } sched_yield(); for (int o = 0; o < 2 << 20; o += 37 * P) if (*tag(huge + o, tags[(o / P + 2) % 6]) != me + o) bad[HUGE_]++;
			mprotect(huge, 2 << 20, 1); for (int o = 0; o < 2 << 20; o += 37 * P) if (!FAULTS(*tag(huge + o, tags[o / P % 6]) = 1)) bad[HUGE_]++; mprotect(huge, 2 << 20, 3); }
		if (huge && r % 8 == 5) { size_t M = 2 << 20; char *w = mmap((void *)0x50000000, 2 * M, 3, MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED, -1, 0); for (size_t o = 0; o < 2 * M; o += P) { if (o == M) madvise(w, M, MADV_DONTNEED), checked(w, tags, bad); *tag(w + o, tags[o / P % 6]) = me; if (*(volatile uint64_t *)tag(w + o, tags[o / P % 6]) != me) bad[HUGE_]++; } // gone in one go: the kernel drops each huge page by one address
			munmap(w + M, M); for (size_t o = M; o < 2 * M; o += 5 * P) if (!FAULTS((void)*(volatile uint64_t *)tag(w + o, tags[o / P % 6]))) bad[HUGE_]++; munmap(w, M); }
	}
	return 0;
}
int main(int c, char **v) {
	int n = c > 1 ? atoi(v[1]) : 40, rounds = c > 2 ? atoi(v[2]) : 24; struct sigaction s = { .sa_handler = on, .sa_flags = SA_NODEFER }; sigaction(SIGSEGV, &s, 0); sigaction(SIGBUS, &s, 0); setvbuf(stdout, 0, _IONBF, 0);
	int d = open("/sys/kernel/mm/transparent_hugepage/enabled", O_WRONLY); if (d >= 0) { write(d, "always", 6); close(d); }
	bad = mmap(0, P, 3, MAP_SHARED | MAP_ANONYMOUS, -1, 0); volatile uint64_t *shared = mmap(0, P, 3, MAP_SHARED | MAP_ANONYMOUS, -1, 0); char *cow = mmap(0, 16 * P, 3, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0); for (int i = 0; i < 16; i++) *(uint64_t *)(cow + i * P) = 77;
	char *h = mmap(0, 4 << 20, 3, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0); h = (char *)(((uintptr_t)h + (2 << 20) - 1) & -(2ul << 20)); for (int o = 0; o < 2 << 20; o += P) *(uint64_t *)(h + o) = 99;
	int big = n > 8 ? 8 : n, st, lost = 0, run = 0; for (int i = 0; i < n; i++) { if (run == 24) { wait(&st); lost += st != 0; run--; } if (!fork()) _exit(child(i, rounds, cow, i < big ? h : 0, shared)); run++; } while (run--) { wait(&st); lost += st != 0; }
	printf("spaces %d processes, %d rounds:", n, rounds); for (int k = 0; k < KINDS; k++) if (k != SHARED) printf(" %s %d", name[k], bad[k]); printf(" shared %d lost %d\n", (int)(*shared - (uint64_t)n * rounds), lost); return 0;
}

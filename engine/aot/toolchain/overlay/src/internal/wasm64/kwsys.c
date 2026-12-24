/*
 * The one way out of the module, and the calls that never leave it.
 *
 * A wasm module's address space is its linear memory: there are no page
 * tables behind it, so brk, mmap and friends are answered here, on
 * memory.grow. Everything else is the kernel's.
 *
 * - The break starts at the end of the module's data (__heap_base), past
 *   the arguments the host put there (crt/wasm64/crt1.c), and
 *   moves freely up to the end of the memory, which grows ahead of it by an
 *   eighth of its size at least; it fails once an mmap has grown the memory
 *   past it (malloc then maps instead).
 * - An anonymous mmap takes the first range munmap gave back that fits
 *   (zeroed then), else memory never used at the end, growing it; memory
 *   never returns to the host before exit.
 * - A file mapping is a private copy read at mmap time, also for a
 *   read-only MAP_SHARED; a writable MAP_SHARED is refused (ENODEV).
 * - mprotect, madvise, mlock and msync do nothing, but madvise refuses what
 *   would change what is read afterwards (EINVAL). mremap fails (ENOMEM),
 *   which realloc answers by copying. shmat is refused (ENOSYS).
 * - clone is refused (ENOSYS): no fork, no threads.
 * - rt_sigaction: the kernel has nowhere to build a handler's frame in a
 *   wasm module (it would kill the program when the signal came), so a
 *   handler is remembered here and the kernel is told SIG_DFL; SIG_IGN and
 *   SIG_DFL pass through. A signal with a handler therefore takes its
 *   default action.
 */
#define _GNU_SOURCE
#include <errno.h>
#include <stdint.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/syscall.h>

__attribute__((import_module("kw"), import_name("syscall")))
long __kw_syscall(long, long, long, long, long, long, long);

#define WPAGE 65536UL
#define PAGE 4096UL

#define AT_KW_BRK 0x6b77
extern char __heap_base;
extern long *__kw_argp;
static uintptr_t brk_cur, brk_lim;

static uintptr_t mem_end(void) { return __builtin_wasm_memory_size(0) * WPAGE; }

/* Grow by at least n bytes, and by an eighth of the memory or 1 MiB if that is more (fewer, larger steps): the old end, or 0. */
static uintptr_t grow(uintptr_t n)
{
	uintptr_t end = mem_end(), more = end / 8 > (1UL << 20) ? end / 8 : 1UL << 20, old;
	if (more > (64UL << 20)) more = 64UL << 20;
	if (n < more) {
		old = __builtin_wasm_memory_grow(0, (more + WPAGE - 1) / WPAGE);
		if (old != (uintptr_t)-1) return old * WPAGE;
	}
	old = __builtin_wasm_memory_grow(0, (n + WPAGE - 1) / WPAGE);
	return old == (uintptr_t)-1 ? 0 : old * WPAGE;
}

/* What munmap gave back, by address, joined where it touches. Each range says at its own start how long it is and where the next one starts. */
static struct range { struct range *next; uintptr_t len; } *freed;

/*
 * Memory never handed out, at the end: [fresh_cur, fresh_end). It is zero as
 * memory.grow left it, so nothing from it is cleared; only ranges that
 * munmap gave back are.
 */
static uintptr_t map_base, fresh_cur, fresh_end;

static void give(uintptr_t at, uintptr_t len)
{
	struct range **p = &freed, *was = 0, *next;
	uintptr_t end = at + len;
	/* Only what mmap has handed out: munmap may be asked for more, and twice. */
	if (at < map_base) at = map_base;
	if (end > fresh_cur) end = fresh_cur;
	if (at >= end) return;
	while (*p && (uintptr_t)*p <= at) { was = *p; p = &was->next; }
	next = *p;
	if (was && (uintptr_t)was + was->len >= at) { at = (uintptr_t)was; if (at + was->len > end) end = at + was->len; }
	else *p = (struct range *)at;
	for (; next && (uintptr_t)next <= end; next = next->next) if ((uintptr_t)next + next->len > end) end = (uintptr_t)next + next->len;
	*(struct range *)at = (struct range){ next, end - at };
}

static uintptr_t take(uintptr_t len)
{
	for (struct range **p = &freed; *p; p = &(*p)->next) if ((*p)->len >= len) {
		struct range *r = *p, *rest = r->next;
		if (r->len > len) { rest = (struct range *)((uintptr_t)r + len); rest->len = r->len - len; rest->next = r->next; }
		*p = rest;
		memset(r, 0, len);
		return (uintptr_t)r;
	}
	if (fresh_end - fresh_cur < len) {
		uintptr_t old = grow(len - (fresh_end - fresh_cur));
		if (!old) return 0;
		if (!fresh_end) map_base = fresh_cur = old;
		fresh_end = mem_end();
	}
	uintptr_t at = fresh_cur;
	fresh_cur += len;
	return at;
}

static void brk_init(void)
{
	long *p = __kw_argp;
	if (brk_cur) return;
	brk_cur = (uintptr_t)&__heap_base;
	if (p) { /* past argv and envp to auxv: the host's strings and pointers are in the way up to AT_KW_BRK */
		for (p += 1 + p[0] + 1; *p; p++);
		for (p++; p[0]; p += 2) if (p[0] == AT_KW_BRK) brk_cur = p[1];
	}
	brk_cur = (brk_cur + PAGE - 1) & -PAGE;
	brk_lim = mem_end();
}

static long do_brk(uintptr_t to)
{
	brk_init();
	if (to <= brk_cur) return brk_cur; /* a query, or shrinking: the break stays */
	if (to > brk_lim) {
		if (fresh_end || brk_lim != mem_end() || !grow(to - brk_lim)) return brk_cur; /* an mmap is in the way, or no memory */
		brk_lim = mem_end();
	}
	return brk_cur = to;
}

static long do_mmap(uintptr_t addr, uintptr_t len, long prot, long flags, long fd, long off)
{
	if (!len || !(flags & MAP_TYPE)) return -EINVAL;
	if (flags & MAP_FIXED) return -ENOMEM;
	len = (len + PAGE - 1) & -PAGE;
	if (!len) return -ENOMEM;
	brk_init(); /* memory grown from here on is past the break's reach */
	if (!(flags & MAP_ANONYMOUS)) {
		if ((flags & MAP_SHARED) && (prot & PROT_WRITE)) return -ENODEV;
		uintptr_t at = take(len), got = 0;
		if (!at) return -ENOMEM;
		while (got < len) {
			long r = __kw_syscall(SYS_pread64, fd, at + got, len - got, off + got, 0, 0);
			if (r == -EINTR) continue;
			if (r < 0) { give(at, len); return r; }
			if (!r) break;
			got += r;
		}
		return at;
	}
	uintptr_t at = take(len);
	return at ? (long)at : -ENOMEM;
}

static long do_munmap(uintptr_t at, uintptr_t len)
{
	if (at & (PAGE - 1) || !len || at > mem_end() || len > mem_end() - at) return -EINVAL;
	give(at, (len + PAGE - 1) & -PAGE);
	return 0;
}

/* The kernel's sigaction for aarch64 (src/internal/ksigaction.h): the handler first. */
struct ksa { unsigned long handler, flags, restorer, mask; };
static struct ksa sa_tab[65];
static unsigned char sa_set[65];

static long do_sigaction(long sig, const struct ksa *act, struct ksa *old, long size)
{
	struct ksa k, was, prev;
	long r;
	if (sig < 1 || sig > 64) return -EINVAL;
	if (act) {
		k = *act;
		if (k.handler > 1) k.handler = 0; /* SIG_DFL */
	}
	r = __kw_syscall(SYS_rt_sigaction, sig, act ? (long)&k : 0, (long)&was, size, 0, 0);
	if (r < 0) return r;
	prev = sa_set[sig] ? sa_tab[sig] : was;
	if (act) { sa_tab[sig] = *act; sa_set[sig] = 1; }
	if (old) *old = prev;
	return 0;
}

long __kw_sys(long n, long a, long b, long c, long d, long e, long f)
{
	switch (n) {
	case SYS_rt_sigaction: return do_sigaction(a, (void *)b, (void *)c, d);
	case SYS_brk: return do_brk(a);
	case SYS_mmap: return do_mmap(a, b, c, d, e, f);
	case SYS_munmap: return do_munmap(a, b);
	case SYS_mremap: return -ENOMEM;
	case SYS_madvise: return c == MADV_DONTNEED || c == MADV_REMOVE || c == 24 /* MADV_DONTNEED_LOCKED */ ? -EINVAL : 0; /* who asks for these may count on zeros afterwards */
	case SYS_shmat: return -ENOSYS; /* the kernel would map it where the program can't look */
	case SYS_mprotect: case SYS_mlock: case SYS_munlock: case SYS_mlockall: case SYS_munlockall: case SYS_msync: return 0;
	case SYS_clone: return -ENOSYS;
	}
	return __kw_syscall(n, a, b, c, d, e, f);
}

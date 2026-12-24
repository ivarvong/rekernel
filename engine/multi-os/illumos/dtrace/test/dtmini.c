/*
 * This file and its contents are supplied under the terms of the
 * Common Development and Distribution License ("CDDL"), version 1.0.
 * You may only use this file in accordance with the terms of version
 * 1.0 of the CDDL.
 *
 * A full copy of the text of the CDDL should have accompanied this
 * source.  A copy of the CDDL is also available via the Internet at
 * http://www.illumos.org/license/CDDL.
 */

/*
 * A DTrace consumer without a library: enables the programs that dofgen.py
 * compiled into tests.h, one after the other, does some system calls, and
 * prints what the kernel recorded. It uses nothing but system calls, so it
 * can be the first and only program (/sbin/init) of a system.
 */

typedef unsigned char u8; typedef unsigned short u16; typedef unsigned int u32;
typedef unsigned long u64;
#define	NULL	((void *)0)

struct test;
#include "tests.h"

struct recdesc { u16 action; u32 size, offset; u16 align, format; u64 arg, uarg; };
struct eprobedesc { u32 epid, probeid; u64 uarg; u32 size; int nrecs; struct recdesc rec[32]; };
struct aggdesc { u64 name; long varid; int flags; u32 id, epid, size; int nrecs; u32 pad; struct recdesc rec[32]; };
struct probedesc { u32 id; char prov[64], mod[64], func[128], name[64]; };
struct bufdesc { u64 size; u32 cpu, errors; u64 drops; void *data; u64 oldest, timestamp; };
struct status { u64 dyndrops, rins, dirty, spec, sbusy, sunav, errors, filled, stk, dbl; char killed, exiting, pad[6]; };

#define	IOC(n)	((long)(('d' << 24) | ('t' << 16) | ('r' << 8) | (n)))
#define	NCPU	8

/* ---- system calls: "svc #number", carry set on error, with the error in x9 */
#define	SYSCALL(num) \
	__asm__ __volatile__("svc %7\n\tcset %w1, cs\n\tcmp %w1, #0\n\tcsel %0, x9, %0, ne" \
	    : "+r" (x0), "=&r" (err) \
	    : "r" (x1), "r" (x2), "r" (x3), "r" (x4), "r" (x5), "i" (num) \
	    : "x9", "x6", "x7", "x8", "x10", "x11", "x12", "x13", "x14", "x15", "x16", "x17", "x30", "cc", "memory"); \
	return (err ? -x0 : x0)
#define	DEFSYS(name, num) \
static __attribute__((noinline)) long name(long a, long b, long c, long d, long e, long f) { \
	register long x0 __asm__("x0") = a; register long x1 __asm__("x1") = b; register long x2 __asm__("x2") = c; \
	register long x3 __asm__("x3") = d; register long x4 __asm__("x4") = e; register long x5 __asm__("x5") = f; \
	int err; SYSCALL(num); }
DEFSYS(sys_exit, 1) DEFSYS(sys_read, 3) DEFSYS(sys_write, 4) DEFSYS(sys_close, 6)
DEFSYS(sys_lseek, 19) DEFSYS(sys_getpid, 20) DEFSYS(sys_ioctl, 54) DEFSYS(sys_uadmin, 55) DEFSYS(sys_openat, 68)
DEFSYS(sys_mmap, 115) DEFSYS(sys_nanosleep, 199)
#define	AT_FDCWD	0xffd19553

void *memset(void *p, int c, u64 n) { u8 *d = p; while (n--) *d++ = c; return (p); }
void *memcpy(void *p, const void *q, u64 n) { u8 *d = p; const u8 *s = q; while (n--) *d++ = *s++; return (p); }
static int len(const char *s) { int n = 0; while (s[n]) n++; return (n); }
static int same(const u8 *a, const u8 *b, u64 n) { while (n--) if (*a++ != *b++) return (0); return (1); }

static char out[4096]; static int outn, outfd = 1;
static void flush(void) { if (outn) (void) sys_write(outfd, (long)out, outn, 0, 0, 0); outn = 0; }
static void ch(char c) { if (c == '\n') out[outn++] = '\r'; out[outn++] = c; if (c == '\n' || outn > 4000) flush(); }
static void str(const char *s) { while (*s) ch(*s++); }
static void num(u64 v, int base, int width) {
	char b[24]; int n = 0;
	do { b[n++] = "0123456789abcdef"[v % base]; v /= base; } while (v);
	while (n < width) b[n++] = ' ';
	while (n) ch(b[--n]);
}
static void snum(long v) { if (v < 0) { ch('-'); v = -v; } num(v, 10, 0); }
static void die(const char *what, long r) { str("dtmini: "); str(what); str(": error "); snum(-r); ch('\n'); }

/* ---- kernel symbols, out of the ELF file that /dev/ksyms is */
struct sym { u32 name; u8 info, other; u16 shndx; u64 value, size; };
static u8 ks[8 << 20] __attribute__((aligned(16))); static struct sym *sy; static char *symstr; static long nsy;
static void loadsyms(void) {
	long fd = sys_openat(AT_FDCWD, (long)"/devices/pseudo/ksyms@0:ksyms", 0, 0, 0, 0), n = 0, r; int i;
	if (fd < 0) { die("ksyms", fd); return; }
	while (n < (long)sizeof (ks) && (r = sys_read(fd, (long)ks + n, sizeof (ks) - n, 0, 0, 0)) > 0) n += r;
	(void) sys_close(fd, 0, 0, 0, 0, 0);
	if (n < 64 || ks[0] != 0x7f) return;
	u64 shoff = *(u64 *)(ks + 40); int shnum = *(u16 *)(ks + 60);
	for (i = 0; i < shnum; i++) {
		u8 *sh = ks + shoff + 64 * i;
		if (*(u32 *)(sh + 4) != 2) continue;
		sy = (struct sym *)(ks + *(u64 *)(sh + 24)); nsy = *(u64 *)(sh + 32) / 24;
		symstr = (char *)ks + *(u64 *)(ks + shoff + 64 * *(u32 *)(sh + 40) + 24);
	}
	str("ksyms: "); snum(nsy); str(" symbols\n");
}
static void addr(u64 a) {
	long i; struct sym *b = NULL;
	for (i = 0; i < nsy; i++)
		if ((sy[i].info & 15) == 2 && sy[i].value <= a && a < sy[i].value + (sy[i].size ? sy[i].size : 4) && (b == NULL || sy[i].value > b->value)) b = &sy[i];
	if (b) { str(symstr + b->name); str("+0x"); num(a - b->value, 16, 0); } else { str("0x"); num(a, 16, 0); }
}

/* ---- records */
static u8 buf[2 << 20] __attribute__((aligned(16))), agg[NCPU][2 << 20] __attribute__((aligned(16)));
static struct eprobedesc ep[256]; static struct probedesc pd[256]; static struct aggdesc ad[64];
static int dfd;

static void stackrec(const u8 *p, u32 size, int user) {
	u64 *s = (u64 *)p; u32 i;
	for (i = 0; i < size / 8 && s[i] != 0; i++) { str("\n              "); if (user) { str(i ? "0x" : "pid "); num(s[i], i ? 16 : 10, 0); } else addr(s[i]); }
}
static void rec(struct recdesc *r, const u8 *p) {
	if (r->size == 0) return;
	ch(' ');
	if (r->action == 0x401) { stackrec(p, r->size, 0); return; }
	if (r->action == 0x101) { stackrec(p, r->size, 1); return; }
	if (r->size == 256) { str((const char *)p); return; }
	if (r->size == 8) { u64 v = *(u64 *)p; if (v >> 32 == 0 || v < 1ul << 47) num(v, 10, 0); else { addr(v); } return; }
	if (r->size == 4) { num(*(u32 *)p, 10, 0); return; }
	str("<"); num(r->size, 10, 0); str(" bytes>");
}
static struct eprobedesc *geteprobe(u32 epid) {
	struct eprobedesc *e = &ep[epid % 256]; long r;
	if (e->epid == epid) return (e);
	e->epid = epid; e->nrecs = 32;
	if ((r = sys_ioctl(dfd, IOC(8), (long)e, 0, 0, 0)) < 0) { die("eprobe", r); return (NULL); }
	pd[epid % 256].id = e->probeid;
	if ((r = sys_ioctl(dfd, IOC(2), (long)&pd[epid % 256], 0, 0, 0)) < 0) die("probes", r);
	return (e);
}
static int maxlines = 40;
static void consume(int quiet) {
	int cpu, i, lines = 0; long r;
	for (cpu = 0; cpu < NCPU; cpu++) {
		struct bufdesc b = { sizeof (buf), cpu, 0, 0, buf, 0, 0 }; u64 o = 0;
		if ((r = sys_ioctl(dfd, IOC(4), (long)&b, 0, 0, 0)) < 0) { if (r != -2 && r != -22) die("bufsnap", r); continue; }
		if (b.drops || b.errors) { str("  cpu "); num(cpu, 10, 0); str(": "); num(b.drops, 10, 0); str(" drops, "); num(b.errors, 10, 0); str(" errors\n"); }
		while (o + 4 <= b.size) {
			u32 epid = *(u32 *)(buf + o);
			if (epid == 0) { o += 4; continue; }
			struct eprobedesc *e = geteprobe(epid); struct probedesc *p = &pd[epid % 256];
			if (e == NULL || e->size == 0) break;
			if (lines++ < maxlines) {
				num(cpu, 10, 3); ch(' '); num(e->probeid, 10, 6); ch(' ');
				str(p->prov); ch(':'); str(p->mod); ch(':'); str(p->func); ch(':'); str(p->name); ch(' ');
				for (i = 0; i < e->nrecs; i++) rec(&e->rec[i], buf + o + e->rec[i].offset);
				ch('\n');
			}
			o += e->size;
		}
	}
	if (lines > maxlines) { str("  ... "); num(lines - maxlines, 10, 0); str(" more records\n"); }
}
static struct aggdesc *getagg(u32 id) {
	struct aggdesc *a = &ad[id % 64]; long r;
	if (a->id == id) return (a);
	a->id = id; a->nrecs = 32;
	if ((r = sys_ioctl(dfd, IOC(15), (long)a, 0, 0, 0)) < 0) { die("aggdesc", r); return (NULL); }
	return (a);
}
static struct { struct aggdesc *a; u8 *p; } ent[8192];
static void quant(u64 *q) {
	int i, lo = 126, hi = 0;
	for (i = 0; i < 127; i++) if (q[i]) { if (i < lo) lo = i; hi = i; }
	for (i = lo; i <= hi; i++) { str("\n              "); num(i < 63 ? 1ul << (62 - i) : i == 63 ? 0 : 1ul << (i - 64), 10, 12); str(" : "); num(q[i], 10, 0); }
}
static void aggregate(void) {
	int cpu, n = 0, i, j; long r;
	for (cpu = 0; cpu < NCPU; cpu++) {
		struct bufdesc b = { sizeof (agg[0]), cpu, 0, 0, agg[cpu], 0, 0 }; u64 o = 0;
		if ((r = sys_ioctl(dfd, IOC(7), (long)&b, 0, 0, 0)) < 0) { if (r != -2 && r != -22) die("aggsnap", r); continue; }
		if (b.drops) { str("  aggregation drops: "); num(b.drops, 10, 0); ch('\n'); }
		while (o + 4 <= b.size) {
			u32 id = *(u32 *)(agg[cpu] + o); u8 *p = agg[cpu] + o; struct aggdesc *a;
			if (id == 0) { o += 4; continue; }
			if ((a = getagg(id)) == NULL || a->size == 0) break;
			u32 k0 = a->rec[0].offset, k1 = a->rec[a->nrecs - 1].offset; u64 *v = (u64 *)(p + k1);
			for (i = 0; i < n; i++) if (ent[i].a->nrecs == a->nrecs && ent[i].a->rec[a->nrecs - 1].offset == k1 && same(ent[i].p + k0, p + k0, k1 - k0)) break;
			if (i < n) {
				u64 *w = (u64 *)(ent[i].p + k1);
				for (j = 0; j < (int)a->rec[a->nrecs - 1].size / 8; j++) switch (a->rec[a->nrecs - 1].action) {
				case 0x702: if ((long)v[j] < (long)w[j]) w[j] = v[j]; break;
				case 0x703: if ((long)v[j] > (long)w[j]) w[j] = v[j]; break;
				default: w[j] += v[j];
				}
			} else if (n < 8192) { ent[n].a = a; ent[n++].p = p; }
			o += a->size;
		}
	}
	/* by value, so that the last lines are the interesting ones */
	for (i = 1; i < n; i++) for (j = i; j > 0; j--) {
		u64 x = *(u64 *)(ent[j].p + ent[j].a->rec[ent[j].a->nrecs - 1].offset), y = *(u64 *)(ent[j-1].p + ent[j-1].a->rec[ent[j-1].a->nrecs - 1].offset);
		if (x >= y) break;
		__typeof__(ent[0]) t = ent[j]; ent[j] = ent[j-1]; ent[j-1] = t;
	}
	if (n > maxlines) { str("  ("); num(n, 10, 0); str(" keys, the last "); num(maxlines, 10, 0); str(")\n"); }
	for (i = n > maxlines ? n - maxlines : 0; i < n; i++) {
		struct aggdesc *a = ent[i].a; struct recdesc *l = &a->rec[a->nrecs - 1]; u64 *v = (u64 *)(ent[i].p + l->offset);
		str("  @"); num(*(u64 *)(ent[i].p + a->rec[0].offset), 10, 0);
		for (j = 1; j < a->nrecs - 1; j++) rec(&a->rec[j], ent[i].p + a->rec[j].offset);
		str("  = ");
		if (l->action == 0x707) quant(v); else if (l->action == 0x704) { num(v[0] ? v[1] / v[0] : 0, 10, 0); str(" (average of "); num(v[0], 10, 0); ch(')'); } else snum((long)v[0]);
		ch('\n');
	}
}
static void msleep(int ms) { long ts[2] = { ms / 1000, (long)(ms % 1000) * 1000000 }; (void) sys_nanosleep((long)ts, 0, 0, 0, 0, 0); }
static void work(void) {
	int i;
	for (i = 0; i < 7; i++) (void) sys_getpid(0, 0, 0, 0, 0, 0);
	(void) sys_openat(AT_FDCWD, (long)"/no/such/file", 0, 0, 0, 0);
	(void) sys_openat(AT_FDCWD, (long)"/etc/system", 0, 0, 0, 0);
	(void) sys_uadmin(22, 0, 0, 0, 0, 0);	/* A_SDTTEST: sdt_test_args() */
	(void) sys_mmap(0x1111, 0x2222, 0x3333, 0x4444, 0x5555, 0x6666);
}

extern char __bss_start[];
#include "ftest.h"

static const char *const nodes[] = { "/devices/pseudo/systrace@0:systrace", "/devices/pseudo/profile@0:profile",
	"/devices/pseudo/sdt@0:sdt", "/devices/pseudo/fbt@0:fbt", "/devices/pseudo/lockstat@0:lockstat" };

static void run(const struct test *t) {
	long r; struct status st;
	str("\n==== "); str(t->name); ch('\n'); str(t->text); str("\n----\n");
	int pid = t->name[0] == 'p' && t->name[1] == 'i' && t->name[2] == 'd';
	memset(ep, 0, sizeof (ep)); memset(ad, 0, sizeof (ad));
	if (pid) ft_setup(t->ms);
	if ((r = sys_openat(AT_FDCWD, (long)"/devices/pseudo/dtrace@0:dtrace", 2, 0, 0, 0)) < 0) { die("open dtrace", r); return; }
	dfd = r;
	if ((r = sys_ioctl(dfd, IOC(6), (long)t->dof, 0, 0, 0)) < 0) { die("enable", r); goto done; }
	str("  matched "); num(r, 10, 0); str(" probes\n");
	u32 cpuid = 0;
	if ((r = sys_ioctl(dfd, IOC(12), (long)&cpuid, 0, 0, 0)) < 0) { die("go", r); goto done; }
	if (pid) { str("  traced:\n"); ft_run(0, t->ms); ft_forked(); msleep(200); } else { work(); msleep(t->ms); work(); }
	if ((r = sys_ioctl(dfd, IOC(13), (long)&cpuid, 0, 0, 0)) < 0) die("stop", r);
	consume(0); aggregate();
	if ((r = sys_ioctl(dfd, IOC(11), (long)&st, 0, 0, 0)) < 0) die("status", r);
	else if (st.errors || st.dyndrops || st.killed) { str("  status: errors "); num(st.errors, 10, 0); str(" dyndrops "); num(st.dyndrops, 10, 0); if (st.killed) str(" KILLED"); ch('\n'); }
done:
	(void) sys_close(dfd, 0, 0, 0, 0, 0); str("==== end "); str(t->name); ch('\n');
}

__attribute__((used)) static void cmain(void) {
	u64 i; long r;
	static const char *const cons[] = { "/devices/pl011@9000000:a,cu", "/devices/pl011@9000000:0,cu", "/devices/pseudo/cn@0:console", "/devices/pseudo/cn@0:systty", "/devices/pseudo/sysmsg@0:sysmsg", "/dev/console", NULL };
	for (i = 0; cons[i]; i++) if ((r = sys_openat(AT_FDCWD, (long)cons[i], 0x802, 0, 0, 0)) >= 0) { outfd = r; break; }
	str("\ndtmini: started\n");
	for (i = 0; i < sizeof (nodes) / sizeof (nodes[0]); i++) if ((r = sys_openat(AT_FDCWD, (long)nodes[i], 0, 0, 0, 0)) < 0) die(nodes[i], r);
#ifndef NOKSYMS
	loadsyms();
#endif
	for (i = 0; i < sizeof (tests) / sizeof (tests[0]); i++) run(&tests[i]);
	str("dtmini: done\n"); msleep(2000);
	(void) sys_uadmin(2, 6, 0, 0, 0, 0); (void) sys_uadmin(2, 0, 0, 0, 0, 0);
	for (;;) msleep(1000);
}
__asm__(".text\n.globl _start\n_start:\n\tmov x29, xzr\n\tmov x30, xzr\n\tb cmain\n");

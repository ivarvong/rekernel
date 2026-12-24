/*
 * CDDL HEADER START
 *
 * This file and its contents are supplied under the terms of the
 * Common Development and Distribution License ("CDDL"), version 1.0.
 * You may only use this file in accordance with the terms of version
 * 1.0 of the CDDL.
 *
 * A full copy of the text of the CDDL should have accompanied this
 * source.  A copy of the CDDL is also available via the Internet at
 * http://www.illumos.org/license/CDDL.
 *
 * CDDL HEADER END
 */
/*
 * A first process without a C library: raw illumos system calls (the number
 * is the immediate of svc; the carry flag means an error, its number is in
 * x9), says what it sees on the console and powers off.
 */
typedef unsigned long ul;
#define	SYS_exit	1
#define	SYS_write	4
#define	SYS_open	5
#define	SYS_getpid	20
#define	SYS_uadmin	55
#define	SYS_fcntl	62
#define	SYS_mmap	115
#define	SYS_uname	135
#define	SYS_forksys	142
#define	SYS_waitsys	107
#define	SYS_nanosleep	199
#define	CALL(n)	static long s_##n(ul a, ul b, ul c, ul d, ul e, ul f) {	\
	register ul x0 __asm__("x0") = a; register ul x1 __asm__("x1") = b;	\
	register ul x2 __asm__("x2") = c; register ul x3 __asm__("x3") = d;	\
	register ul x4 __asm__("x4") = e; register ul x5 __asm__("x5") = f;	\
	register ul x9 __asm__("x9") = 0; ul err;				\
	__asm__ volatile("svc #%c[nr]\n\tcset %[err], cs" : "+r"(x0), "+r"(x1),	\
	    "+r"(x2), "+r"(x3), "+r"(x4), "+r"(x5), "+r"(x9), [err] "=&r"(err) :	\
	    [nr] "i"(SYS_##n) : "x6", "x7", "x8", "x10", "x11", "x12", "x13", "x14",	\
	    "x15", "x16", "x17", "cc", "memory");				\
	r2 = x1; return (err ? -(long)x9 : (long)x0); }
static ul r2 = 1;
CALL(exit) CALL(write) CALL(open) CALL(getpid) CALL(uadmin) CALL(fcntl) CALL(mmap) CALL(uname) CALL(forksys) CALL(waitsys) CALL(nanosleep)
/* not in .bss: execmap() leaves a segment without file contents that starts in mid-page unmapped */
static char buf[1300] = { 1 };
static void
put(const char *s)
{
	ul n = 0;
	while (s[n]) n++;
	(void) s_write(1, (ul)s, n, 0, 0, 0);
}
static void
num(long v)
{
	char b[24], *p = b + 23;
	ul u = v < 0 ? -v : v;
	*p = 0;
	do { *--p = '0' + u % 10; u /= 10; } while (u);
	if (v < 0) *--p = '-';
	put(p);
}
void
start(void)
{
	long fd = s_open((ul)"/devices/pseudo/cn@0:console", 2, 0, 0, 0, 0), r;
	struct { long s, ns; } ts = { 0, 20000000 };

	if (fd != 0 && s_open((ul)"/devices/pseudo/sysmsg@0:msglog", 1, 0, 0, 0, 0) < 0)
		(void) s_exit(100 - fd, 0, 0, 0, 0, 0);
	(void) s_fcntl(0, 0, 1, 0, 0, 0);
	(void) s_fcntl(0, 0, 2, 0, 0, 0);
	put("init: hello from user mode, process "); num(s_getpid(0, 0, 0, 0, 0, 0)); put("\n");
	r = s_uname((ul)buf, 0, 0, 0, 0, 0);
	put("init: uname "); num(r);
	for (int i = 0; i < 5; i++) { put(" "); put(buf + 257 * i); }
	put("\n");
	char *m = (char *)s_mmap(0, 1 << 20, 3, 0x102, -1, 0);
	for (int i = 0; i < 1 << 20; i += 4096) m[i] = i >> 12;
	put("init: touched 1 MiB of new memory, last byte "); num((unsigned char)m[255 << 12]); put("\n");
	r = s_forksys(0, 0, 0, 0, 0, 0);
	if (r == 0 || r2 != 0) {
		put("init: child says hello, process "); num(s_getpid(0, 0, 0, 0, 0, 0)); put("\n");
		(void) s_exit(7, 0, 0, 0, 0, 0);
	}
	put("init: child "); num(r);
	int si[64];
	r = s_waitsys(7, 0, (ul)si, 3, 0, 0);
	put(" waitid "); num(r); put(" exit status "); num(si[8]); put("\n");
	r = s_nanosleep((ul)&ts, 0, 0, 0, 0, 0);
	put("init: slept 20 ms: "); num(r); put("\n");
	__asm__ volatile("isb\n\tmrs %0, cntvct_el0" : "=r"(r));
	put("init: virtual counter "); num(r); put("\ninit: powering off\n");
	/* A_REBOOT, not A_SHUTDOWN: that would write back a root that cannot be written */
	r = s_uadmin(1, 6, 0, 0, 0, 0);
	put("init: uadmin "); num(r); put("\n");
	for (;;) (void) s_nanosleep((ul)&ts, 0, 0, 0, 0, 0);
}
__asm__(".globl _start\n_start: mov x29, #0\n mov x30, #0\n bl start\n brk #1\n");

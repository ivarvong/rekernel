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
 * The smallest first process: no libc, no run-time linker, raw system calls.
 * Run as /sbin/init it proves that the kernel can exec, trap and write to the
 * console.  It then powers the machine off.
 */
#include <sys/syscall.h>
#include <sys/fcntl.h>
#include <sys/uadmin.h>

/* The system call number is the immediate of the trap; carry means error. */
#define	SYSCALL3(name)						\
static long							\
raw_##name(long a, long b, long c)					\
{								\
	register long x0 __asm__("x0") = a;			\
	register long x1 __asm__("x1") = b;			\
	register long x2 __asm__("x2") = c;			\
	long bad;						\
								\
	__asm__ volatile("svc %4\n\tcset %3, cs"		\
	    : "+r" (x0), "+r" (x1), "+r" (x2), "=r" (bad)	\
	    : "i" (SYS_##name)					\
	    : "memory", "cc", "x9");				\
	return (bad ? -1 : x0);					\
}

SYSCALL3(open)
SYSCALL3(write)
SYSCALL3(uadmin)
SYSCALL3(nanosleep)

static const long second[2] = { 1, 0 };
static const char msg[] = "init0: hello from user mode, raw system calls\r\n";

void
_start(void)
{
	long fd = raw_open((long)"/devices/pl011@9000000:0,cu",
	    O_RDWR | O_NOCTTY, 0);

	if (fd < 0)
		fd = raw_open((long)"/devices/pseudo/cn@0:console", O_RDWR, 0);
	if (fd < 0)
		fd = raw_open((long)"/dev/console", O_RDWR | O_NOCTTY, 0);
	(void) raw_write(fd, (long)msg, sizeof (msg) - 1);
	(void) raw_nanosleep((long)&second, 0, 0);	/* let the port drain */
	(void) raw_uadmin(A_SHUTDOWN, AD_POWEROFF, 0);
	(void) raw_uadmin(A_SHUTDOWN, AD_HALT, 0);
	for (;;)
		;
}

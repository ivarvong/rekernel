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
 * A small /sbin/init of our own.  The gate's init needs libpam, libbsm,
 * libcontract, libscf and a running service manager.  This one opens the
 * console, sets up the environment, runs one script with the gate's sh, and
 * powers off.  /etc/rc is the script, or the file named by the first argument.
 */
#include <sys/types.h>
#include <sys/stat.h>
#include <sys/mount.h>
#include <sys/uadmin.h>
#include <sys/wait.h>
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static char *env[] = {
	"PATH=/usr/bin:/bin:/usr/sbin:/sbin",
	"HOME=/", "SHELL=/sbin/sh", "TERM=vt100", "LC_ALL=C", "TZ=UTC", NULL
};

/*
 * Where to talk.  The device tree nodes are for a kernel whose console driver
 * does not come up yet: the first is the serial port of QEMU's virt.
 */
static const char *const cons[] = {
	"/devices/pl011@9000000:a,cu", "/devices/pl011@9000000:0,cu",
	"/dev/console", "/devices/pseudo/cn@0:console",
	"/devices/pseudo/sysmsg@0:sysmsg", NULL
};

static void
say(const char *fmt, ...)
{
	char b[512];
	va_list ap;

	va_start(ap, fmt);
	(void) vsnprintf(b, sizeof (b), fmt, ap);
	va_end(ap);
	(void) write(2, b, strlen(b));
}

static void
halt(void)
{
	(void) sleep(1);	/* let the serial port drain; the root is read-only, so there is nothing to sync */
	(void) uadmin(A_REBOOT, AD_POWEROFF, (uintptr_t)0);
	(void) uadmin(A_SHUTDOWN, AD_HALT, (uintptr_t)0);
	say("init: uadmin: %s\n", strerror(errno));
	for (;;)
		(void) pause();
}

/*
 * The links that devfsadm(8) would make in /dev, for the few devices that
 * the shell and dtrace need.  The root is read-only, so /dev is too: cover it
 * with a tmpfs first.
 */
static const char *const devs[][2] = {
	{ "/dev/null", "/devices/pseudo/mm@0:null" },
	{ "/dev/zero", "/devices/pseudo/mm@0:zero" },
	{ "/dev/console", "/devices/pseudo/cn@0:console" },
	{ "/dev/tty", "/devices/pseudo/sy@0:tty" },
	{ "/dev/random", "/devices/pseudo/random@0:random" },
	{ "/dev/urandom", "/devices/pseudo/random@0:urandom" },
	{ "/dev/kstat", "/devices/pseudo/kstat@0:kstat" },
	{ "/dev/ksyms", "/devices/pseudo/ksyms@0:ksyms" },
	{ "/dev/dtrace/dtrace", "/devices/pseudo/dtrace@0:dtrace" },
	{ "/dev/dtrace/helper", "/devices/pseudo/dtrace@0:helper" },
	{ "/dev/dtrace/provider/fbt", "/devices/pseudo/fbt@0:fbt" },
	{ "/dev/dtrace/provider/fasttrap", "/devices/pseudo/fasttrap@0:fasttrap" },
	{ "/dev/dtrace/provider/lockstat", "/devices/pseudo/lockstat@0:lockstat" },
	{ "/dev/dtrace/provider/profile", "/devices/pseudo/profile@0:profile" },
	{ "/dev/dtrace/provider/sdt", "/devices/pseudo/sdt@0:sdt" },
	{ "/dev/dtrace/provider/systrace", "/devices/pseudo/systrace@0:systrace" },
};

static void
links(void)
{
	struct stat st;
	size_t i;

	if (mount("swap", "/dev", MS_DATA | MS_OVERLAY, "tmpfs", NULL, 0,
	    NULL, 0) != 0)
		say("init: tmpfs on /dev: %s\n", strerror(errno));
	(void) mkdir("/dev/fd", 0755);
	(void) mkdir("/dev/dtrace", 0755);
	(void) mkdir("/dev/dtrace/provider", 0755);
	for (i = 0; i < sizeof (devs) / sizeof (devs[0]); i++) {
		if (stat(devs[i][1], &st) != 0 || stat(devs[i][0], &st) == 0)
			continue;
		if (symlink(devs[i][1], devs[i][0]) != 0)
			say("init: %s: %s\n", devs[i][0], strerror(errno));
	}
}

/* Mounted only when the kernel did not already do it at boot. */
static void
fs(const char *type, const char *dir)
{
	struct stat a, b;

	if (stat(dir, &a) != 0 || stat("/", &b) != 0)
		return;
	if (a.st_dev != b.st_dev)
		return;
	if (mount(type, dir, MS_DATA, type, NULL, 0, NULL, 0) != 0)
		say("init: mount %s on %s: %s\n", type, dir, strerror(errno));
}

int
main(int argc, char **argv)
{
	const char *script = argc > 1 && argv[1][0] == '/' ? argv[1] : "/etc/rc";
	char *const av[] = { "sh", (char *)script, NULL };
	int fd, i, st = 0;
	pid_t pid, w;

	(void) signal(SIGHUP, SIG_IGN);
	for (i = 0, fd = -1; fd < 0 && cons[i] != NULL; i++)
		fd = open(cons[i], O_RDWR | O_NOCTTY);
	while (fd >= 0 && fd < 2)
		fd = dup(fd);
	if (fd > 2)
		(void) close(fd);
	(void) umask(022);
	(void) chdir("/");
	say("init: pid %d\n", (int)getpid());
	links();
	fs("proc", "/proc");
	fs("objfs", "/system/object");
	fs("tmpfs", "/tmp");
	fs("fd", "/dev/fd");

	if ((pid = fork()) == 0) {
		(void) setsid();
		(void) execve("/sbin/sh", av, env);
		say("init: /sbin/sh: %s\n", strerror(errno));
		_exit(127);
	}
	if (pid < 0) {
		say("init: fork: %s\n", strerror(errno));
	} else {
		do {
			w = waitpid(-1, &st, 0);
		} while (w != pid && !(w < 0 && errno == ECHILD));
		say("init: %s ended, status 0x%x\n", script, st);
	}
	halt();
	return (0);
}

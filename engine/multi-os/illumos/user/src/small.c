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
 * Two small commands of our own, chosen by the name they are run under:
 *
 *	uadmin cmd fcn			uadmin(2), as the gate's uadmin(8) but
 *					without audit records (needs libbsm)
 *	mount -F type special dir	mount(2) directly; the gate's mount(8)
 *					runs a helper per file system
 */
#include <sys/types.h>
#include <sys/mount.h>
#include <sys/uadmin.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

int
main(int argc, char **argv)
{
	const char *n = strrchr(argv[0], '/');
	char opts[MAX_MNTOPT_STR] = "";

	n = n != NULL ? n + 1 : argv[0];
	if (strcmp(n, "uadmin") == 0 && argc >= 3) {
		sync();
		if (uadmin(atoi(argv[1]), atoi(argv[2]), (uintptr_t)0) == 0)
			return (0);
	} else if (strcmp(n, "mount") == 0 && argc == 5 &&
	    strcmp(argv[1], "-F") == 0) {
		if (mount(argv[3], argv[4], MS_OPTIONSTR, argv[2], NULL, 0,
		    opts, sizeof (opts)) == 0)
			return (0);
	} else {
		(void) fprintf(stderr, "usage: uadmin cmd fcn\n"
		    "       mount -F type special dir\n");
		return (2);
	}
	(void) fprintf(stderr, "%s: %s\n", n, strerror(errno));
	return (1);
}

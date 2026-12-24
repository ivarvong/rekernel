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
/* Stand-in for libcurses' curses.h: ls uses it only to look up colors. */
#ifndef _SHIM_CURSES_H
#define	_SHIM_CURSES_H
#include <stdio.h>
#include <sys/types.h>
#define	ERR	(-1)
#define	OK	0
#endif

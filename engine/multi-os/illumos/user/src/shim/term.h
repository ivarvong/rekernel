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
/* Stand-in for libcurses' term.h; see small_stubs.c for the functions. */
#ifndef _SHIM_TERM_H
#define	_SHIM_TERM_H
extern int setupterm(char *, int, int *);
extern int tigetnum(const char *);
extern char *tigetstr(const char *);
extern char *tparm(const char *, ...);
extern int putp(const char *);
extern int tputs(const char *, int, int (*)(char));
#endif

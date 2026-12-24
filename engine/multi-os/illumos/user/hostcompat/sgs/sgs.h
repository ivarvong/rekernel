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
/* host stand-in for cmd/sgs/include/sgs.h, enough for sgsmsg, lex and yacc */
#ifndef _HC_SGS_H
#define _HC_SGS_H
#include <hostcompat.h>
#include <alloca.h>
#include <stddef.h>
#define SGSOFFSETOF(s, m) offsetof(s, m)
#define SGU_PKG "Software Generation Utilities"
#define SGU_REL "(built on Linux)"
#define S_MASK(n) ((n) - 1)
#define S_ROUND(l, n) (((l) + ((n) - 1)) & ~((n) - 1))
typedef unsigned int Word;
typedef unsigned long Xword;
typedef enum { ERR_NONE, ERR_WARNING_NF, ERR_WARNING, ERR_GUIDANCE, ERR_FATAL } Error;
extern unsigned int findprime(unsigned int);
#endif

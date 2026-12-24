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
/* host stand-in for sys/debug.h of illumos (CDDL project file) */
#ifndef _HC_DEBUG_H
#define _HC_DEBUG_H
#include <assert.h>
#define ASSERT(x) ((void)0)
#define ASSERT3S(a,b,c) ((void)0)
#define ASSERT3U(a,b,c) ((void)0)
#define ASSERT3P(a,b,c) ((void)0)
#define VERIFY(x) ((void)(x))
#define VERIFY3U(a,b,c) ((void)0)
#define ASSERT0(x) ((void)0)
#define CTASSERT(x)
#endif

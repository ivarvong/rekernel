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
#ifndef _HC_CTF_DEBUG_H
#define _HC_CTF_DEBUG_H
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#define VERIFY(x) ((void)((x) || (fprintf(stderr, "%s:%d: %s\n", __FILE__, __LINE__, #x), abort(), 0)))
#define VERIFY3S(a, o, b) VERIFY((long)(a) o (long)(b))
#define VERIFY3U(a, o, b) VERIFY((unsigned long)(a) o (unsigned long)(b))
#define VERIFY3P(a, o, b) VERIFY((void *)(a) o (void *)(b))
#define VERIFY0(a) VERIFY((a) == 0)
#define ASSERT(x) VERIFY(x)
#define ASSERT3S VERIFY3S
#define ASSERT3U VERIFY3U
#define ASSERT3P VERIFY3P
#define ASSERT0 VERIFY0
#define EQUIV(a, b) (!!(a) == !!(b))
#define IMPLY(a, b) (!(a) || (b))
#define CTASSERT(x) _Static_assert(x, #x)
#endif

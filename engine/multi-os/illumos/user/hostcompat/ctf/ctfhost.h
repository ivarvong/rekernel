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
/* included first by every file of the host CTF tools */
#ifndef _HC_CTFHOST_H
#define _HC_CTFHOST_H
#include <hostcompat.h>
#include <sys/sysmacros.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <sys/isa_defs.h>
#include <errno.h>
#include <pthread.h>
typedef longlong_t offset_t;
typedef unsigned long long diskaddr_t;
typedef struct { unsigned int fill[2]; } hc_unused_t;
#define _LONGLONG_TYPE
#define _INT64_TYPE
#define ARRAY_SIZE(x) (sizeof (x) / sizeof ((x)[0]))
static inline int assfail(const char *a, const char *f, int l) { fprintf(stderr, "%s:%d: %s\n", f, l, a); abort(); }
#define P2ROUNDUP(x, a) (-(-(x) & -(a)))
#define P2ALIGN(x, a) ((x) & -(a))
#define P2PHASE(x, a) ((x) & ((a) - 1))
#define IS_P2ALIGNED(v, a) ((((uintptr_t)(v)) & ((uintptr_t)(a) - 1)) == 0)
#ifndef MIN
#define MIN(a, b) ((a) < (b) ? (a) : (b))
#define MAX(a, b) ((a) > (b) ? (a) : (b))
#endif
#define __UNCONST(a) ((void *)(unsigned long)(const void *)(a))
#define ERRC(x)
#define _RESTRICT_KYWD
#undef TRUE
#undef FALSE
#ifndef PAGESIZE
#define PAGESIZE 4096
#endif
#endif

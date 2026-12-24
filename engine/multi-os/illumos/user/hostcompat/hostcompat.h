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
/* Names the illumos build tools expect, for building them on Linux. */
#ifndef _HOSTCOMPAT_H
#define _HOSTCOMPAT_H
#include <sys/types.h>
#include <sys/param.h>
#include <stdint.h>
#include <stdio.h>
#include <assert.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <unistd.h>
#include <libintl.h>
#include <limits.h>
typedef unsigned char uchar_t;
typedef unsigned short ushort_t;
typedef unsigned int uint_t;
typedef unsigned long ulong_t;
typedef long long longlong_t;
typedef unsigned long long u_longlong_t;
typedef enum { B_FALSE, B_TRUE } boolean_t;
#ifndef __maybe_unused
#define __maybe_unused __attribute__((unused))
#endif
#ifndef __NORETURN
#define __NORETURN __attribute__((noreturn))
#endif
#ifndef TRUE
#define TRUE 1
#define FALSE 0
#endif
#define NOTE(s)
#define _NOTE(s)
#endif

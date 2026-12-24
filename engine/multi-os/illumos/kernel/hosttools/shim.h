/* SPDX-License-Identifier: MIT */
/* What vtfontcvt.c expects from illumos headers, for a Linux host. */
#include <sys/cdefs.h>
#include <sys/queue.h>
#include <endian.h>
#define __unused __attribute__((unused))
#define __DECONST(t, x) ((t)(uintptr_t)(const void *)(x))
#include <stdint.h>
#include <stdlib.h>
#define __nonstring
#ifndef TAILQ_FOREACH_SAFE
#define TAILQ_FOREACH_SAFE(v, h, f, t) for ((v) = TAILQ_FIRST(h); (v) && ((t) = TAILQ_NEXT(v, f), 1); (v) = (t))
#endif

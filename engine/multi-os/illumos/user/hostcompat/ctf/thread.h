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
#ifndef _HC_THREAD_H
#define _HC_THREAD_H
#include <synch.h>
#define THR_BOUND 0
#define thr_create(base, size, fn, arg, fl, idp) pthread_create((idp), NULL, (fn), (arg))
#define thr_join(t, d, s) pthread_join((t), (s))
typedef pthread_key_t thread_key_t;
#define THR_ONCE_KEY ((pthread_key_t)-1)
#define thr_keycreate_once(k, d) (*(k) == THR_ONCE_KEY ? pthread_key_create((k), (d)) : 0)
#define thr_setspecific(k, v) pthread_setspecific((k), (v))
#define thr_main() 0
#define thr_self() pthread_self()
#endif

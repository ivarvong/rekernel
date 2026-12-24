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
/* illumos threads on top of pthreads, enough for libctf and mergeq */
#ifndef _HC_SYNCH_H
#define _HC_SYNCH_H
#include <pthread.h>
#include <assert.h>
typedef pthread_mutex_t mutex_t;
typedef pthread_cond_t cond_t;
typedef pthread_t thread_t;
typedef pthread_rwlock_t rwlock_t;
#define DEFAULTRWLOCK PTHREAD_RWLOCK_INITIALIZER
#define rwlock_init(l, t, a) pthread_rwlock_init((l), NULL)
#define rwlock_destroy(l) pthread_rwlock_destroy(l)
#define RW_LOCK_HELD(l) 1
#define RW_READ_HELD(l) 1
#define RW_WRITE_HELD(l) 1
#define rw_rdlock(l) pthread_rwlock_rdlock(l)
#define rw_wrlock(l) pthread_rwlock_wrlock(l)
#define rw_unlock(l) pthread_rwlock_unlock(l)
#define rw_tryrdlock(l) pthread_rwlock_tryrdlock(l)
#define rw_trywrlock(l) pthread_rwlock_trywrlock(l)
#define USYNC_THREAD 0
#define LOCK_ERRORCHECK 0
#define DEFAULTMUTEX PTHREAD_MUTEX_INITIALIZER
#define ERRORCHECKMUTEX PTHREAD_MUTEX_INITIALIZER
#define DEFAULTCV PTHREAD_COND_INITIALIZER
#define mutex_init(m, t, a) pthread_mutex_init((m), NULL)
#define mutex_destroy(m) pthread_mutex_destroy(m)
#define mutex_lock(m) pthread_mutex_lock(m)
#define mutex_unlock(m) pthread_mutex_unlock(m)
#define mutex_enter(m) ((void) pthread_mutex_lock(m))
#define mutex_exit(m) ((void) pthread_mutex_unlock(m))
#define cond_init(c, t, a) pthread_cond_init((c), NULL)
#define cond_destroy(c) pthread_cond_destroy(c)
#define cond_wait(c, m) pthread_cond_wait((c), (m))
#define cond_signal(c) pthread_cond_signal(c)
#define cond_broadcast(c) pthread_cond_broadcast(c)
#define MUTEX_HELD(m) 1
#endif

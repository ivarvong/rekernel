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

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#include <unistd.h>
#include <pthread.h>
#include <sys/utsname.h>

static __thread int tls_var = 42;
static pthread_key_t key;

static void *
thr(void *arg)
{
	tls_var += 1;
	(void) pthread_setspecific(key, &tls_var);
	return ((void *)(long)(tls_var + (int)(long)arg));
}

/* A dynamically linked program that uses stdio, malloc, TLS and threads. */
int
main(int argc, char **argv, char **envp)
{
	struct utsname u;
	pthread_t t;
	void *r = NULL;
	char *p = malloc(100000);
	int i, n = 0, e;

	for (i = 0; envp[i] != NULL; i++)
		n++;
	(void) memset(p, 1, 100000);
	(void) uname(&u);
	(void) printf("hello: argc %d, argv[0] %s, %d environment strings\n",
	    argc, argv[0], n);
	(void) printf("hello: %s %s %s %s\n", u.sysname, u.release, u.version,
	    u.machine);
	(void) printf("hello: printf %.3f %Lg %s\n", 3.14159, 2.5L,
	    strerror(ENOENT));
	(void) pthread_key_create(&key, NULL);
	e = pthread_create(&t, NULL, thr, (void *)7);
	if (e == 0)
		e = pthread_join(t, &r);
	(void) printf("hello: thread %s, result %ld (expect 50), "
	    "own tls %d (expect 42)\n", e ? strerror(e) : "ok", (long)r,
	    tls_var);
	free(p);
	return (0);
}

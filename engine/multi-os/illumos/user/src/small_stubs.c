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

/*
 * Stubs for what ls takes from libsec (access control lists), libidmap and
 * libcurses.  With them "ls -l" shows no ACL marker and there are no colors.
 */
#include <sys/types.h>
#include <sys/acl.h>
#include <stddef.h>

int
acl_get(const char *path, int flag, acl_t **aclp)
{
	*aclp = NULL;
	return (0);
}

void acl_free(acl_t *a) { }
int acl_type(acl_t *a) { return (-1); }
int acl_cnt(acl_t *a) { return (0); }
int acl_flags(acl_t *a) { return (0); }
void *acl_data(acl_t *a) { return (NULL); }
void acl_printacl2(acl_t *a, int cols, int flags) { }
char *acl_strerror(int e) { return ("access control lists are not built"); }
int sid_string_by_id(uid_t id, boolean_t user, char **sid, boolean_t nr)
	{ return (-1); }

int setupterm(char *t, int fd, int *err) { if (err) *err = 0; return (-1); }
char *tigetstr(const char *n) { return (NULL); }
char *tparm(const char *s, ...) { return (NULL); }
int putp(const char *s) { return (-1); }

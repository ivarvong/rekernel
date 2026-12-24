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
/* host stand-in for widec.h of illumos */
#ifndef _HC_WIDEC_H
#define _HC_WIDEC_H
#include <wchar.h>
#include <wctype.h>
#include <locale.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#define watoi(s) ((int)wcstol((s), NULL, 10))
#define wcsetno(c) (0)	/* code set 0: ASCII sources only */
#define wslen wcslen
#define wscpy wcscpy
#define wscmp wcscmp
#define wscat wcscat
#define wsncpy wcsncpy
#define wsncmp wcsncmp
/* illumos: narrow format, wide result */
static inline int
wsprintf(wchar_t *buf, const char *fmt, ...)
{
	char tmp[8192];
	va_list ap;

	va_start(ap, fmt);
	(void) vsnprintf(tmp, sizeof (tmp), fmt, ap);
	va_end(ap);
	return ((int)mbstowcs(buf, tmp, sizeof (tmp)));
}
#endif

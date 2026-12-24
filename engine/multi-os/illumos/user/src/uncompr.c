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
 * uncompress(), which libctf looks up in libz.so.1.  The gate's copy of zlib
 * (usr/src/contrib/zlib) has the inflate and deflate cores, but not this
 * convenience function, so this is our own small version on top of inflate().
 */
#include "zutil.h"

int
uncompress(unsigned char *dst, unsigned long *dstlen,
    const unsigned char *src, unsigned long srclen)
{
	z_stream zs;
	int err;

	zs.next_in = (z_const unsigned char *)src;
	zs.avail_in = (uInt)srclen;
	zs.next_out = dst;
	zs.avail_out = (uInt)*dstlen;
	zs.zalloc = Z_NULL;
	zs.zfree = Z_NULL;
	zs.opaque = Z_NULL;

	if (zs.avail_in != srclen || zs.avail_out != *dstlen)
		return (Z_BUF_ERROR);
	if ((err = inflateInit(&zs)) != Z_OK)
		return (err);
	err = inflate(&zs, Z_FINISH);
	*dstlen = zs.total_out;
	(void) inflateEnd(&zs);
	if (err == Z_STREAM_END)
		return (Z_OK);
	return (err == Z_OK ? Z_BUF_ERROR : err);
}

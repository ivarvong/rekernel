/* SPDX-License-Identifier: CDDL-1.0 */
/* z_uncompress() and z_strerror() come from libctf itself */
#include <zlib.h>
extern int z_uncompress(void *, size_t *, const void *, size_t);
extern const char *z_strerror(int);

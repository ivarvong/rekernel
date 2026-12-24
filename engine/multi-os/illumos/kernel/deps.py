#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""deps.py OUT: modules that built modules name as needed, and that aren't there."""
import os, struct, sys
r = sys.argv[1] + '/root'; have = {}; need = {}
for d, _, fs in os.walk(r):
    for f in fs:
        p = os.path.join(d, f); b = open(p, 'rb').read()
        if b[:4] != b'\x7fELF': continue
        rel = os.path.relpath(p, r).replace('/aarch64/', '/'); k = '/'.join(rel.split('/')[rel.split('/').index('kernel') + 1:]) if 'kernel' in rel.split('/') else rel
        have[k] = rel; off, n = struct.unpack_from('<Q', b, 40)[0], struct.unpack_from('<H', b, 60)[0]
        sh = [struct.unpack_from('<IIQQQQIIQQ', b, off + 64 * i) for i in range(n)]
        for s in sh:
            if s[1] == 6 and b[16] == 1:
                st = sh[s[6]]
                for i in range(s[5] // 16):
                    t, v = struct.unpack_from('<QQ', b, s[4] + 16 * i)
                    if t == 1: x = b[st[4] + v:b.index(b'\0', st[4] + v)].decode(); need.setdefault(x, []).append(k)
for x in sorted(need):
    if x not in have: print(x, '<-', ' '.join(need[x][:6]))

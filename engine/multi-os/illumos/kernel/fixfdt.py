#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""The changes loader64.efi makes to a device tree (boot/efi/libfdtutil/fixup.c): /chosen, /options and /alias exist, and
every node has a phandle.  Existing phandles stay.  fixfdt.py in.dtb out.dtb [MiB of memory]; or fix(bytes, ram base, ram size)."""
import struct, sys
def parse(b):
    magic, tot, so, st, rsv, ver, lc, cpu, ss, sz = struct.unpack_from('>10I', b); assert magic == 0xd00dfeed
    p = so; stack = []; root = None
    while True:
        t = struct.unpack_from('>I', b, p)[0]; p += 4
        if t == 1:
            e = b.index(b'\0', p); node = (b[p:e], [], []); p = (e + 4) & ~3
            if stack: stack[-1][2].append(node)
            else: root = node
            stack.append(node)
        elif t == 2: stack.pop()
        elif t == 3:
            l, n = struct.unpack_from('>II', b, p); p += 8; k = b[st + n:b.index(b'\0', st + n)]; stack[-1][1].append([k, b[p:p + l]]); p = (p + l + 3) & ~3
        elif t == 9: return root, cpu
def emit(root, cpu):
    strs = bytearray(); so = {}; out = bytearray()
    def node(n):
        nonlocal out
        out += struct.pack('>I', 1) + n[0] + b'\0'; out += bytes(-len(out) % 4)
        for k, v in n[1]:
            if k not in so: so[k] = len(strs); strs.extend(k + b'\0')
            out += struct.pack('>III', 3, len(v), so[k]) + v; out += bytes(-len(out) % 4)
        for c in n[2]: node(c)
        out += struct.pack('>I', 2)
    node(root); out += struct.pack('>I', 9)
    return struct.pack('>10I', 0xd00dfeed, 56 + len(out) + len(strs), 56, 56 + len(out), 40, 17, 16, cpu, len(strs), len(out)) + bytes(16) + bytes(out) + bytes(strs)
def fix(b, base=None, size=None, drop=()):
    root, cpu = parse(b)
    root[2][:] = [c for c in root[2] if not any(c[0].startswith(d.encode()) for d in drop)]
    for n in (b'chosen', b'options', b'alias'):
        if not any(c[0] == n for c in root[2]): root[2].insert(0, (n, [], []))
    nodes = []
    def walk(n):
        nodes.append(n)
        for c in n[2]: walk(c)
    walk(root); used = [struct.unpack('>I', v)[0] for n in nodes for k, v in n[1] if k == b'phandle']; nxt = max(used, default=0) + 1
    for n in nodes:
        if not any(k == b'phandle' for k, v in n[1]): n[1].append([b'phandle', struct.pack('>I', nxt)]); nxt += 1
        if size and n[0].startswith(b'memory@'):
            for q in n[1]:
                if q[0] == b'reg': q[1] = struct.pack('>QQ', base, size)
    return emit(root, cpu)
if __name__ == '__main__':
    open(sys.argv[2], 'wb').write(fix(open(sys.argv[1], 'rb').read(), 0x40000000, int(sys.argv[3]) << 20 if len(sys.argv) > 3 else None))

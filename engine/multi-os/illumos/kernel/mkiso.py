#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""mkiso.py OUT DIR: an ISO 9660 image with Rock Ridge names, modes and links out of a directory. The same directory
always gives the same bytes: owner root, one fixed date, files in order of name.
Two sets of directories share the files: ISO 9660:1999 names (long, lower case) for illumos's kernel, whose root mount never
uses Rock Ridge (hsfs_mountroot passes flag 1, HSFSMNT_NORRIP), and Rock Ridge ones for the boot-time reader and everyone else."""
import os, stat, struct, sys
out, top = sys.argv[1:3]; S = 2048; DATE = bytes([126, 12, 24, 0, 0, 0, 0])
b16 = lambda v: struct.pack('<H', v) + struct.pack('>H', v); b32 = lambda v: struct.pack('<I', v) + struct.pack('>I', v)
class N: pass
def scan(path, name, parent):
    n = N(); st = os.lstat(path); n.path, n.name, n.mode, n.kids, n.lba, n.size, n.link = path, name, st.st_mode, [], 0, 0, None; n.parent = parent or n
    if stat.S_ISDIR(st.st_mode): n.mode = stat.S_IFDIR | 0o755; n.kids = [scan(os.path.join(path, f), f, n) for f in sorted(os.listdir(path))]
    elif stat.S_ISLNK(st.st_mode): n.link = os.readlink(path); n.mode = stat.S_IFLNK | 0o777
    else: n.size = st.st_size; n.mode = stat.S_IFREG | (0o755 if st.st_mode & 0o100 else 0o644)
    return n
root = scan(top, '', None); dirs = []; q = [root]
while q: d = q.pop(0); dirs.append(d); q += [k for k in d.kids if stat.S_ISDIR(k.mode)]
def susp(n, what):
    r = b''
    if what == '.' and n is root: r += b'SP\x07\x01\xbe\xef\x00' + b'ER' + bytes([18, 1, 10, 0, 0, 1]) + b'RRIP_1991A'
    m = n.parent if what == '..' else n; nl = 2 + sum(stat.S_ISDIR(k.mode) for k in m.kids) if stat.S_ISDIR(m.mode) else 1
    r += b'PX\x24\x01' + b32(m.mode) + b32(nl) + b32(0) + b32(0) + b'TF' + bytes([5 + 21, 1, 0x0e]) + DATE * 3
    if what not in ('.', '..'):
        r += b'NM' + bytes([5 + len(n.name), 1, 0]) + n.name.encode()
        if n.link is not None:
            c = b''.join({'': b'\x08\0', '.': b'\x02\0', '..': b'\x04\0'}.get(x, bytes([0, len(x)]) + x.encode()) for i, x in enumerate(n.link.split('/')) if x or i == 0)
            r += b'SL' + bytes([5 + len(c), 1, 0]) + c
    return r
def record(n, what, ident, v2):
    m = n.parent if what == '..' else n; size = m.dsize[v2] if stat.S_ISDIR(m.mode) else m.size
    su = b'' if v2 else susp(n, what); r = b32(m.dlba[v2] if stat.S_ISDIR(m.mode) else m.lba) + b32(size) + DATE + bytes([2 if stat.S_ISDIR(m.mode) else 0, 0, 0]) + b16(1) + bytes([len(ident)]) + ident
    if len(ident) % 2 == 0: r += b'\0'
    r += su; r += b'\0' * (len(r) % 2 == 1)
    if len(r) + 2 > 255: raise SystemExit('name too long: ' + n.path)
    return bytes([len(r) + 2, 0]) + r
def ident(d, i, k, v2):
    if v2: return k.name.encode()
    return b'%08X' % i if stat.S_ISDIR(k.mode) else b'%08X.;1' % i      # plain names only have to be unique and in order
def contents(d, v2):
    o = record(d, '.', b'\0', v2) + record(d, '..', b'\1', v2)
    for i, k in enumerate(d.kids):
        r = record(k, '', ident(d, i, k, v2), v2)
        if S - len(o) % S < len(r): o += bytes(-len(o) % S)
        o += r
    return o + bytes(-len(o) % S)
for d in dirs: d.dsize = [0, 0]; d.dlba = [0, 0]
for d in dirs: d.dsize = [len(contents(d, v)) for v in (0, 1)]
def path_table(e, v2):
    o = b''; num = {id(d): i + 1 for i, d in enumerate(dirs)}
    for d in dirs:
        i = b'\0' if d is root else ident(d.parent, d.parent.kids.index(d), d, v2); o += bytes([len(i), 0]) + struct.pack(e + 'IH', d.dlba[v2], num[id(d.parent)]) + i + b'\0' * (len(i) % 2)
    return o
pos = 19; pt = []
for v in (0, 1):
    psz = len(path_table('<', v)); lt = pos; pos += (psz + S - 1) // S; mt = pos; pos += (psz + S - 1) // S; pt.append((psz, lt, mt))
for v in (0, 1):
    for d in dirs: d.dlba[v] = pos; pos += d.dsize[v] // S
files = [k for d in dirs for k in d.kids if stat.S_ISREG(k.mode)]
seen = {}
for f in files:
    st = os.stat(f.path); key = (st.st_dev, st.st_ino)       # one copy for a file with two names
    if key in seen and st.st_nlink > 1: f.lba = seen[key]; continue
    seen[key] = f.lba = pos; pos += (f.size + S - 1) // S
pad = lambda s, n: s.encode().ljust(n, b' '); dt = b'2026122400000000' + b'\0'; no = b'0' * 16 + b'\0'
def descriptor(v2):
    psz, lt, mt = pt[v2]; rootrec = bytes([34, 0]) + b32(root.dlba[v2]) + b32(root.dsize[v2]) + DATE + bytes([2, 0, 0]) + b16(1) + b'\1\0'
    d = (b'\2CD001\2\0' if v2 else b'\1CD001\1\0') + pad('', 32) + pad('ILLUMOS', 32) + bytes(8) + b32(pos) + bytes(32) + b16(1) + b16(1) + b16(S) + b32(psz) + struct.pack('<II', lt, 0) + struct.pack('>II', mt, 0) + rootrec
    return (d + pad('', 128) * 4 + pad('', 37) * 3 + dt + dt + no + no + (b'\2\0' if v2 else b'\1\0')).ljust(S, b'\0')
with open(out, 'wb') as f:
    def at(lba, b): f.seek(lba * S); f.write(b)
    at(18, (b'\xffCD001\1').ljust(S, b'\0'))
    for v in (0, 1):
        at(16 + v, descriptor(v)); at(pt[v][1], path_table('<', v)); at(pt[v][2], path_table('>', v))
        for d in dirs: at(d.dlba[v], contents(d, v))
    for k in files: at(k.lba, open(k.path, 'rb').read())
    f.truncate(pos * S)
print(f'{out}: {pos * S} bytes, {len(files)} files, {len(dirs)} directories')

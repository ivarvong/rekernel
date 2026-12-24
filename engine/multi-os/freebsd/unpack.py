#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""FreeBSD's published archives (base.txz, kernel.txz) into ROOT with a METALOG as installworld writes one.
  unpack.py ROOT DIR"""
import hashlib, os, sys, tarfile
root, d = sys.argv[1], sys.argv[2]; os.makedirs(root); log = open(root + "/METALOG", "w")
NAMES = ("base.txz", "kernel.txz") # checked by setup.sh
for name in NAMES:
    f = f'{d}/{name}'; got = hashlib.sha256(open(f, "rb").read()).hexdigest()
    with tarfile.open(f) as t:
        first = {}
        for m in t:
            n = os.path.normpath(m.name); assert not n.startswith(('/', '..')), n; p = f'{root}/{n}'; own = f'uname={m.uname or "root"} gname={m.gname or "wheel"} mode={m.mode:04o}'; q = './' + n.replace(' ', '\\040')
            if n == '.': continue
            os.makedirs(os.path.dirname(p), exist_ok=True)
            if m.isdir(): os.makedirs(p, exist_ok=True); log.write(f'{q} type=dir {own}\n')
            elif m.issym(): os.symlink(m.linkname, p); log.write(f'{q} type=link {own} link={m.linkname}\n')
            elif m.islnk(): os.link(f'{root}/{os.path.normpath(m.linkname)}', p); log.write(f'{q} type=file {first[os.path.normpath(m.linkname)]}\n')
            elif m.isfile(): open(p, 'wb').write(t.extractfile(m).read()); first[n] = own; log.write(f'{q} type=file {own}\n')
    print(name, got)

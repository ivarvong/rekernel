#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Split cases into open ones and sealed ones, by the hash of the name: split.py FROM... OPEN SEALED. Prints counts only."""
import collections, hashlib, os, shutil, sys
*froms, open_, sealed = sys.argv[1:]
n = collections.Counter()
for d in froms:
    for c in sorted(os.listdir(d)):
        to = "sealed" if hashlib.sha256(("rekernel cobol 1 " + c).encode()).digest()[0] & 1 else "open"
        shutil.copytree(os.path.join(d, c), os.path.join(sealed if to == "sealed" else open_, c))
        n[to] += 1; n[c.split("-")[0], to] += 1
for k, v in sorted(n.items(), key=str): print(k, v)

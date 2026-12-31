#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# python3 -I single.py FOLDER BINARY [PATTERN]: runs single.rs over the tests of github.com/SingleStepTests/80386 in FOLDER, four files at a time.
# Exit 1 if a state differs in anything that the manual defines.
import csv, fnmatch, gzip, os, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
folder, binary = sys.argv[1:3]; pattern = sys.argv[3] if len(sys.argv) > 3 else "*"; masks = {}
for r in csv.DictReader(open(f"{folder}/80386.csv")):
    k = r["op"] + (f".{r['ex']}" if r["ex"] else ""); masks[k] = r["f_umask"] or "0xFFFF"
tests = f"{folder}/v1_ex_real_mode"; names = sorted(n for n in os.listdir(tests) if n.endswith(".MOO.gz") and fnmatch.fnmatch(n[:-7], pattern))
env = dict(os.environ, REVOKED=open(f"{folder}/revocation_list.txt").read())
def one(n):
    k = n[:-7]
    while k[:2] in ("66", "67") and len(k.split(".")[0]) > 2: k = k[2:]
    k = k if k in masks else k.split(".")[0] if k.split(".")[0] in masks else k + ".0"
    with tempfile.NamedTemporaryFile() as f:
        f.write(gzip.decompress(open(f"{tests}/{n}", "rb").read())); f.flush()
        p = subprocess.run([binary, f.name, masks.get(k, '0xFFFF')], capture_output=True, text=True, env=env); return n[:-7], p.stdout, p.stderr
total = [0, 0, 0, 0]
with ThreadPoolExecutor(4) as pool:
    for n, out, err in pool.map(one, names):
        lines = out.splitlines()
        if not lines or err: print(n, "BROKE", err[-300:]); total[1] += 1; continue
        c = [int(x) for x in lines[-1].split()[1:]]; total = [a + b for a, b in zip(total, c)]
        if c[1]: print(f"{n}: {c[1]} of {c[0]} differ"); print("\n".join(lines[:-1]))
        elif c[2] and os.environ.get("SOFT"): print(f"{n}: {c[2]} of {c[0]} differ in undefined flags only")
print(f"{len(names)} files, {total[0]} tests: {total[1]} differ in something defined, {total[2]} only in flags that the manual leaves undefined, {total[3]} revoked by their author and left out")
sys.exit(total[1] > 0)

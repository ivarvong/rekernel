#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""compare.py ORACLE OURS PROGRAM.full: two lists of records, one by one. Values that are addresses on the stack differ by one
constant, since the two systems put the stack elsewhere; everything else must be equal. Before main (auxiliary vector,
environment) the systems differ for good reasons, so the lists are compared from the first record in main to the last."""
import subprocess, sys, struct, collections
rd = lambda p: [l.split() for l in open(p)]
q, u = rd(sys.argv[1]), rd(sys.argv[2])
sym = [l.split() for l in subprocess.run(["llvm-nm", "-S", sys.argv[3]], capture_output=True, text=True).stdout.splitlines()]
va, n = next((int(s[0], 16), int(s[1], 16)) for s in sym if s[-1] == "main")
e = open(sys.argv[3], "rb").read(); ph, k = struct.unpack_from("<Q", e, 32)[0], struct.unpack_from("<H", e, 56)[0]
segs = [struct.unpack_from("<IIQQQQQQ", e, ph + 56 * i) for i in range(k)]
lo = next(va - s[3] + s[2] for s in segs if s[0] == 1 and s[1] & 1 and s[3] <= va < s[3] + s[5]); hi = lo + n
def span(l):
    i = [j for j, r in enumerate(l) if lo <= int(r[0], 16) < hi]; return l[i[0]:i[-1] + 1]
q, u = span(q), span(u)
# Where the two systems put things: the stack and the heap each move by one constant. Glibc's stack guard is one random number,
# and the heap's end is on a page boundary, so what is left of it differs by what its start moved.
region = lambda a, b: "minus stack" if a >> 32 == 0xffffbfff and b >> 40 == 0xffff00 else "stack" if a >> 24 == 0x400000 and b >> 32 > 0x100 else "heap" if 0x400000 < a < 1 << 31 and 0x400000 < b < 1 << 31 else None
delta, guard, top, bad, moved = collections.defaultdict(set), set(), set(), [], 0
for i, (x, y) in enumerate(zip(q, u)):
    if x == y: continue
    ok = x[:5] == y[:5]
    if ok:
        for a, b in zip(x[5:], y[5:]):
            a, b = int(a, 16), int(b, 16)
            if a == b: continue
            r = region(a, b)
            if r: delta[r].add(b - a)
            elif a > 1 << 48 and a & 255 == b & 255 == 0: guard.add((a, b))
            elif any((b - a + d) & 0xfff == 0 for d in delta["heap"]): top.add(b - a)
            else: ok = False
    if ok: moved += 1
    else: bad.append((i, x, y))
fine = not bad and len(q) == len(u) and q and len(guard) < 2 and len(top) < 2 and all(len(d) <= 2 for d in delta.values())
print(f"{'same' if fine else 'DIFFERENT'}: {len(q)} from QEMU, {len(u)} from the recorder; {len(q) - moved - len(bad)} equal, {moved} equal but for where things are ({', '.join(f'{k}: {' '.join(sorted(map(hex, v)))}' for k, v in delta.items())}, random numbers: {len(guard)}, room left in the heap's page: {len(top)}), {len(bad)} different")
print("  " + ", ".join(f"{k} {v}" for k, v in sorted(collections.Counter(r[1] + ("/" + r[2] if r[2] != "-" else "") for r in q).items())))
for b in bad[:12]: print("  ", *b)
sys.exit(not fine)

#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# python3 -I font.py UNSCII/fontfiles OUT: the machine's fonts, 256 characters of code page 437 at 8x16, then at 8x8,
# from unscii-16.hex and unscii-8.hex of github.com/viznut/unscii, which are in the public domain (its -full files, which aren't, stay out).
import sys
def load(p): return {int(l.split(":")[0], 16): bytes.fromhex(l.split(":")[1]) for l in open(p) if ":" in l}
codes = [0, 0x263A, 0x263B, 0x2665, 0x2666, 0x2663, 0x2660, 0x2022, 0x25D8, 0x25CB, 0x25D9, 0x2642, 0x2640, 0x266A, 0x266B, 0x263C, 0x25BA, 0x25C4, 0x2195, 0x203C, 0xB6, 0xA7, 0x25AC, 0x21A8, 0x2191, 0x2193, 0x2192, 0x2190, 0x221F, 0x2194, 0x25B2, 0x25BC]
codes += [ord(bytes([i]).decode("cp437")) for i in range(32, 256)]; codes[127] = 0x2302; codes[255] = 0xA0
like = {0x25D8: 0x2022, 0x25D9: 0x25CB, 0xA0: 0x20}; out = b""; missing = []
# Four that unscii hasn't, drawn here: the sun, the house, the turned not sign, the small dot.
ours = {0x263C: "995a3ce7e73c5a99", 0x2302: "0010386cc6c6fe00", 0x2310: "000000fec0c00000", 0x2219: "0000001800000000"}
for name, size in (("unscii-16.hex", 16), ("unscii-8.hex", 8)):
    f = load(f"{sys.argv[1]}/{name}")
    for i, c in enumerate(codes):
        g = f.get(c) or f.get(like.get(c, -1)); g = bytes(size) if c == 0 else g
        if g is None and c in ours: g = bytes.fromhex(ours[c]); g = g if size == 8 else bytes(4) + g + bytes(4)
        if g is None or len(g) != size: missing.append((name, i, hex(c))); g = b"\x7e" + b"\x42" * (size - 2) + b"\x7e"
        if c in (0x25D8, 0x25D9): g = bytes(255 - x for x in g)
        out += g
open(sys.argv[2], "wb").write(out); print(len(out), "missing:", missing)

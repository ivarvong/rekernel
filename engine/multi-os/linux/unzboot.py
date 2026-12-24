# SPDX-License-Identifier: MIT
# unzboot.py vmlinuz Image: takes the kernel out of an EFI zboot file, which holds it compressed.
import struct, sys, zlib, subprocess
d = open(sys.argv[1], "rb").read()
if d[4:8] == b"zimg":
    at, n = struct.unpack("<II", d[8:16]); kind = d[24:56].split(b"\0")[0].decode(); z = d[at:at + n]
    d = zlib.decompress(z, 31) if kind == "gzip" else subprocess.run([{"zstd": "zstd"}[kind], "-dc"], input=z, stdout=subprocess.PIPE).stdout
assert d[56:60] == b"ARM\x64", "not an arm64 Image"
print("text_offset %x image_size %x flags %x" % struct.unpack("<QQQ", d[8:32])); open(sys.argv[2], "wb").write(d)

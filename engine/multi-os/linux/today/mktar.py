# SPDX-License-Identifier: MIT
# mktar.py out.tar FILE.tar.gz|FILE.apk ... : lays archives over each other, by the rules of ../mkroot.py, and writes one plain tar.
# rekernel takes a root as a tar and not as a cpio. Nothing is unpacked on this computer.
import io, sys, tarfile, zlib
def members(data):
    out = b""
    while data[:2] == b"\x1f\x8b":
        z = zlib.decompressobj(31); out += z.decompress(data) + z.flush(); data = z.unused_data
    return out
S = {}
for a in sys.argv[2:]:
    with tarfile.open(fileobj=io.BytesIO(members(open(a, "rb").read())), ignore_zeros=True) as t:
        for m in t:
            n = m.name.lstrip("./").rstrip("/")
            if not n or (a.endswith(".apk") and "/" not in n and n.startswith((".", "PKGINFO"))) or m.name.startswith((".PKGINFO", ".SIGN", ".pre-", ".post-", ".trigger")): continue
            assert ".." not in n.split("/"), n
            kind, body = {tarfile.DIRTYPE: (tarfile.DIRTYPE, b""), tarfile.SYMTYPE: (tarfile.SYMTYPE, m.linkname)}.get(m.type, (tarfile.REGTYPE, None))
            if body is None: body = S[m.linkname.lstrip("./")][4] if m.type == tarfile.LNKTYPE else t.extractfile(m).read()
            S[n] = (kind, m.mode, m.uid, m.gid, body)
with tarfile.open(sys.argv[1], "w", format=tarfile.GNU_FORMAT) as t:
    for n in sorted(S):
        kind, mode, uid, gid, body = S[n]; i = tarfile.TarInfo(n); i.type, i.mode, i.uid, i.gid = kind, mode, uid, gid
        if kind == tarfile.SYMTYPE: i.linkname = body
        if kind == tarfile.REGTYPE: i.size = len(body); t.addfile(i, io.BytesIO(body))
        else: t.addfile(i)
print(len(S), "entries")

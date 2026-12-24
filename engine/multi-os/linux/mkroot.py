# SPDX-License-Identifier: MIT
# mkroot.py out.cpio FILE.tar.gz|FILE.apk ... [path=hostfile ...] [path@mode=hostfile]
# Lays archives over each other and writes an initramfs. Nothing is unpacked on this computer: links,
# owners and modes go from archive to archive. The same inputs give the same bytes.
import io, sys, tarfile, gzip, zlib
S = {}
def members(data):  # an .apk is several gzip streams, each a cut-off tar: signature, control, data
    out = b""
    while data[:2] == b"\x1f\x8b":
        z = zlib.decompressobj(31); out += z.decompress(data) + z.flush(); data = z.unused_data
    return out
for a in sys.argv[2:]:
    if "=" in a:
        p, f = a.split("=", 1); p, _, m = p.partition("@"); S[p.strip("/")] = (0o100000 | int(m or "755", 8), 0, 0, open(f, "rb").read(), 0); continue
    with tarfile.open(fileobj=io.BytesIO(members(open(a, "rb").read())), ignore_zeros=True) as t:
        for m in t:
            n = m.name.lstrip("./").rstrip("/")
            if not n or (a.endswith(".apk") and "/" not in n and n.startswith((".", "PKGINFO"))) or m.name.startswith((".PKGINFO", ".SIGN", ".pre-", ".post-", ".trigger")): continue
            assert ".." not in n.split("/"), n
            kind, body = {tarfile.DIRTYPE: (0o040000, b""), tarfile.SYMTYPE: (0o120000, m.linkname.encode())}.get(m.type, (0o100000, None))
            if body is None: body = S[m.linkname.lstrip("./")][3] if m.type == tarfile.LNKTYPE else t.extractfile(m).read()
            S[n] = (kind | m.mode, m.uid, m.gid, body, 0)
for p in list(S):  # parents that no archive names
    q = p.split("/")[:-1]
    while q: S.setdefault("/".join(q), (0o040755, 0, 0, b"", 0)); q.pop()
S["dev/console"] = (0o020600, 0, 0, b"", (5, 1))
o = bytearray()
def put(n, i, mode, uid, gid, body, dev):
    ma, mi = dev or (0, 0); nb = n.encode() + b"\0"
    o.extend(b"070701" + b"".join(b"%08x" % v for v in (i, mode, uid, gid, 1, 0, len(body), 0, 0, ma, mi, len(nb), 0)) + nb); o.extend(b"\0" * (-len(o) % 4)); o.extend(body); o.extend(b"\0" * (-len(o) % 4))
for i, p in enumerate(sorted(S), 1): put(p, i, *S[p])
put("TRAILER!!!", 0, 0, 0, 0, b"", 0); open(sys.argv[1], "wb").write(o); print(len(S), "entries,", len(o), "bytes")

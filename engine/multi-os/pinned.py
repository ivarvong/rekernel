#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# Fills a folder with the published files that the builds in this folder need, each checked by its SHA-256:
#   python3 -I pinned.py FOLDER linux|bootstrap|freebsd [later]
# Distributions keep the newest build of a package on their servers and drop the one before. When a file has gone, the script tries a second place that
# has the same bytes, then stops and lists what is missing. A copy that somebody saved can go into the folder. With `later` (or LATER=1) it takes a
# stand-in for each such file, and says which: Alpine's release kernel, or the build that is there today. Everything should run, but hashes, counts and
# what a seed does are then others than on our pages.
# It also leaves the kernel's files in FOLDER/kernel. (Only `bootstrap later` needs unsquashfs, from Ubuntu's squashfs-tools.) OFF=word acts as if the addresses with that word were gone.
import gzip, hashlib, io, os, shutil, struct, subprocess, sys, tarfile, urllib.request
A = "https://dl-cdn.alpinelinux.org/alpine/v3.25/"; REL = A + "releases/aarch64/"; PKG = A + "main/aarch64/"; ISO = REL + "alpine-standard-3.25.1-aarch64.iso"
RUST = "https://static.rust-lang.org/dist/"; BSD = "https://download.freebsd.org/releases/arm64/14.5-RELEASE/"
on_iso = lambda n: [PKG + n, ISO + "!apks/aarch64/" + n]
FILES = { # name: (SHA-256, who needs it, addresses). "disk image!path" is a file on that image.
    "alpine-minirootfs-3.25.1-aarch64.tar.gz": ("ec3045bc27d4fdb0a6f4405f7f8a71058477832225c03f853f062e949d442964", "linux bootstrap", [REL + "alpine-minirootfs-3.25.1-aarch64.tar.gz"]),
    "linux-virt-7.3.11-r0.apk": ("4562d3208109d16b778cc01842be2c3372d4b7a9d57c34b410e130fd27ac74ee", "linux bootstrap", [PKG + "linux-virt-7.3.11-r0.apk"]),
    "libcrypto3-3.5.10-r0.apk": ("9f0041b9f4cebf0399316e305523bf36cc68db124c4ccfec9de989c7bf39b4ae", "linux", on_iso("libcrypto3-3.5.10-r0.apk")),
    "libssl3-3.5.10-r0.apk": ("599e7da3c161853553e3c8ab372b8517afdf3465dd1331684b61a34207e74570", "linux", on_iso("libssl3-3.5.10-r0.apk")),
    "libncursesw-6.6_p20261114-r0.apk": ("33a6a5597ced274e2db7de049b19a186444e166b405037646bf69e2280caa170", "linux", on_iso("libncursesw-6.6_p20261114-r0.apk")),
    "ncurses-terminfo-base-6.6_p20261114-r0.apk": ("cd4968a52a48151b77f4b836dfe66e0126f84d8291c7253e2de8df69095cf478", "linux", on_iso("ncurses-terminfo-base-6.6_p20261114-r0.apk")),
    "readline-8.3.3-r1.apk": ("cb6835c250e155df7dc6a183e676a01c7e8858c08119769c167dd64a397e79da", "linux", [PKG + "readline-8.3.3-r1.apk"]),
    "sqlite-3.54.1-r1.apk": ("6b897186deb17eb9be0b5a1999a6c2a411f3bd1d506d928794eb8660bd59874b", "linux", [PKG + "sqlite-3.54.1-r1.apk"]),
    "redis-8.8.1-r0.apk": ("5d3b10311fc730fbc3fb60777c772cd8ff761d40baea7d743512af0f09b95254", "linux", [A + "community/aarch64/redis-8.8.1-r0.apk"]),
    "nginx-1.30.9-r0.apk": ("d063f2370ce730d37aa60f075a943ae4ba2887203a6b323d87f6b7dacd109fff", "linux", [PKG + "nginx-1.30.9-r0.apk"]),
    "pcre2-10.49-r0.apk": ("7d05ae7554ef131759c854469af8229ee9ba23ce0cd6f382f1b91a1ec1781430", "linux", on_iso("pcre2-10.49-r0.apk")),
    "openssl-3.5.10-r0.apk": ("4d719448b4d4e4c65c74d874b3e9d8291ee30d8c6f5f44558a91963493f5c88d", "linux", on_iso("openssl-3.5.10-r0.apk")),
    "libgcc-15.2.0-r9.apk": ("d6f0e4e381dc6b91d80d5d9b4754737d31b91397e708a02709eb4bec4fc0c30d", "bootstrap", [PKG + "libgcc-15.2.0-r9.apk"]),
    "rustc-1.100.1-aarch64-unknown-linux-musl.tar.xz": ("eeda24a5c2077d3e9377ee223ac93810d1fe27e5b8e6b6e3475a4158dfa709d4", "bootstrap", [RUST + "rustc-1.100.1-aarch64-unknown-linux-musl.tar.xz"]),
    "rust-std-1.100.1-wasm32-unknown-unknown.tar.xz": ("8021de8ffd8f11cd1f745fc9ea3cb3f48f6f4de453684aea7fd6e6d75c37a1f1", "bootstrap", [RUST + "rust-std-1.100.1-wasm32-unknown-unknown.tar.xz"]),
    "kernel.txz": ("82a35be62ee66494e58f5306f86ed89aadfbd030a78021a35df0e6b0890e1a3e", "freebsd", [BSD + "kernel.txz"]),
    "base.txz": ("4b7a61ed4ddbd598b5048d5800898ba0d43dcba4cdb12ba58302e0202eaa26aa", "freebsd", [BSD + "base.txz"]),
    "redis.pkg": ("ebcedebe29f66ae5ffab43738e94ac2fef4701481031d0ad5b5ee02a3bb76054", "freebsd", ["https://pkg.freebsd.org/FreeBSD:14:aarch64/quarterly/All/Hashed/redis-8.10.3_1~2$zip7hc3f.pkg"]),
}
# Stand-ins that will stay: the kernel of Alpine's release 3.25.1, which is 7.3.9. FreeBSD keeps the set of 14.5 as long as it supports 14.5.
NETBOOT = {"vmlinuz-virt": "76c75d9e2f489ff3616ab70108891d4a5966e5dd96065a4bd17f0738c213e85a", "modloop-virt": "6d7a213d43840d95379fc57b8ff9eb23ad054029776cc3f95c9cae10e76aa3e9", "System.map-7.3.9-0-virt": "c68b9e850a824e5d141df190136db94b94ebf292a5fc536aaed8562530fd2be8"}
STANDIN = {"redis.pkg": ("https://pkg.freebsd.org/FreeBSD:14:aarch64/release_5/All/Hashed/redis-8.8.1~94372e67e8.pkg", "94372e67e8d5987ece4e79b7b7a624dc3cbfb5e488fa91434f7bc1b624acaa42")}
MODULES = ("drivers/virtio/virtio_mmio", "drivers/block/virtio_blk", "fs/erofs/erofs"); LIBGCC = "b83bc14b3e1660d66b0387077aea7e104fce3ed93bb56d05e30e4e2cdb37b473"
off = os.environ.get("OFF", "\0"); isos = {}
def load(url, pinned=True):
    if pinned and off in url: raise OSError("left out by OFF")
    with urllib.request.urlopen(url, timeout=60) as r: return r.read()
def on_disk(iso, path):
    """One file of an ISO 9660 image, by its long (Joliet) name."""
    if iso not in isos: print(f"   {iso}, 413 MB"); isos[iso] = load(iso)
    d = isos[iso]; at = lambda l, n: d[l * 2048:l * 2048 + n]
    v = next(at(i, 2048) for i in range(16, 32) if d[i * 2048] == 2); where = struct.unpack("<I", v[158:162])[0], struct.unpack("<I", v[166:170])[0]
    for part in path.split("/"):
        b, i = at(*where), 0
        while i < len(b):
            if not b[i]: i = (i // 2048 + 1) * 2048; continue
            e = b[i:i + b[i]]; i += b[i]
            if e[33:33 + e[32]].decode("utf-16-be", "replace").split(";")[0] == part: where = struct.unpack("<I", e[2:6])[0], struct.unpack("<I", e[10:14])[0]; break
        else: raise OSError(f"{path} isn't on {iso}")
    return at(*where)
def newest(name):
    """Alpine's present build of the same package, by its index."""
    p = name.rsplit("-", 2)[0]
    for repo in ("main", "community"):
        with tarfile.open(fileobj=io.BytesIO(load(A + repo + "/aarch64/APKINDEX.tar.gz", False))) as t: index = t.extractfile("APKINDEX").read().decode()
        for e in index.split("\n\n"):
            f = dict(l.split(":", 1) for l in e.splitlines() if ":" in l)
            if f.get("P") == p: n = f"{p}-{f['V']}.apk"; return n, load(f"{A}{repo}/aarch64/{n}", False)
    raise OSError(f"Alpine 3.25 has no {p}")

sha = lambda b: hashlib.sha256(b).hexdigest(); put = lambda p, b: open(os.path.join(folder, p), "wb").write(b)
def inside(apk, path):
    with tarfile.open(os.path.join(folder, apk)) as t: return next((t.extractfile(m).read() for m in t if m.isfile() and m.name.endswith(path)), None)

folder, who = sys.argv[1:3]; later = "later" in sys.argv or bool(os.environ.get("LATER")); os.makedirs(os.path.join(folder, "kernel"), exist_ok=True); gone = []; other = []
def kernel_files(release):
    """kernel/vmlinuz, System.map and the modules of a disk, from Alpine's package or from its release."""
    if not release:
        apk = "linux-virt-7.3.11-r0.apk"; put("kernel/vmlinuz", inside(apk, "boot/vmlinuz-virt")); put("kernel/System.map", inside(apk, "boot/System.map-7.3.11-0-virt"))
        for m in MODULES: put(f"kernel/{m.split('/')[-1]}.ko", gzip.decompress(inside(apk, f"/{m}.ko.gz")))
        return
    for n, want in NETBOOT.items():
        b = load(f"{REL}netboot-3.25.1/{n}", False); put("kernel/" + {"vmlinuz-virt": "vmlinuz", "modloop-virt": "modloop"}.get(n, "System.map"), b)
        if sha(b) != want: sys.exit(f"{n} has other bytes")
    if who != "bootstrap": return
    tree = os.path.join(folder, "kernel", "modloop.d"); shutil.rmtree(tree, ignore_errors=True)
    subprocess.run(["unsquashfs", "-q", "-n", "-no-xattrs", "-d", tree, os.path.join(folder, "kernel/modloop"), *(f"modules/7.3.9-0-virt/kernel/{m}.ko" for m in MODULES)], check=True)
    for m in MODULES: shutil.copy(os.path.join(tree, f"modules/7.3.9-0-virt/kernel/{m}.ko"), os.path.join(folder, "kernel"))
for name, (want, users, urls) in FILES.items():
    if who not in users.split(): continue
    path = os.path.join(folder, name)
    if os.path.exists(path) and sha(open(path, "rb").read()) == want: print("have ", name); continue
    if later and name in STANDIN and os.path.exists(path) and sha(open(path, "rb").read()) == STANDIN[name][1]: other.append((name, STANDIN[name][0].split("/")[-1])); continue
    if os.path.exists(path): sys.exit(f"{path} has other bytes than the tested file")
    saved = os.path.join(folder, "libgcc_s.so.1") # the one file that we need of this package.
    if name.startswith("libgcc") and os.path.exists(saved) and sha(open(saved, "rb").read()) == LIBGCC: print("have  libgcc_s.so.1, in place of", name); continue
    for u in urls:
        try: b = on_disk(*u.split("!")) if "!" in u else load(u)
        except OSError as e: print(f"      {name} isn't at {u.split('/')[2]} any more, or that can't be reached: {e}"); continue
        if sha(b) == want: put(name, b); print("got  ", name); break
        print(f"      {u} has other bytes")
    else:
        if not later: gone.append(name)
        elif name in STANDIN:
            b = load(STANDIN[name][0], False)
            if sha(b) != STANDIN[name][1]: sys.exit(f"{STANDIN[name][0]} has other bytes")
            put(name, b); other.append((name, STANDIN[name][0].split("/")[-1]))
        elif name.startswith("linux-virt"): other.append((name, "the kernel of Alpine's release 3.25.1, Linux 7.3.9"))
        else:
            n, b = newest(name); put(n, b)
            if name.startswith("libgcc") and sha(inside(n, "usr/lib/libgcc_s.so.1")) == LIBGCC: print(f"got   {n}, whose library is the tested one")
            else: other.append((name, n))
if gone: sys.exit("Not to be had: " + ", ".join(gone) + ".\nPut a saved copy into " + folder + " (the script checks it), or run this again with LATER=1 for other builds of them.")
if who == "bootstrap" and not os.path.exists(os.path.join(folder, "libgcc_s.so.1")): put("libgcc_s.so.1", inside(sorted(n for n in os.listdir(folder) if n.startswith("libgcc-"))[-1], "usr/lib/libgcc_s.so.1"))
if who != "freebsd": kernel_files(not os.path.exists(os.path.join(folder, "linux-virt-7.3.11-r0.apk")))
for old, new in other: print(f"OTHER {new}, in place of {old}")
if other: print("So hashes, counts and what each seed does won't be those of our pages. Between your own runs they still have to agree.")

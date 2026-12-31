#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Make a root file system with Ubuntu's own GnuCOBOL in it, without running anything from it.

    python3 -I root.py arm64 OUT.tar     # for rekernel
    python3 -I root.py amd64 OUT.tar     # for a chroot on this computer

Everything comes from Ubuntu's own servers. The package lists are checked against InRelease, whose signature gpgv
checks with Ubuntu's keyring, and every package against the lists. Downloads are kept in .cache/.
"""
import gzip, hashlib, io, os, re, subprocess, sys, tarfile

SUITE, BASE = "resolute", "ubuntu-base-26.04.1-base-%s.tar.gz"
BASE_AT = "https://cdimage.ubuntu.com/ubuntu-base/releases/26.04/release/"
BASE_SHA = {"arm64": "5a1906794ced63a71a8119c3f211ef5f0bbe0a243001b4bbd41fdf80c5b219fd",
            "amd64": "a496a960472ce474a59590b8987d3a1135d3cbef1991f3b1abe8cacfea8bf85a"}
KEYRING = "/usr/share/keyrings/ubuntu-archive-keyring.gpg"
WANT = ["gnucobol3"]
VERSION = "3.2-4build1"
CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".cache")
# Not needed to compile and run, and the root lives in the machine's memory.
SKIP = re.compile(r"^(usr/share/(doc|man|info|locale|lintian|bug|perl|gdb)/|usr/lib/[^/]+/perl|usr/lib/python3|"
                  r"usr/libexec/gcc/[^/]+/\d+/(lto1|lto-wrapper|cc1plus|g\+\+)|usr/lib/gcc/[^/]+/\d+/.*(asan|tsan|lsan|ubsan|hwasan|gomp|itm|gcov|gfortran)"
                  r"|usr/lib/[^/]+/lib(asan|tsan|lsan|ubsan|hwasan)|.*\.la$)")


def get(url, sha=None):
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, hashlib.sha256(url.encode()).hexdigest()[:12] + "-" + url.rsplit("/", 1)[1])
    if not os.path.exists(path):
        subprocess.run(["curl", "-fsSL", "-o", path + ".part", url], check=True)
        os.rename(path + ".part", path)
    data = open(path, "rb").read()
    if sha and hashlib.sha256(data).hexdigest() != sha:
        os.remove(path)
        sys.exit(f"{url}: not the file that was expected")
    return path, data


def lists(arch):
    at = "https://ports.ubuntu.com/ubuntu-ports" if arch == "arm64" else "https://archive.ubuntu.com/ubuntu"
    found = {}
    for suite in (SUITE, SUITE + "-updates"):
        path, _ = get(f"{at}/dists/{suite}/InRelease")
        text = subprocess.run(["gpgv", "--keyring", KEYRING, "--output", "-", path], check=True, capture_output=True).stdout.decode()
        shas = {n: s for s, n in re.findall(r"^ ([0-9a-f]{64}) +\d+ (\S+)$", text, re.M)}
        for part in ("main", "universe"):
            name = f"{part}/binary-{arch}/Packages.gz"
            _, data = get(f"{at}/dists/{suite}/{name}", shas[name])
            for block in gzip.decompress(data).decode().split("\n\n"):
                f = dict(l.split(": ", 1) for l in block.split("\n") if ": " in l and not l.startswith(" "))
                if f:
                    f["at"] = at
                    if suite == SUITE or f["Package"] in found:
                        found[f["Package"]] = f          # updates win
    return found


def main():
    arch, out = sys.argv[1], sys.argv[2]
    packages = lists(arch)
    provides = {}
    for p in packages.values():
        for v in p.get("Provides", "").split(","):
            provides.setdefault(v.strip().split(" ")[0], p["Package"])
    _, base = get(BASE_AT + BASE % arch, BASE_SHA[arch])
    files, order = {}, []

    def add(tar):
        for m in tar:
            name = m.name.removeprefix("./").rstrip("/")
            if not name or SKIP.match(name) or m.isdev():
                continue
            top = name.split("/")[0]                      # Ubuntu's /bin, /lib and /sbin are links into /usr
            if top in ("bin", "sbin", "lib", "lib64") and "/" in name:
                name = "usr/" + name
            m.name = name
            if m.islnk():
                m.linkname = m.linkname.removeprefix("./")
            if name not in files:
                order.append(name)
            files[name] = (m, tar.extractfile(m).read() if m.isreg() else None)

    with tarfile.open(fileobj=io.BytesIO(gzip.decompress(base))) as tar:
        have = re.findall(r"^Package: (\S+)$", tar.extractfile("var/lib/dpkg/status").read().decode(), re.M)
        add(tar)
    seen, todo = set(have), list(WANT)
    while todo:
        name = todo.pop(0)
        if name in seen:
            continue
        seen.add(name)
        p = packages[name]
        if name in WANT and p["Version"] != VERSION:
            sys.exit(f"{name} is {p['Version']} and not {VERSION}")
        _, data = get(f"{p['at']}/{p['Filename']}", p["SHA256"])
        print(name, p["Version"], p["SHA256"][:16])
        done = subprocess.run(["dpkg-deb", "--fsys-tarfile", "/dev/stdin"], input=data, check=True, capture_output=True).stdout
        with tarfile.open(fileobj=io.BytesIO(done)) as tar:
            add(tar)
        for field in ("Pre-Depends", "Depends"):
            for need in filter(None, p.get(field, "").split(",")):
                choices = [re.split(r"[ (:]", c.strip())[0] for c in need.split("|")]
                if any(c in seen or provides.get(c) in seen for c in choices):
                    continue
                pick = next((c for c in choices if c in packages), None) or provides[choices[0]]
                todo.append(pick)
    with tarfile.open(out, "w", format=tarfile.GNU_FORMAT) as tar:
        for name in order:
            m, data = files[name]
            tar.addfile(m, io.BytesIO(data) if data is not None else None)
    print(out, os.path.getsize(out) // 1_000_000, "MB")


main()

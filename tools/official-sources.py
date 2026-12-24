#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# Fetches every pinned input of this repository from its project's official address and compares its checksum or commit:   python3 tools/official-sources.py
# It reads the addresses and sums from the files that the builds use. Needs git, curl and Python 3.9 or later, on macOS or Linux. It builds and installs nothing, and
# keeps nothing: files are only hashed as they arrive, except for a few hundred MB in a temporary folder that it deletes. Downloads about 3.7 GB, most of it LLVM.
import ast, concurrent.futures as cf, hashlib, os, re, subprocess, sys, tarfile, tempfile, zipfile
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
text = lambda p: open(os.path.join(root, p), encoding="utf-8").read()
rows = []  # (kind, checksum or commit, address)

for line in text("kernel/sources.txt").splitlines():
    if line.startswith(("file ", "commit ")): kind, _, want, url = line.split(); rows.append((kind, want, url))

# The published packages: the first address of each, and the stand-ins.
names = {"A", "REL", "PKG", "ISO", "RUST", "BSD", "on_iso", "FILES", "NETBOOT", "STANDIN"}; p = {}
for n in ast.parse(text("engine/multi-os/pinned.py")).body:
    if isinstance(n, ast.Assign) and getattr(n.targets[0], "id", "") in names: exec(compile(ast.Module([n], []), "pinned.py", "exec"), p)
rows += [("file", want, urls[0]) for want, _, urls in p["FILES"].values()] + [("file", want, url) for url, want in p["STANDIN"].values()]
rows += [("file", want, p["REL"] + "netboot-3.25.1/" + name) for name, want in p["NETBOOT"].items()]

demo = text("demo/common.ts"); ubuntu = re.search(r'UBUNTU = "([^"]+)"', demo).group(1)
rows += [("file", want, url.replace("${UBUNTU}", ubuntu)) for want, url in re.findall(r'sha256: "([0-9a-f]{64})",\s*url: ["`]([^"`]+)', demo) if "${RELEASE}" not in url]  # the kernel in rekernel's own release is made from the inputs above

# One or two in each of these scripts.
for script, kind, want, url in (
    ("engine/aot/toolchain/build.sh", "file", "a9a118bbe84d8764da0ea0d28b3ab3fae8477fc7e4085d90102b8596fc7c75e4", "https://musl.libc.org/releases/musl-1.2.5.tar.gz"),
    ("engine/aot/toolchain/build.sh", "file", "eb4bec5583e28f69ae35715bce25f60a67a146286cefefe1f46e74e1aee6aba4", "https://github.com/llvm/llvm-project/releases/download/llvmorg-20.1.2/compiler-rt-20.1.2.src.tar.xz"),
    ("engine/aot/test/build.sh", "file", "2be64e7129cecb11d5906290eba10af694fb9e3e7f9fc208a311dc33ca837eb0", "https://github.com/jqlang/jq/releases/download/jq-1.8.1/jq-1.8.1.tar.gz"),
    ("tools/small-binaries.sh", "file", "1df1254b6639f5f1f89665907ee8cd0cd30114f40483515e583cccb86240840f", "https://github.com/WebAssembly/wabt/releases/download/1.0.39/wabt-1.0.39-linux-x64.tar.gz"),
    ("engine/multi-os/illumos/build.sh", "commit", "c94a72e9617b6b820f36fafadabec28b2571a9a3", "https://github.com/richlowe/illumos-gate"),
    ("demo/control/build.sh", "commit", "189e44dfecdc7868bb860dfb5d98eab371318c37", "https://github.com/sqlite/sqlite.git")):
    if url not in text(script) or want[:16] not in text(script): sys.exit(f"{script} has another address or sum than this script")
    rows.append((kind, want, url))

def fetch(url, to=None):
    """The SHA-256 and the length of what is at an address."""
    h, n = hashlib.sha256(), 0
    with subprocess.Popen(["curl", "-fsSL", "--retry", "3", "--connect-timeout", "30", url], stdout=subprocess.PIPE, stderr=subprocess.PIPE) as c:
        while b := c.stdout.read(1 << 20):
            h.update(b); n += len(b)
            if to: to.write(b)
        why = c.stderr.read().decode().strip()
    if c.returncode: raise OSError(why or f"curl stopped with {c.returncode}")
    return h.hexdigest(), n

def check(row):
    kind, want, url = row
    try:
        if kind == "file": got, n = fetch(url)
        else:  # git computes the ids of all that it gets, so the commit's id covers every file
            with tempfile.TemporaryDirectory(dir=tmp) as d:
                git = lambda *a: subprocess.run(["git", "-C", d, *a], check=True, capture_output=True, text=True, env={**os.environ, "GIT_TERMINAL_PROMPT": "0"}).stdout.strip()
                git("init", "-q", "--bare"); git("fetch", "-q", "--depth", "1", url, want); got = git("rev-parse", "FETCH_HEAD")
                n = sum(os.path.getsize(os.path.join(a, f)) for a, _, fs in os.walk(os.path.join(d, "objects")) for f in fs)
    except subprocess.CalledProcessError as e: return 0, f"NOT FETCHED  {url}: {e.stderr.strip().splitlines()[-1]}", False
    except OSError as e: return 0, f"NOT FETCHED  {url}: {e}", False
    if got != want: return n, f"DIFFERS      {url}: {got}, and not {want}", False
    return n, f"ok {n / 1e6:7.1f} MB  {url}", True

def zig():
    """Is the Zig of the PyPI package, which the builds use, the one of ziglang.org? Every file in both."""
    wheel = next(u for _, _, u in rows if "/ziglang-" in u); url = "https://ziglang.org/download/0.16.0/zig-x86_64-linux-0.16.0.tar.xz"
    try:
        with tempfile.TemporaryFile(dir=tmp) as a, tempfile.TemporaryFile(dir=tmp) as b:
            n = fetch(wheel, a)[1] + fetch(url, b)[1]; b.seek(0); other = same = 0
            with zipfile.ZipFile(a) as z, tarfile.open(fileobj=b, mode="r:xz") as t:
                have = {x[8:]: x for x in z.namelist() if x.startswith("ziglang/")}
                for m in t:
                    name = m.name.split("/", 1)[-1]
                    if m.isfile() and name in have:
                        if t.extractfile(m).read() == z.read(have[name]): same += 1
                        else: other += 1
    except (OSError, tarfile.TarError, zipfile.BadZipFile) as e: return 0, f"Zig: not compared with {url}: {e}"
    return n, f"Zig: of the files that both the PyPI package and {url} have, {same} are the same and {other} differ"

seen = set(); rows = [r for r in rows if not (r in seen or seen.add(r))]
print(f"{len(rows)} inputs"); good = total = 0
with tempfile.TemporaryDirectory() as tmp, cf.ThreadPoolExecutor(6) as pool:
    z = pool.submit(zig)
    for f in cf.as_completed([pool.submit(check, r) for r in rows]):
        n, line, ok = f.result(); total += n; good += ok; print(line, flush=True)
    n, line = z.result(); total += n; print(line)
print(f"{good} of {len(rows)} inputs came from their official address with the pinned checksum or commit. {total / 1e9:.1f} GB downloaded.")
sys.exit(good != len(rows))

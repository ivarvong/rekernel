#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Run test cases in GnuCOBOL on this computer, in a chroot of the root file system that reference/root.py makes.

    ref.py show CASE...       compile and run, print what comes out
    ref.py record CASE...     the same, and write it to CASE/expect/ (stdout, status, files/)
    ref.py check CASE...      run again: is it still what expect/ says?

A case is a folder: tests/FORMAT.md. COBOL_ROOT: the root (default ~/w/root64). Needs root for chroot.
"""
import os, re, shutil, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor

ROOT = os.environ.get("COBOL_ROOT", os.path.expanduser("~/w/root64"))
NOT_COMPARED = re.compile(r"\.(idx|rel|srt)(\.\d+)?$")       # indexed and relative files: every COBOL has its own format for them
ENV = ["/usr/bin/env", "-i", "PATH=/usr/bin:/bin", "HOME=/", "LC_ALL=C", "TZ=UTC"]


def inputs(case):
    return [f for f in sorted(os.listdir(case)) if f not in ("expect", "stdin", "about") and os.path.isfile(os.path.join(case, f))]


def run(case):
    """(stdout, status text, {file: bytes}, messages)"""
    os.makedirs(ROOT + "/w", exist_ok=True)
    d = tempfile.mkdtemp(dir=ROOT + "/w")
    inside = d[len(ROOT):]
    try:
        given = {}
        for f in inputs(case):
            shutil.copy(os.path.join(case, f), d)
            given[f] = open(os.path.join(case, f), "rb").read()
        c = subprocess.run(["chroot", ROOT, *ENV, "sh", "-c", f"cd {inside} && cobc -x -o prog.bin prog.cob"], capture_output=True, stdin=subprocess.DEVNULL)
        said = "\n".join(l for l in c.stderr.decode("latin1").split("\n") if "_FORTIFY" not in l and "previous definition" not in l)
        if c.returncode:
            return b"", "refused", {}, said
        stdin = os.path.join(case, "stdin")
        try:
            with open(stdin if os.path.exists(stdin) else "/dev/null", "rb") as i:
                r = subprocess.run(["chroot", ROOT, *ENV, "sh", "-c", f"cd {inside} && exec ./prog.bin"], stdin=i, capture_output=True, timeout=20)
        except subprocess.TimeoutExpired:
            return b"", "timeout", {}, said
        files = {}
        for f in sorted(os.listdir(d)):
            if f == "prog.bin" or NOT_COMPARED.search(f.lower()):
                continue
            data = open(os.path.join(d, f), "rb").read()
            if given.get(f) != data:
                files[f] = data
        return r.stdout, str(r.returncode), files, said + r.stderr.decode("latin1")
    finally:
        shutil.rmtree(d)


def expected(case):
    e = os.path.join(case, "expect")
    files = {f: open(os.path.join(e, "files", f), "rb").read() for f in sorted(os.listdir(e + "/files"))} if os.path.isdir(e + "/files") else {}
    return open(e + "/stdout", "rb").read(), open(e + "/status").read().strip(), files


def main():
    what, cases = sys.argv[1], [c.rstrip("/") for c in sys.argv[2:]]
    bad = 0
    with ThreadPoolExecutor(4) as pool:
        for case, (out, status, files, said) in zip(cases, pool.map(run, cases)):
            if what == "show":
                print(f"=== {case}: status {status}\n{out.decode('latin1')}", end="")
                for f, b in files.items():
                    print(f"--- file {f}\n{b.decode('latin1')}")
                if said.strip():
                    print(f"--- messages\n{said.strip()}")
            elif what == "record":
                e = os.path.join(case, "expect")
                shutil.rmtree(e, ignore_errors=True)
                os.makedirs(e)
                open(e + "/stdout", "wb").write(out)
                open(e + "/status", "w").write(status + "\n")
                for f, b in files.items():
                    os.makedirs(e + "/files", exist_ok=True)
                    open(f"{e}/files/{f}", "wb").write(b)
                if status in ("timeout",) or int(status if status.isdigit() else 0) > 128:
                    print(f"{case}: status {status}, look at it"); bad += 1
            elif (out, status, files) != expected(case):
                print(f"{case}: other than expected"); bad += 1
    if what != "show":
        print(f"{len(cases)} cases, {bad} to look at")
    sys.exit(bool(bad))


main()

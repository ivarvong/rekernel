#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Run the small programs in tests/probes.jsonl and compare them with what GnuCOBOL 3.2 did.

    probes.py [WORDS]      all of them, or those whose name holds WORDS; prints what differs
    probes.py --count      only the number

Each line of the file is one program: its source, its standard input, and the output, exit status and
files recorded from GnuCOBOL. They were written while the runtime was built, to find where it was wrong.
So they guard against steps back; they are no measure of how good it is. The cases are for that.
"""
import json, os, re, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
COB = os.path.join(HERE, "target/release/cob")
NOT_COMPARED = re.compile(r"\.(idx|rel|srt)(\.\d+)?$")


def run(p):
    with tempfile.TemporaryDirectory() as d:
        with open(d + "/prog.cob", "w", encoding="latin1", newline="") as f:
            f.write(p["source"])
        try:
            r = subprocess.run([COB, "run", "prog.cob"], cwd=d, input=p.get("stdin", "").encode(), capture_output=True, timeout=10, env={"PATH": "/usr/bin:/bin", "HOME": "/", "TZ": "UTC"})
        except subprocess.TimeoutExpired:
            return p, "no end", "", {}
        files = {f: open(os.path.join(d, f), "rb").read().decode("latin1") for f in sorted(os.listdir(d)) if f != "prog.cob" and os.path.isfile(os.path.join(d, f)) and not NOT_COMPARED.search(f)}
        status = "refused" if r.returncode == 2 and not r.stdout and re.match(rb"prog\.cob: ", r.stderr) else str(r.returncode)
        return p, status, r.stdout.decode("latin1"), files


def main():
    count = "--count" in sys.argv
    words = " ".join(a for a in sys.argv[1:] if a != "--count")
    probes = [json.loads(l) for l in open(HERE + "/tests/probes.jsonl")]
    probes = [p for p in probes if words in p["name"]]
    bad = 0
    with ThreadPoolExecutor(os.cpu_count()) as pool:
        for p, status, out, files in pool.map(run, probes):
            if (status, out, files) == (p["status"], p["stdout"], p["files"]):
                continue
            bad += 1
            if not count:
                print(f"{p['name']}\n  GnuCOBOL {p['status']} {p['stdout']!r} {p['files'] or ''}\n  cob      {status} {out!r} {files or ''}"[:1500])
    print(f"{len(probes) - bad} of {len(probes)}")


main()

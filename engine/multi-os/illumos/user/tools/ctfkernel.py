#
# This file and its contents are supplied under the terms of the
# Common Development and Distribution License ("CDDL"), version 1.0.
# You may only use this file in accordance with the terms of version
# 1.0 of the CDDL.
#
# A full copy of the text of the CDDL should have accompanied this
# source.  A copy of the CDDL is also available via the Internet at
# http://www.illumos.org/license/CDDL.
#
"""ctfkernel.py KOBJ KROOT WORK: put CTF type data into the kernel modules.

KOBJ   object folder of the kernel build (KOBJ/aarch64/<unit>/obj64/*.o, built with -g -gdwarf-4)
KROOT  root folder with the linked modules; the files are rewritten in place
WORK   scratch folder

This is what the gate's makefiles do after each compile (ctfconvert) and link
(ctfmerge; every module but genunix is made unique against genunix)."""
import glob, os, shutil, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
B = os.path.dirname(os.path.dirname(os.path.abspath(__file__))) + '/build/hosttools/bin/'      # made by build.py ctftools
kobj, root, work = sys.argv[1:4]
LABEL = 'arm64-gate'
def run(c):
    r = subprocess.run(c, capture_output=True, text=True)
    return r.returncode, (r.stdout + r.stderr).strip()
mods = {}
for d, _, fs in os.walk(root):
    for f in fs:
        p = os.path.join(d, f)
        if not f.endswith('.conf') and open(p, 'rb').read(4) == b'\x7fELF': mods.setdefault(f, []).append(p)
units = {}
for o in glob.glob(kobj + '/*/*/obj64'):
    u = o.split('/')[-2]
    units[u] = o
def convert(u):
    out = []
    for o in sorted(glob.glob(units[u] + '/*.o')):
        t = '%s/%s/%s' % (work, u, os.path.basename(o))
        if not os.path.exists(t) or os.path.getmtime(t) < os.path.getmtime(o):
            os.makedirs(os.path.dirname(t), exist_ok=True)
            shutil.copy(o, t + '.in')
            rc, m = run([B + 'ctfconvert', '-l', LABEL, '-o', t, t + '.in'])
            if rc:
                bad.append((u, os.path.basename(o), m.split(': ', 1)[-1])); 
                if os.path.exists(t): os.unlink(t)
            os.unlink(t + '.in')
            if rc: continue
        out.append(t)
    return out
bad = []
todo = [u for u in units if u in mods]
print('modules with objects: %d of %d' % (len(todo), len(mods)))
with ThreadPoolExecutor(2) as ex: objs = dict(zip(todo, ex.map(convert, todo)))
def merge(u):
    n = 0
    for p in mods[u]:
        if not objs[u]: continue
        # a module that already has CTF is left alone
        c = [B + 'ctfmerge', '-l', LABEL] + (['-d', gen] if u != 'genunix' else []) + ['-o', p] + objs[u]
        rc, m = run(c)
        if rc: bad.append((u, 'merge', m))
        else: n += 1
    return n
gen = mods['genunix'][0]
before = sum(os.path.getsize(p) for l in mods.values() for p in l)
merge('genunix')
with ThreadPoolExecutor(2) as ex: n = sum(ex.map(merge, [u for u in todo if u != 'genunix'])) + 1
after = sum(os.path.getsize(p) for l in mods.values() for p in l)
why = {}
for u, o, m in bad: why.setdefault(m[-90:], []).append(u + '/' + o)
for m, l in why.items(): print('  %4d x %s: %s' % (len(l), m, ' '.join(l[:4])))
print('CTF in %d modules, root %d -> %d bytes' % (n, before, after))

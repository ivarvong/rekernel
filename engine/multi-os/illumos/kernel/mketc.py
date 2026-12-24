#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""mketc.py SRC ROOT ETC: the driver database (/etc/name_to_major and its friends) for the drivers that are in ROOT, out of the
"driver" lines of illumos's own package manifests, which is what installing the packages would have written."""
import os, re, shlex, sys, glob
src, root, etc = sys.argv[1:4]; S = src + '/uts/aarch64/os/'; drv = {}
var = {'$(i386_ONLY)': None, '$(sparc_ONLY)': None, '$(not_aarch64)': None, '$(aarch64_ONLY)': '', '$(PLATFORM_ARCH)': ''}
for f in sorted(glob.glob(src + '/pkg/manifests/*.p5m') + glob.glob(src + '/pkg/manifests/*.inc')):
    if '.i386.' in f or 'i86pc' in f: continue
    for l in re.sub(r'\\\n\s*', ' ', open(f, errors='replace').read()).splitlines():
        m = re.match(r'(\$\(\w+\))*', l); pre = re.findall(r'\$\(\w+\)', m[0]); l = l[m.end():]
        if any(p not in ('$(aarch64_ONLY)',) and not p.startswith('$(not_') or p == '$(not_aarch64)' for p in pre): continue
        if not l.startswith('driver '): continue
        d = {}
        for w in shlex.split(l)[1:]:
            if '=' in w: k, v = w.split('=', 1); d.setdefault(k, []).append(v)
        e = drv.setdefault(d['name'][0], {})
        for k, v in d.items(): e.setdefault(k, []).extend(x for x in v if x not in e.get(k, []))
here = set()
for d, _, fs in os.walk(root):
    if d.endswith('/drv/aarch64') or d.endswith('/drv'): here |= {f for f in fs if not f.endswith('.conf')}
rd = lambda f: open(S + f).read() if os.path.exists(S + f) else ''
major = {}
for l in rd('name_to_major').splitlines():
    if l.split() and not l.startswith('#'): major[l.split()[0]] = int(l.split()[1])
used = set(major.values()); n = 1
for x in sorted(here):
    if x in major: continue
    while n in used: n += 1
    major[x] = n; used.add(n)
if not major.keys() >= {'rootnex'}: raise SystemExit('no rootnex')
aliases = rd('driver_aliases'); classes = rd('driver_classes'); perm = rd('minor_perm'); pol = rd('device_policy')
for x in sorted(here):
    e = drv.get(x, {})
    for a in e.get('alias', []): aliases += f'{x} "{a}"\n' if f'"{a}"' not in aliases else ''
    for c in e.get('class', []): classes += f'{x}\t{c}\n'
    for p in e.get('perms', []):
        if f'{x}:{p}' not in perm: perm += f'{x}:{p}\n'
    for p in e.get('clone_perms', []): perm += f'clone:{p}\n'
    for p in e.get('policy', []): pol += (f'{x}:' if '=' not in p.split()[0] else f'{x}\t') + p.replace(' ', '\t') + '\n'
os.makedirs(etc + '/security', exist_ok=True)
for f, t in [('name_to_major', ''.join(f'{k} {v}\n' for k, v in sorted(major.items(), key=lambda i: i[1]))), ('driver_aliases', aliases), ('driver_classes', classes), ('minor_perm', perm), ('security/device_policy', pol)]:
    open(f'{etc}/{f}', 'w').write(t)
print(f'{len(major)} drivers, without a package line: {" ".join(x for x in sorted(here) if x not in drv)}')

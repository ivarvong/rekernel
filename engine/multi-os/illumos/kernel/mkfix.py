#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Rewrites dmake conditional macros (target := VAR = value) into GNU make's target-specific form.
Only touches Makefiles in our own hard-linked tree; the originals stay as they are."""
import os, re, sys
root = sys.argv[1]
pat = re.compile(r'^([^#\t=:][^=:]*?)\s*:=\s*([A-Za-z_][\w.]*)\s*(\+?)=(.*)$')
n = 0
for d, _, fs in os.walk(root):
    for f in fs:
        if not f.startswith('Makefile'): continue
        p = os.path.join(d, f); s = open(p, errors='surrogateescape').read()
        lines = s.split('\n'); out = []; i = 0; ch = False
        while i < len(lines):
            l = lines[i]
            j = i
            while lines[j].endswith('\\') and j + 1 < len(lines): j += 1
            full = '\n'.join(lines[i:j+1]); m = pat.match(re.sub(r'\\\n\s*', ' ', full)) if ':=' in full and not l.startswith(('\t', '#')) else None
            if m:
                t, v, plus, val = m.groups()
                out += [f'ifneq ($(strip {t}),)', f'{t}: {v} {plus}={val}', 'endif']; ch = True; n += 1
            else: out.append(full)
            i = j + 1
        s2 = '\n'.join(out)
        if ch:
            os.unlink(p); open(p, 'w', errors='surrogateescape').write(s2)
print(n, 'conditional macros rewritten')
# When two pattern rules have the same target and source, dmake takes the first and GNU make the last.
# So the later one is switched off, in the order in which the makefiles are read: armv8, aarch64, common.
u = root + '/uts/'; seen = {}; k = 0
if os.path.isdir(u):
    for name in ('armv8', 'aarch64', 'common'):
        p = f'{u}{name}/Makefile.rules'; out = [f'RULES_{name} = y']; lines = open(p).read().split('\n'); i = 0
        while i < len(lines):
            m = re.match(r'^(\$\(OBJS_DIR\)/%\.o):\s*(\S+%\.\w+)', lines[i])
            j = i + 1
            if m:
                while j < len(lines) and lines[j].startswith('\t'): j += 1
                who = seen.setdefault(m[2], name)
                if who != name: out += [f'ifneq ($(RULES_{who}),y)'] + lines[i:j] + ['endif']; k += 1; i = j; continue
            out += lines[i:j]; i = j
        os.unlink(p); open(p, 'w').write('\n'.join(out))
print(k, 'repeated rules switched off')

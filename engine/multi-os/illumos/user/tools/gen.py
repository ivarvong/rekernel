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
"""Generated sources: genassym, sgsmsg, errlist, awk, sed, lex, yacc."""
import os, re, shutil
from blib import *

def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if not os.path.exists(path) or open(path, encoding='latin-1').read() != text:
        with open(path, 'w', encoding='latin-1') as f:
            f.write(text)
    return path

def sh(cmd, cwd=None, out=None):
    rc, txt = run(['bash', '-c', cmd], cwd=cwd)
    if rc:
        raise Failure('%s\n%s' % (cmd, txt[-3000:]))
    if out:
        write(out, txt)
    return txt

def genassym(comp, cf, out):
    """tools/scripts/genassym: evaluate C expressions with the target
    compiler and write them as #defines."""
    c = []
    names = []
    for l in open(ovl(cf)):
        l = l.rstrip('\n')
        m = re.match(r'(include|define|export)\s+(.*)$', l)
        if not m: continue
        if m.group(1) == 'include':
            c.append('#include ' + m.group(2))
        else:
            p = m.group(2).split(None, 1)
            names.append((p[0], p[1] if len(p) > 1 else p[0]))
    c.append('void __gen(void);\nvoid __gen(void) {')
    for n, e in names:
        c.append('__asm__ volatile ("@@%s %%0" :: "i" ((long)(%s)));' % (n, e))
    c.append('}')
    src = write(comp.gen + '/_genassym.c', '\n'.join(c) + '\n')
    toks = shlex.split(comp.mk.x('$(CFLAGS) $(CPPFLAGS)'))
    flags, incs = cwflags(toks)
    ii = ['-I' + os.path.normpath(os.path.join(comp.dir, d)) for d in comp.inc + incs]
    s = comp.gen + '/_genassym.s'
    cmd = [CC] + BASE + flags + comp.extra + ii + ['-I' + HDR, '-S', src, '-o', s]
    rc, txt = run(cmd, cwd=comp.dir)
    if rc:
        raise Failure('genassym %s\n%s' % (cf, txt[-3000:]))
    o = []
    for m in re.finditer(r'@@(\S+) #?(-?\d+)', open(s).read()):
        v = int(m.group(2))
        o.append('#define\t%s\t%s' % (m.group(1), hex(v) if v >= 0 else str(v)))
    if len(o) != len(names):
        raise Failure('genassym: %d of %d' % (len(o), len(names)))
    return write(out, '\n'.join(o) + '\n')

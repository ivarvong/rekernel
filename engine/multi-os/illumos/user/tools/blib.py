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
"""Shared parts of the userland build: compile what the gate's makefiles
list, with a Linux-hosted aarch64 GNU toolchain."""
import hashlib, os, re, shlex, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from mk import Mk

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.abspath(os.environ['IL_SRC'])      # usr/src of the gate
OVL = ROOT + '/overlay'
BLD = ROOT + '/build'
HDR = BLD + '/hdr/usr/include'
HOSTT = BLD + '/hosttools'
T = 'aarch64-linux-gnu-'
CC = T + 'gcc-14'
JOBS = int(os.environ.get('JOBS', 2))

UNDEF = ['linux', '__linux', '__linux__', '__gnu_linux__']
DEFS = ['__sun=1', '__sun__=1', 'sun=1', '__SVR4=1', '__svr4__=1',
        '__illumos__=1', '__unix=1', '__unix__=1', 'unix=1']
# wchar_t is int on illumos for every ISA; GNU/Linux uses unsigned for aarch64
BASE = (['-nostdinc']
        + ['-U' + u for u in UNDEF] + ['-D' + d for d in DEFS]
        + ['-U__WCHAR_TYPE__', '-D__WCHAR_TYPE__=int',
           '-U__WINT_TYPE__', '-D__WINT_TYPE__=int']
        + ['-fident', '-finline', '-fno-inline-functions', '-fno-builtin',
           '-fno-asm', '-fdiagnostics-show-option', '-fno-strict-aliasing',
           '-fno-optimize-sibling-calls', '-fno-tree-loop-distribute-patterns',
           '-fno-omit-frame-pointer', '-mno-omit-leaf-frame-pointer',
           '-fno-stack-protector', '-fno-pie',
           '-mno-outline-atomics', '-mtls-dialect=trad',
           '-mbranch-protection=none', '-fno-asynchronous-unwind-tables',
           '-Wall', '-Wno-unknown-pragmas', '-Wno-missing-braces',
           '-Wno-sign-compare', '-Wno-unused', '-Wno-pointer-sign',
           '-Wno-maybe-uninitialized', '-Wno-array-bounds',
           '-Wno-misleading-indentation', '-Wno-parentheses',
           # an error since GCC 14, a warning in the gate's GCC 10
           '-fpermissive',
           # assertions name their file: the same bytes from every folder
           '-ffile-prefix-map=%s=usr/src' % SRC, '-ffile-prefix-map=%s=.' % ROOT])

def run(cmd, **kw):
    r = subprocess.run(cmd, capture_output=True, text=True, errors='replace', **kw)
    return r.returncode, r.stdout + r.stderr

def ovl(p):
    p = os.path.normpath(p)
    if p.startswith(SRC + '/'):
        o = os.path.join(OVL, os.path.relpath(p, SRC))
        if os.path.exists(o):
            return o
    return p

def uptodate(out, cmd, extra=()):
    st = out + '.cmd'
    key = hashlib.sha256(repr(cmd).encode()).hexdigest()
    if not (os.path.exists(out) and os.path.exists(st) and open(st).read() == key):
        return False, key
    t = os.path.getmtime(out)
    deps = list(extra)
    d = out + '.d'
    if os.path.exists(d):
        txt = open(d).read().replace('\\\n', ' ')
        deps += txt.split(':', 1)[1].split() if ':' in txt else []
    for x in deps:
        if not os.path.exists(x) or os.path.getmtime(x) > t:
            return False, key
    return True, key

PRAG = re.compile(r'^\s*#\s*pragma\s+(init|fini)\s*\(([^)]*)\)', re.M)

def wrap_pragma(src, out):
    """The gate's GCC emits "bl f" into .init/.fini for #pragma init/fini(f).
    A GCC for Linux ignores the pragma, so compile a small file that includes
    the source and adds the same calls."""
    try:
        t = open(src, encoding='utf-8', errors='replace').read()
    except IsADirectoryError:
        return src
    fs = [(k, f.strip()) for k, names in PRAG.findall(t) for f in names.split(',')]
    if not fs:
        return src
    w = out + '.wrap.c'
    s = '/* generated: #pragma init/fini for a GCC without them */\n#include "%s"\n' % src
    for k, f in fs:
        s += ('static void (*const __keep_%s)(void) __attribute__((used)) = %s;\n' % (f, f))
        s += ('__asm__(".pushsection .%s,\\"ax\\",@progbits\\n\\tbl %s\\n\\t.popsection");\n' % (k, f))
    if not os.path.exists(w) or open(w).read() != s:
        os.makedirs(os.path.dirname(w), exist_ok=True)
        open(w, 'w').write(s)
    return w

class Failure(Exception):
    pass

class Set:
    """A set of compile jobs run together."""
    def __init__(self):
        self.jobs = []
        self.errs = []
    def add(self, out, cmd, cwd):
        self.jobs.append((out, cmd, cwd))
    def one(self, j):
        out, cmd, cwd = j
        ok, key = uptodate(out, cmd)
        if ok:
            return 0
        os.makedirs(os.path.dirname(out), exist_ok=True)
        rc, txt = run(cmd, cwd=cwd)
        with open(out + '.log', 'w') as f:
            f.write(' '.join(shlex.quote(c) for c in cmd) + '\n' + txt)
        if rc:
            if os.path.exists(out): os.unlink(out)
            self.errs.append((out, txt))
            return 1
        open(out + '.cmd', 'w').write(key)
        return 0
    def go(self, what=''):
        with ThreadPoolExecutor(JOBS) as ex:
            list(ex.map(self.one, self.jobs))
        for o, t in self.errs:
            lines = [l for l in t.split('\n') if 'error' in l or 'Error' in l]
            print('FAIL', os.path.relpath(o, BLD), *(lines[:6] or t.split('\n')[:6]), sep='\n    ')
        print('%s: %d objects, %d failed' % (what, len(self.jobs), len(self.errs)))
        if self.errs:
            raise Failure(what)

def cwflags(tokens, extra_inc=()):
    """What tools/cw does to a command line, for the options the gate uses."""
    out, incs = [], []
    asmode = False
    it = iter(tokens)
    for t in it:
        if t.startswith('-_gcc='):
            t = t[6:]
            if t in ('-msave-args', '-fno-clone-functions') or t.startswith('--sysroot'):
                continue
        elif t.startswith('-_') or t.startswith('-err') or t in ('-v', '-mt', '-xwe'):
            if t == '-mt': out.append('-D_REENTRANT')
            continue
        if t.startswith('-xc99=%all'): t = '-std=gnu99'
        elif t.startswith('-xc99='): t = '-std=gnu89'
        elif t.startswith('-xO'): t = '-O2'
        elif t == '-O': t = '-O2'
        elif t.startswith('-W') or t in ('-g', '-c') or t.startswith('-gdwarf') or t.startswith('-gstrict'):
            if t != '-g': continue
        elif t.startswith('-x') and t != '-x': continue
        elif t.startswith('-I'):
            d = t[2:] or next(it)
            incs.append(d); continue
        elif t in ('-_', '-K'): continue
        out.append(t)
    return out, list(incs)

class Comp:
    def __init__(self, mkpath, name=None, preset=None, extra=(), inc=(), noflags=()):
        self.path = os.path.join(SRC, mkpath)
        self.mk = Mk(SRC, self.path, overlay=OVL, preset=dict(preset or {}, **{
            'CC': '@CC@', 'CC64': '@CC@', 'AS': '@AS@', 'AS64': '@AS@', 'CCC': '@CCC@',
            'ENVCPPFLAGS1': '-I' + HDR, 'POST_PROCESS_O': ':', 'POST_PROCESS_S_O': ':', 'CTFCONVERT_O': ':'}))
        self.dir = self.mk.dir
        self.name = name or mkpath.replace('/Makefile', '').replace('/', '_')
        self.bld = os.path.join(BLD, 'obj', self.name)
        self.gen = os.path.join(self.bld, 'gen')
        os.makedirs(self.gen, exist_ok=True)
        self.extra = list(extra)
        self.inc = list(inc)
        self.noflags = set(noflags)
        self.missing = []

    def find(self, target):
        """First rule whose pattern matches and whose source exists."""
        for t, p, rec in self.mk.rules:
            if not rec: continue
            for tt in self.mk.x(t).split():
                stem = None
                if '%' in tt:
                    a, b = tt.split('%', 1)
                    if target.startswith(a) and target.endswith(b) and len(target) > len(a) + len(b):
                        stem = target[len(a):len(target)-len(b)]
                    else: continue
                elif tt != target: continue
                loc = {'@F': os.path.basename(target), '@': target}
                ps = self.mk.x(p)
                if '$(' in ps or '$@' in ps:
                    ps = self.mk.x(ps, loc)
                for q in ps.split():
                    q = q.replace('%', stem) if stem else q
                    if not q.endswith(('.c', '.s', '.S')): continue
                    if q.startswith('@GEN@/') or not os.path.isabs(q):
                        g = os.path.join(self.gen, os.path.basename(q))
                        full = os.path.normpath(os.path.join(self.dir, q))
                        if os.path.exists(ovl(full)): return ovl(full), rec, stem
                        if os.path.exists(g): return g, rec, stem
                    else:
                        if os.path.exists(ovl(q)): return ovl(os.path.normpath(q)), rec, stem
                        g = os.path.join(self.gen, os.path.basename(q))
                        if os.path.exists(g): return g, rec, stem
        # the built-in suffix rules of make
        if target.endswith('.o'):
            for e, r in (('.S', '$(COMPILE.s) -o $@ $<'), ('.s', '$(COMPILE.s) -o $@ $<'), ('.c', '$(COMPILE.c) -o $@ $<')):
                for d in (self.dir, os.path.dirname(self.dir), self.gen):
                    q = os.path.join(d, os.path.basename(target)[:-2] + e)
                    if os.path.exists(ovl(q)): return ovl(q), [r], None
        return None, None, None

    def command(self, target, src, rec, out, extra=()):
        loc = self.mk.for_target(target)
        loc.update({'@': target, '<': '@SRC@', '@F': os.path.basename(target)})
        line = None
        for r in rec:
            r2 = self.mk.x(r.lstrip('-@+'), loc).replace('$@', target).replace('$<', '@SRC@')
            if '@CC@' in r2 or '@AS@' in r2:
                line = r2[min(i for i in (r2.find('@CC@'), r2.find('@AS@')) if i >= 0):]
                break
        if line is None:
            raise Failure('no compile line for %s: %r' % (target, rec))
        line = re.split(r'\s;\s|\s;$', line)[0]
        toks = shlex.split(line)
        isas = toks[0] == '@AS@' or src.endswith(('.s', '.S'))
        toks = toks[1:]
        # drop -o X and the source
        r, skip = [], False
        for t in toks:
            if skip: skip = False; continue
            if t == '-o': skip = True; continue
            if t == '@SRC@' or t.endswith(('.c', '.s', '.S')) and not t.startswith('-'): continue
            if t in self.noflags: continue
            r.append(t)
        flags, incs = cwflags(r)
        ii = [self.gen]
        for d in self.inc + incs:
            d = d if os.path.isabs(d) else os.path.join(self.dir, d)
            d = os.path.normpath(d)
            o = os.path.join(OVL, os.path.relpath(d, SRC)) if d.startswith(SRC) else None
            if o and os.path.isdir(o): ii.append(o)
            ii.append(d)
        csrc = src
        if isas:
            flags = ['-x', 'assembler-with-cpp', '-D_ASM'] + flags
        else:
            csrc = wrap_pragma(src, out)
        # a file taken from the overlay or generated still finds its neighbours
        o = ['-iquote', os.path.dirname(src)]
        if src.startswith(OVL + '/'):
            o += ['-iquote', os.path.dirname(os.path.join(SRC, os.path.relpath(src, OVL)))]
        for d in dict.fromkeys(ii): o.append('-I' + d)
        base = [b for b in BASE if not (isas and b in ('-fpermissive', '-fno-asm'))]
        return ([CC] + base + flags + self.extra + list(extra) + o + ['-I' + HDR,
                 '-MMD', '-MF', out + '.d', '-MT', 'x', '-c', csrc, '-o', out])

    def objects(self, names, js, prefix='pics/', extra=None, skip=()):
        outs = []
        for n in dict.fromkeys(names):
            if n in skip: continue
            src, rec, stem = self.find(prefix + n)
            if not src:
                self.missing.append(n); continue
            out = os.path.join(self.bld, 'pics', n)
            js.add(out, self.command(prefix + n, src, rec, out, (extra or {}).get(n, ())), self.dir)
            outs.append(out)
        if self.missing:
            print('%s: no source found for: %s' % (self.name, ' '.join(self.missing)))
        return outs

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
"""Link illumos objects with GNU ld, and add what only illumos's ld adds.

 - mapfiles (version 2) become a GNU version script with ONE anonymous
   version: the export list is kept, the version names are dropped.
 - "protected:" symbols are bound inside the object, "global:" ones are not.
 - symbols with FILTER get a stub, a .SUNW_syminfo table and DT_SUNW_FILTER,
   so ld.so.1 redirects them exactly as on illumos.
 - -zrtldinfo becomes DT_SUNW_RTLDINF, PT_GNU_STACK becomes PT_SUNWSTACK.
 - ld.so.1 adds the load address to the bytes already in place for a
   RELATIVE relocation; GNU ld leaves the value there, so they are zeroed."""
import os, re, struct
from blib import *
from gen import write

DEFINED = {'_arm', '_ELF64'}

def mapfile(path, defined=DEFINED):
    """-> (globals, protected, filters{name: filtee})"""
    defd = set(defined)
    text = []
    stack = []      # [active, taken]
    def ev(e):
        toks = re.findall(r'&&|\|\||!|\(|\)|\w+', e)
        py = ' '.join({'&&': 'and', '||': 'or', '!': 'not', '(': '(', ')': ')', 'true': 'True', 'false': 'False'}
                      .get(t, str(t in defd)) for t in toks)
        return bool(eval(py))
    for l in open(ovl(path), encoding='latin-1'):
        l = l.split('#')[0].rstrip()
        s = l.strip()
        on = all(x[0] for x in stack)
        if s.startswith('$'):
            w = s[1:].split(None, 1)
            d, a = w[0], (w[1] if len(w) > 1 else '')
            if d == 'if':
                v = on and ev(a); stack.append([v, v])
            elif d == 'elif':
                up = all(x[0] for x in stack[:-1])
                v = up and not stack[-1][1] and ev(a)
                stack[-1] = [v, stack[-1][1] or v]
            elif d == 'else':
                up = all(x[0] for x in stack[:-1])
                stack[-1] = [up and not stack[-1][1], True]
            elif d == 'endif': stack.pop()
            elif not on: pass
            elif d == 'add': defd |= set(a.split())
            elif d == 'clear': defd -= set(a.split())
            elif d == 'error': raise Failure('%s: $error %s' % (path, a))
            continue
        if on: text.append(l)
    t = '\n'.join(text)
    g, p, f = [], [], {}
    # walk SYMBOL_VERSION / SYMBOL_SCOPE blocks
    for m in re.finditer(r'SYMBOL_(?:VERSION\s+\S+|SCOPE)\s*\{', t):
        i = m.end(); d = 1; j = i
        while d:
            if t[j] == '{': d += 1
            elif t[j] == '}': d -= 1
            j += 1
        body = t[i:j-1]
        scope = 'global'
        k = 0
        while k < len(body):
            mm = re.compile(r'\s*(?:(\w+)\s*:|([\w.$*]+)\s*(\{)?|;)').match(body, k)
            if not mm: 
                if body[k:].strip() in ('', ';'): break
                raise Failure('%s: cannot read %r' % (path, body[k:k+60]))
            k = mm.end()
            if mm.group(1): scope = mm.group(1).lower(); continue
            n = mm.group(2)
            if n is None: continue
            attr = ''
            if mm.group(3):
                d = 1; s = k
                while d:
                    if body[k] == '{': d += 1
                    elif body[k] == '}': d -= 1
                    k += 1
                attr = body[s:k-1]
            if n == '*' or scope in ('local', 'hidden', 'eliminate'): continue
            fm = re.search(r'FILTER\s*=\s*([^\s;]+)', attr)
            if fm: f[n] = fm.group(1)
            (p if scope in ('protected', 'symbolic') else g).append(n)
    return list(dict.fromkeys(g)), list(dict.fromkeys(p)), f

LDBASE = ['-EL', '--hash-style=sysv', '--build-id=none', '-z', 'norelro', '-z', 'noseparate-code',
          '-z', 'max-page-size=0x10000', '-z', 'common-page-size=0x1000', '-z', 'noexecstack',
          '--eh-frame-hdr', '--spare-dynamic-tags=12', '--no-warn-rwx-segments', '--sort-section=name'][:-1]

def ld(args, what):
    rc, txt = run([T + 'ld'] + LDBASE + args)
    if rc:
        raise Failure('ld %s\n%s' % (what, txt[-6000:]))
    if txt.strip():
        print('ld', what, ':', txt[-1500:])

# ---- a small ELF64 editor -------------------------------------------------
DT = dict(NULL=0, NEEDED=1, STRTAB=5, SYMTAB=6, RELA=7, RELASZ=8, STRSZ=10, JMPREL=23, PLTRELSZ=2,
          RELACOUNT=0x6ffffff9, AUXILIARY=0x7ffffffd, SUNW_FILTER=0x6000000f, SUNW_RTLDINF=0x6000000e,
          SYMINFO=0x6ffffeff, SYMINSZ=0x6ffffdfe, SYMINENT=0x6ffffdff, HASH=4,
          DEBUG=21, FLAGS=30, FLAGS_1=0x6ffffffb)

class Elf:
    def __init__(self, path):
        self.path = path
        self.b = bytearray(open(path, 'rb').read())
        b = self.b
        self.phoff, self.shoff = struct.unpack_from('<QQ', b, 32)
        self.phnum = struct.unpack_from('<H', b, 56)[0]
        self.shnum, self.shstr = struct.unpack_from('<HH', b, 60)
        self.ph = [struct.unpack_from('<IIQQQQQQ', b, self.phoff + 56*i) for i in range(self.phnum)]
        self.sh = [struct.unpack_from('<IIQQQQIIQQ', b, self.shoff + 64*i) for i in range(self.shnum)]
        st = self.sh[self.shstr][4]
        self.sec = {}
        for s in self.sh:
            e = b.index(0, st + s[0])
            self.sec[b[st + s[0]:e].decode()] = s
        d = [p for p in self.ph if p[0] == 2]
        self.dyn = []
        if d:
            self.dynoff = d[0][2]
            n = d[0][5] // 16
            self.dyn = [list(struct.unpack_from('<qQ', b, self.dynoff + 16*i)) for i in range(n)]
    def off(self, va):
        for t, f, o, v, _, fs, ms, _ in self.ph:
            if t == 1 and v <= va < v + fs: return o + va - v
        return None
    def get(self, tag):
        for t, v in self.dyn:
            if t == tag: return v
    def putdyn(self):
        for i, (t, v) in enumerate(self.dyn):
            struct.pack_into('<qQ', self.b, self.dynoff + 16*i, t, v)
    def add(self, tag, val):
        for i, (t, v) in enumerate(self.dyn):
            if t == 0:
                if i + 1 >= len(self.dyn): raise Failure('no spare dynamic tag')
                self.dyn[i] = [tag, val]; return i
    def symbols(self, sect):
        s = self.sec.get(sect)
        if not s: return []
        st = self.sh[s[6]]
        r = []
        for i in range(s[5] // 24):
            n, info, other, shn, val, size = struct.unpack_from('<IBBHQQ', self.b, s[4] + 24*i)
            e = self.b.index(0, st[4] + n)
            r.append((self.b[st[4]+n:e].decode('latin-1'), info, other, shn, val, size))
        return r
    def relocs(self):
        r = []
        for tag, sz in ((DT['RELA'], DT['RELASZ']), (DT['JMPREL'], DT['PLTRELSZ'])):
            a, n = self.get(tag), self.get(sz)
            if a and n:
                o = self.off(a)
                for i in range(n // 24):
                    ro, info, add = struct.unpack_from('<QQq', self.b, o + 24*i)
                    r.append((ro, info & 0xffffffff, info >> 32, add))
        return r
    def save(self):
        open(self.path, 'wb').write(self.b)

def fix(path, rtldinfo=None, filters=None, flags1=0, symsize=None):
    e = Elf(path)
    for off, typ, sym, add in e.relocs():
        if typ == 1027:                                # RELATIVE
            o = e.off(off)
            if o is not None: struct.pack_into('<Q', e.b, o, 0)
    for i, p in enumerate(e.ph):
        if p[0] == 0x6474e551:                         # PT_GNU_STACK
            struct.pack_into('<II', e.b, e.phoff + 56*i, 0x6ffffffb, 6)
    syms = {s[0]: s for s in e.symbols('.symtab')}
    if rtldinfo:
        e.add(DT['SUNW_RTLDINF'], syms[rtldinfo][4])
    if filters:
        dyn = e.symbols('.dynsym')
        si = e.sec['.SUNW_syminfo']
        if si[5] < 4 * len(dyn): raise Failure('syminfo too small: %d symbols' % len(dyn))
        ndx = {}
        for i, (t, v) in enumerate(e.dyn):
            if t == DT['AUXILIARY']:
                o = e.off(e.get(DT['STRTAB'])) + v
                ndx[e.b[o:e.b.index(0, o)].decode()] = i
                e.dyn[i][0] = DT['SUNW_FILTER']
        for i in range(len(dyn)):
            b, f = 0xffff, 0                           # SYMINFO_BT_SELF unused
            b = 0
            if dyn[i][0] in filters:
                b, f = ndx[filters[dyn[i][0]]], 0x0002 # SYMINFO_FLG_FILTER
            struct.pack_into('<HH', e.b, si[4] + 4*i, b, f)
        struct.pack_into('<HH', e.b, si[4], 0, 1)      # entry 0: SYMINFO_CURRENT
        e.add(DT['SYMINFO'], si[3]); e.add(DT['SYMINSZ'], 4 * len(dyn)); e.add(DT['SYMINENT'], 4)
    if flags1:
        for d in e.dyn:
            if d[0] == DT['FLAGS_1']: d[1] |= flags1; break
        else: e.add(DT['FLAGS_1'], flags1)
    e.putdyn()
    e.save()

def shlib(out, soname, objs, libs=(), mapf=None, pre=(), post=(), rtldinfo=None, flags=(), drop=(),
          extra_global=(), defs=True, flags1=0, entry=None):
    """Link one shared object."""
    os.makedirs(os.path.dirname(out), exist_ok=True)
    a = ['-shared', '-h', soname, '-o', out]
    if entry: a += ['-e', entry]
    else: a += ['-e', '0']
    if defs: a.append('--no-undefined')
    filters = {}
    objs = list(objs)
    if mapf:
        g, p, f = mapfile(mapf)
        g = [x for x in g if x not in drop] + list(extra_global); p = [x for x in p if x not in drop]
        filters = {k: v for k, v in f.items() if k not in drop}
        vs = '{\n  global:\n' + ''.join('    %s;\n' % x for x in g + p) + '  local:\n    *;\n};\n'
        write(out + '.map', vs)
        a += ['--version-script=' + out + '.map']
        dl = [x for x in g if x not in filters] + list(filters)
        write(out + '.dynlist', '{\n' + ''.join('  %s;\n' % x for x in dl or ['__none__']) + '};\n')
        a += ['--dynamic-list=' + out + '.dynlist']
        if filters:
            s = '\t.text\n' + ''.join('\t.globl %s\n\t.type %s,%%function\n%s:\n\tbrk #0x1\n\t.size %s, 4\n' % (n, n, n, n) for n in filters)
            s += '\t.section .SUNW_syminfo,"a",@progbits\n\t.balign 4\n\t.space %d\n' % (4 * (len(g) + len(p) + 400))
            write(out + '.filt.s', s)
            rc, t = run([T + 'as', out + '.filt.s', '-o', out + '.filt.o'])
            if rc: raise Failure(t)
            objs.append(out + '.filt.o')
            for x in dict.fromkeys(filters.values()): a.append('--auxiliary=' + x)   # GNU ld takes one --filter only; fix() retags
    ld(a + list(flags) + list(pre) + objs + list(libs) + list(post), out)
    fix(out, rtldinfo, filters, flags1)
    return out

def program(out, objs, libs=(), crt=None, flags=(), static=False):
    os.makedirs(os.path.dirname(out), exist_ok=True)
    c = crt + '/pics/'
    a = ['-o', out]
    if not static: a += ['-dynamic-linker', '/lib/ld.so.1', '--no-undefined']
    else: a += ['-static']
    ld(a + list(flags) + [c + 'crt1.o', c + 'crti.o', c + 'values-Xa.o'] + list(objs) + list(libs) + [c + 'crtn.o'], out)
    if not static: fix(out)
    return out

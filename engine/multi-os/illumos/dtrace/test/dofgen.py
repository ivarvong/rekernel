#!/usr/bin/env python3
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
"""Compiles a small subset of D to DOF, the binary form in which a consumer hands a program to the kernel.

  dofgen.py tests.txt tests.h

tests.txt has blocks separated by a line that starts with "== name milliseconds". Each block is a D program:
  probe[, probe] /predicate/ { action; ... }
Expressions are integers, "strings", the built-in variables, arg0..arg9, uregs[n], self->v, v (a global), + - * / % & | ^ << >>,
comparisons, && || !, *(uintN_t *)e, *(uintN_t *)copyin(a, n), and calls to the subroutines in SUBR.
Actions are e (trace), v = e, self->v = e, @n[keys] = count() sum() min() max() avg() quantize(), stack(n), ustack(n), exit(n), printf-less."""
import re, struct, sys

VAR = {n: 0x100 + i for i, n in enumerate("curthread timestamp vtimestamp ipl epid id arg0 arg1 arg2 arg3 arg4 arg5 arg6 arg7 arg8 arg9 stackdepth "
       "caller probeprov probemod probefunc probename pid tid execname zonename walltimestamp ustackdepth ucaller ppid uid gid errno threadname".split())}
STRVAR = {'probeprov', 'probemod', 'probefunc', 'probename', 'execname', 'zonename', 'threadname'}
SUBR = {'copyin': 8, 'copyinstr': 9, 'strlen': 12, 'copyout': 13, 'copyoutstr': 14, 'alloca': 15, 'copyinto': 17, 'mutex_owned': 1, 'mutex_owner': 2, 'strjoin': 23, 'basename': 25, 'rand': 0}
STRSUBR = {'copyinstr', 'strjoin', 'basename'}
AGG = dict(count=0x701, min=0x702, max=0x703, avg=0x704, sum=0x705, quantize=0x707)
OPS = {'|': 1, '^': 2, '&': 3, '<<': 4, '>>': 5, '-': 6, '+': 7, '*': 8, '/': 10, '%': 12}
BR = {'==': 18, '!=': 19, '>': 21, '>=': 23, '<': 25, '<=': 27}
LOAD = {8: 31, 16: 32, 32: 33, 64: 34}; NONE = 0xffffffff
TOK = re.compile(r'\s*(?:(0x[0-9a-fA-F]+|\d+)|("(?:[^"\\]|\\.)*")|(self->\w+|\w+)|(<<|>>|==|!=|<=|>=|&&|\|\||[-+*/%&|^()\[\],<>!=@]))')

class Difo:
    """One expression, compiled to DIF."""
    def __init__(s, prog): s.p = prog; s.code = []; s.ints = []; s.strs = b'\0'; s.vars = {}; s.r = 0
    def emit(s, op, a=0, b=0, d=0): s.code.append(op << 24 | a << 16 | b << 8 | d); return len(s.code) - 1
    def emitv(s, op, v, d): s.code.append(op << 24 | v << 8 | d)
    def reg(s):
        s.r += 1; assert s.r < 8, 'expression too complex'; return s.r
    def const(s, v, d): s.ints.append(v & (1 << 64) - 1); s.emitv(37, len(s.ints) - 1, d)
    def boolean(s, br, d):          # after a cmp or tst: d = condition
        i = s.emit(br); s.emit(14, 0, 0, d); j = s.emit(17); s.code[i] |= len(s.code); s.const(1, d); s.code[j] |= len(s.code)
    def var(s, name, store):
        k = name; scope = 1 if name.startswith('self->') else 0; vid, string = s.p.vars.setdefault(k, [None, False])
        if vid is None: vid = s.p.vars[k][0] = 0x500 + sum(1 for x in s.p.vars if x.startswith('self->') == bool(scope) and x[0] != '`') - 1
        s.vars.setdefault(k, [vid, scope, 0]); s.vars[k][2] |= 2 if store else 1; return vid, scope
    def compile(s, toks):
        s.t = toks; s.i = 0; r, string = s.expr(0); assert s.i == len(toks), ('left over', toks[s.i:]); s.emit(35, 0, 0, r); s.string = string; return s
    def peek(s): return s.t[s.i] if s.i < len(s.t) else None
    def next(s, want=None):
        x = s.peek(); s.i += 1; assert want is None or x == want, (want, x, s.t); return x
    LEV = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '<=', '>', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%']]
    def expr(s, l):
        if l == len(s.LEV): return s.unary()
        a, st = s.expr(l + 1)
        while s.peek() in s.LEV[l]:
            op = s.next()
            if op in ('&&', '||'):
                s.emit(16, a); i = s.emit(18 if op == '&&' else 19); b, _ = s.expr(l + 1); s.emit(16, b); j = s.emit(18 if op == '&&' else 19)
                s.const(1 if op == '&&' else 0, a); k = s.emit(17); s.code[i] |= len(s.code); s.code[j] |= len(s.code)
                s.const(0 if op == '&&' else 1, a); s.code[k] |= len(s.code); s.r = a; st = False; continue
            b, bs = s.expr(l + 1)
            if op in BR: s.emit(39 if st or bs else 15, a, b); s.boolean(BR[op], a)
            else: s.emit(OPS[op], a, b, a)
            s.r = a; st = False
        return a, st
    def unary(s):
        x = s.peek()
        if x == '!': s.next(); r, _ = s.unary(); s.emit(16, r); s.boolean(18, r); return r, False
        if x == '-': s.next(); r, _ = s.unary(); s.emit(6, 0, r, r); return r, False
        if x == '*':
            s.next(); s.next('('); n = int(re.match(r'uint(\d+)_t$', s.next())[1]); s.next('*'); s.next(')'); r, _ = s.unary(); s.emit(LOAD[n], r, 0, r); return r, False
        return s.prim()
    def prim(s):
        x = s.next()
        if x == '(': r = s.expr(0); s.next(')'); return r
        if x[0].isdigit(): r = s.reg(); s.const(int(x, 0), r); return r, False
        if x[0] == '"': r = s.reg(); o = len(s.strs); s.strs += x[1:-1].encode().decode('unicode_escape').encode() + b'\0'; s.emitv(38, o, r); return r, True
        if s.peek() == '(':
            s.next(); top = s.r; n = 0; string = x in STRSUBR; s.emit(51)
            while s.peek() != ')':
                r, st = s.expr(0); s.emit(48, 1 if st else 0, 0, r); s.r = top; n += 1       # pushtr type, 0 (no size register), r
                if s.peek() == ',': s.next()
            s.next(')'); r = s.reg(); s.emitv(47, SUBR[x], r); return r, string
        if x == 'uregs': s.next('['); r, _ = s.expr(0); s.next(']'); s.emit(40, 2, r, r); return r, False
        r = s.reg()
        if x in VAR:                    # the kernel looks for vtimestamp in the variable table
            s.p.vars.setdefault('`' + x, [VAR[x], x in STRVAR]); s.vars.setdefault('`' + x, [VAR[x], 0, 1]); s.emitv(41, VAR[x], r); return r, x in STRVAR
        vid, scope = s.var(x, False); s.emitv(44 if scope else 41, vid, r); return r, s.p.vars[x][1]

class Prog:
    def __init__(s): s.vars = {}; s.sec = []; s.str = b'\0'
    def section(s, ty, align, ent, data): s.sec.append((ty, align, ent, data)); return len(s.sec) - 1
    def st(s, x):
        if not x: return 0
        o = len(s.str); s.str += x.encode() + b'\0'; return o
    def difo(s, d, rtype=None):
        links = [s.section(7, 4, 4, struct.pack(f'<{len(d.code)}I', *d.code))]
        if d.ints: links.append(s.section(19, 8, 8, struct.pack(f'<{len(d.ints)}Q', *d.ints)))
        if d.vars:
            v = b''
            for name, (vid, scope, fl) in sorted(d.vars.items(), key=lambda x: (x[1][1], x[1][0])):
                o = len(d.strs); d.strs += name.split('>')[-1].strip('`').encode() + b'\0'
                v += struct.pack('<IIBBH', o, vid, 1, scope, fl) + (struct.pack('<BBBBI', 1, 0, 1, 0, 256) if s.vars[name][1] else struct.pack('<BBBBI', 0, 1, 0, 0, 8))
            links.append(s.section(9, 4, 20, v))
        if len(d.strs) > 1: links.append(s.section(8, 1, 0, d.strs))
        rt = rtype or (struct.pack('<BBBBI', 1, 0, 1, 0, 256) if d.string else struct.pack('<BBBBI', 0, 1, 0, 0, 8))
        return s.section(6, 4, 0, rt + struct.pack(f'<{len(links)}I', *links))

def lex(t):
    out = []; i = 0; t = t.strip()
    while i < len(t):
        m = TOK.match(t, i); assert m, t[i:]; out.append(m[0].strip()); i = m.end()
    return out
def split(toks, sep=','):
    out = [[]]; d = 0
    for t in toks:
        d += (t in '([') - (t in ')]') if len(t) == 1 else 0
        if t == sep and d == 0: out.append([])
        else: out[-1].append(t)
    return [x for x in out if x]

def compile_(text, opts):
    p = Prog(); aggs = {}; ecbs = []; text = re.sub(r'/\*.*?\*/', '', text, flags=re.S); pos = 0; text = text.strip()
    while pos < len(text):
        m = re.compile(r'\s*([^{/]+?)\s*(?:/(.*?)/\s*(?=\{))?\{(.*?)\}\s*', re.S).match(text, pos); assert m, text[pos:]; pos = m.end()
        pred = NONE
        if m[2]: pred = p.difo(Difo(p).compile(lex(m[2])))
        acts = b''
        def act(kind, difo=NONE, ntuple=0, arg=0):
            nonlocal acts; acts += struct.pack('<IIIIQQ', difo, NONE, kind, ntuple, arg, 0)
        for a in m[3].split(';'):
            if not a.strip(): continue
            t = lex(a)
            if t[0] == '@':
                name = t[1] if t[1] not in '[=' else ''; j = t.index('='); keys = split(t[t.index('[') + 1:j - 1]) if '[' in t[:j] else []; f = t[j + 1]; args = split(t[j + 3:-1])
                aid = aggs.setdefault(name, len(aggs) + 1); act(1, p.difo(Difo(p).compile([str(aid)])))
                for k in keys: act(1, p.difo(Difo(p).compile(k)))
                act(AGG[f], p.difo(Difo(p).compile(args[0])) if args else NONE, len(keys) + 1)
            elif t[0] in ('stack', 'ustack', 'exit') and len(t) > 1 and t[1] == '(':
                n = int(t[2], 0) if t[2] != ')' else 20
                if t[0] == 'exit': act(2, p.difo(Difo(p).compile([str(n)]), struct.pack('<BBBBI', 0, 1, 0, 0, 4)))
                else: act(0x401 if t[0] == 'stack' else 0x101, arg=n)
            elif len(t) > 2 and t[1] == '=':
                d = Difo(p); d.t = t[2:]; d.i = 0; r, st = d.expr(0); assert d.i == len(d.t)
                if t[0] in p.vars: assert p.vars[t[0]][1] == st
                else: p.vars[t[0]] = [None, st]
                vid, scope = d.var(t[0], True); d.emitv(45 if scope else 42, vid, r); d.emit(35, 0, 0, r); d.string = False
                act(1, p.difo(d, struct.pack('<BBBBI', 0, 1, 0, 0, 0)))
            else: act(1, p.difo(Difo(p).compile(t)))
        asec = p.section(5, 8, 32, acts) if acts else NONE
        for pr in m[1].split(','):
            f = (['', '', ''] + pr.strip().split(':'))[-4:]
            if len(pr.strip().split(':')) == 1: f = ['', '', '', pr.strip()]
            ecbs.append((f, pred, asec))
    for f, pred, asec in ecbs:
        x = [p.st(q) for q in f]; ps = p.section(4, 4, 0, struct.pack('<6I', NONE - 1, *x, 0)); p.section(3, 8, 0, struct.pack('<IIIIQ', ps, pred, asec, 0, 0))
    if opts: p.section(14, 8, 16, b''.join(struct.pack('<IIQ', k, NONE, v) for k, v in opts))
    strs = p.section(8, 1, 0, p.str); p.sec = [(t, a, e, struct.pack('<I', strs) + d[4:] if t == 4 else d) for t, a, e, d in p.sec]
    off = 64 + 32 * len(p.sec); heads = b''; body = b''
    for t, a, e, d in p.sec:
        pad = -(off + len(body)) % max(a, 8); body += bytes(pad); heads += struct.pack('<IIIIQQ', t, a, 1, e, off + len(body), len(d)); body += d
    tot = off + len(body)
    return struct.pack('<4sBBBBBB6xIIIIQQQQ', b'\x7fDOF', 2, 1, 2, 2, 8, 8, 0, 64, 32, len(p.sec), 64, tot, tot, 0) + heads + body

if __name__ == '__main__':
    out = open(sys.argv[2], 'w'); only = sys.argv[3].split(',') if len(sys.argv) > 3 else None; n = 0; tab = []
    for b in re.split(r'^== ', open(sys.argv[1]).read(), flags=re.M)[1:]:
        head, text = b.split('\n', 1); name, ms, *o = head.split(); size = dict(bufsize=1 << 20, aggsize=1 << 20)
        for x in o: k, v = x.split('='); size[k] = int(v, 0)
        if only and name not in only: continue
        idx = dict(bufsize=0, aggsize=3, dynvarsize=2, strsize=6, bufpolicy=1, stackframes=13, destructive=18)
        d = compile_(text, [(idx[k], v) for k, v in size.items() if k in idx]); n += 1
        out.write(f'static const unsigned char dof_{n}[] __attribute__((aligned(8))) = {{{",".join(map(str, d))}}};\n')
        esc = text.strip().replace('\\', '\\\\').replace('"', '\\"').replace('\n', '\\n'); tab.append(f'\t{{ "{name}", "{esc}", dof_{n}, {ms} }},\n')
    out.write('static const struct test { const char *name, *text; const unsigned char *dof; int ms; } tests[] = {\n' + ''.join(tab) + '};\n')

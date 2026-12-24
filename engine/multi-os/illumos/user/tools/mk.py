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
"""A small reader for illumos dmake makefiles: variables, includes,
conditional (:=) assignments and rule headers.  It runs no commands."""
import os, re

class Mk:
    def __init__(self, src, path, preset=None, overlay=None, master=True):
        self.src = src
        self.overlay = overlay
        self.v = {}
        self.cond = []       # (target text, var, op, value)
        self.rules = []      # (targets, prereqs, [recipe])
        self.dir = os.path.dirname(os.path.abspath(path))
        self.fixed = {'SRC': src, 'MACH': 'aarch64', 'MACH64': 'aarch64',
                      'ROOT': '@ROOT@', 'NATIVE_MACH': 'aarch64', 'CURDIR': self.dir}
        if preset:
            self.fixed.update(preset)
        self.seen = []
        self.missing = []
        self.read(path)

    # -- file reading
    def real(self, p):
        p = os.path.normpath(p)
        if self.overlay and p.startswith(self.src + '/'):
            o = os.path.join(self.overlay, os.path.relpath(p, self.src))
            if os.path.exists(o):
                return o
        return p

    def read(self, path):
        p = self.real(path)
        if not os.path.exists(p):
            self.missing.append(path)
            return
        self.seen.append(path)
        with open(p, encoding='utf-8', errors='replace') as f:
            raw = f.read().split('\n')
        lines = []
        i = 0
        while i < len(raw):
            l = raw[i]
            if l.startswith('#'):
                # a comment also continues over a backslash
                while l.endswith('\\') and i + 1 < len(raw):
                    i += 1
                    l = raw[i]
                i += 1
                continue
            tab = l.startswith('\t')
            while l.endswith('\\') and i + 1 < len(raw):
                i += 1
                nxt = raw[i]
                l = l[:-1].rstrip() + ' ' + nxt.strip()
            lines.append((tab, l))
            i += 1
        cur = None
        for tab, l in lines:
            if tab:
                if cur is not None:
                    cur[2].append(l[1:])
                continue
            if not l.strip():
                continue
            m = re.match(r'\s*include\s+(.*)$', l)
            if m:
                inc = self.x(m.group(1).split('#')[0].strip())
                if not os.path.isabs(inc):
                    inc = os.path.join(self.dir, inc)
                self.read(inc)
                cur = None
                continue
            # $(X_BLD)FOO= : prefix that may expand to a comment sign
            m = re.match(r'(\$\([A-Z0-9_a-z]*(?:BLD|BUILD32|BUILD64|JAVA|PROTO|PERL|PERL32|PERL64|BINS)[A-Z0-9_]*\))\s*(.*)$', l)
            if m:
                pre = self.x(m.group(1))
                if pre.strip().startswith('#'):
                    cur = None
                    continue
                l = m.group(2)
            elif re.match(r'\$\((BUILD32|BUILD64)\)', l):
                m = re.match(r'(\$\(BUILD(?:32|64)\))\s*(.*)$', l)
                if self.x(m.group(1)).strip().startswith('#'):
                    cur = None
                    continue
                l = m.group(2)
            l = re.sub(r'(^|[^\\])#.*$', r'\1', l).replace('\\#', '#')
            # conditional assignment
            m = re.match(r'((?:[^=$]|\$\([^)]*\)|\$[^(])*?)\s*:=\s*(\S+?)\s*(\+?=)\s*(.*)$', l)
            if m:
                self.cond.append((m.group(1), m.group(2), m.group(3), m.group(4).strip()))
                cur = None
                continue
            m = re.match(r'([A-Za-z0-9_.@/\-]*(?:\$\([^)]*\))?[A-Za-z0-9_.\-]*)\s*(\+?=|:sh\s*=)\s*(.*)$', l)
            if m and ':' not in m.group(1):
                n = self.x(m.group(1)) if '$' in m.group(1) else m.group(1)
                op, val = m.group(2), m.group(3).strip()
                if n in self.fixed:
                    pass
                elif op == '+=':
                    self.v[n] = (self.v.get(n, '') + ' ' + val).strip()
                elif op == '=':
                    # self reference "A = $(A) x" is a loop in make; expand now
                    if '$(%s)' % n in val:
                        val = val.replace('$(%s)' % n, self.v.get(n, ''))
                    self.v[n] = val
                cur = None
                continue
            if ':' in l:
                # split on first ':' outside $()
                d = 0
                for k, c in enumerate(l):
                    if c in '({': d += 1
                    elif c in ')}': d -= 1
                    elif c == ':' and d == 0:
                        break
                else:
                    cur = None
                    continue
                t, p = l[:k], l[k+1:]
                cur = (t.strip(), p.lstrip(':').strip(), [])
                self.rules.append(cur)
            else:
                cur = None

    # -- expansion
    def get(self, n, loc=None):
        if loc and n in loc:
            return loc[n]
        if n in self.fixed:
            return self.fixed[n]
        return self.v.get(n, '')

    def x(self, s, loc=None, depth=0):
        if depth > 40:
            raise RecursionError(s)
        out = []
        i = 0
        while i < len(s):
            c = s[i]
            if c == '$' and i + 1 < len(s):
                n = s[i+1]
                if n == '$':
                    out.append('$'); i += 2; continue
                if n in '({':
                    close = ')' if n == '(' else '}'
                    d = 1; j = i + 2
                    while j < len(s) and d:
                        if s[j] == n: d += 1
                        elif s[j] == close: d -= 1
                        j += 1
                    body = s[i+2:j-1]
                    out.append(self.ref(body, loc, depth + 1))
                    i = j; continue
                out.append('$' + n); i += 2; continue
            out.append(c); i += 1
        return ''.join(out)

    def ref(self, body, loc, depth):
        # name[:mod]
        d = 0; k = None
        for q, c in enumerate(body):
            if c in '({': d += 1
            elif c in ')}': d -= 1
            elif c == ':' and d == 0:
                k = q; break
        if k is None:
            name, mod = body, None
        else:
            name, mod = body[:k], body[k+1:]
        name = self.x(name, loc, depth)
        val = self.x(self.get(name, loc), loc, depth)
        if mod is None:
            return val
        if '=' in mod:
            a, b = mod.split('=', 1)
            a = self.x(a, loc, depth); b = self.x(b, loc, depth)
            res = []
            for w in val.split():
                if '%' in a:
                    p, s = a.split('%', 1)
                    if w.startswith(p) and w.endswith(s) and len(w) >= len(p) + len(s):
                        st = w[len(p):len(w)-len(s)] if s else w[len(p):]
                        res.append(b.replace('%', st))
                    else:
                        res.append(w)
                elif w.endswith(a):
                    res.append(w[:len(w)-len(a)] + b)
                else:
                    res.append(w)
            return ' '.join(res)
        return val

    def words(self, n, loc=None):
        return self.x('$(%s)' % n, loc).split()

    def for_target(self, target):
        """Local values that conditional assignments give for one target."""
        loc = {}
        for t, var, op, val in self.cond:
            hit = False
            for w in self.x(t).split():
                if w == target or ('%' in w and re.fullmatch(re.escape(w).replace('%', '.+'), target)):
                    hit = True
            if hit:
                if op == '+=':
                    loc[var] = (loc.get(var, self.v.get(var, '')) + ' ' + val).strip()
                else:
                    loc[var] = val
        return loc

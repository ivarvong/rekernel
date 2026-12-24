#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Builds the illumos arm64 kernel on Linux, by asking illumos's own Makefiles (through GNU make -n)
how each file is compiled, and running that with a cross gcc.

  build.py SRC OUT [-j N] [unit ...]      e.g. build.py GATE/usr/src out

SRC is usr/src of illumos-gate and is never written to; OUT/tree is a hard-linked copy with the overlay on top.
A unit is a directory below uts, like aarch64/specfs. Without units, everything in modules.txt is built."""
import os, re, sys, shlex, subprocess, struct, shutil, concurrent.futures as cf, hashlib, json
HERE = os.path.dirname(os.path.abspath(__file__))
args = sys.argv[1:]; J = 2
if '-j' in args: i = args.index('-j'); J = int(args[i+1]); del args[i:i+2]
SRC, OUT, only = os.path.abspath(args[0]), os.path.abspath(args[1]), args[2:]
TREE = OUT + '/tree/usr/src'; UTS = TREE + '/uts'
X = os.environ.get('CROSS', 'aarch64-linux-gnu-'); CC = os.environ.get('CC', X + 'gcc-14')
OVERLAY = os.environ.get('OVERLAY', HERE + '/overlay').split(':')
# Two options exist only in illumos's own gcc. -msave-args saves arguments on the stack for debuggers: left out.
# -fno-clone-functions keeps functions whole: these two of stock gcc's options do that.
REPLACE = {'-msave-args': [], '-fno-clone-functions': ['-fno-ipa-sra', '-fno-partial-inlining']}

def sh(cmd, **k):
    r = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors='replace', **k)
    if r.returncode: sys.exit(f"FAILED: {cmd if isinstance(cmd, str) else ' '.join(cmd)}\n{r.stdout[-6000:]}")
    return r.stdout

def tree():
    if not os.path.isdir(UTS):
        for d in ['uts', 'common', 'contrib/libfdt', 'contrib/zlib', 'data/consfonts']:
            if os.path.isdir(f'{SRC}/{d}'): os.makedirs(os.path.dirname(f'{TREE}/{d}'), exist_ok=True); sh(['cp', '-al', f'{SRC}/{d}', f'{TREE}/{d}'])
        sh(f'cp -al {SRC}/Makefile.* {TREE}/', shell=True)
        print(sh([sys.executable, HERE + '/mkfix.py', TREE]).strip())
    for ov in OVERLAY:                          # files that replace or add to the source, same relative path below usr/src
        for d, _, fs in os.walk(ov):
            for f in fs:
                s = os.path.join(d, f); t = f'{TREE}/{os.path.relpath(s, ov)}'; new = open(s, 'rb').read()
                if not os.path.exists(t) or open(t, 'rb').read() != new:
                    os.makedirs(os.path.dirname(t), exist_ok=True)
                    if os.path.exists(t): os.unlink(t)
                    open(t, 'wb').write(new)
    awk = 'mawk'; os_ = UTS + '/common/os'; s = UTS + '/common/sys'
    if not os.path.exists(os_ + '/priv_const.c'):
        for out, var in [(os_ + '/priv_const.c', 'cfile'), (s + '/priv_const.h', 'privhfile'), (s + '/priv_names.h', 'pubhfile')]:
            sh(f"{awk} -f {os_}/privs.awk {var}={out} {os_}/priv_defs", shell=True)

    for d, f, fl in [('rpc', 'key_prot', '-C'), ('rpc', 'pmap_prot', '-M'), ('rpc', 'rpc_sztypes', '-C'), ('rpc', 'rpcb_prot', '-M'), ('rpcsvc', 'autofs_prot', '-C'), ('rpcsvc', 'nlm_prot', '-C -M'), ('rpcsvc', 'sm_inter', '-C -M'), ('rpcsvc', 'nsm_addr', '-C'), ('rpcsvc', 'idmap_prot', '-C -M -N')]:
        t = f'{UTS}/common/{d}/{f}.h'      # Linux's rpcgen in place of illumos's
        if not os.path.exists(t): sh(f'cd {UTS}/common/{d} && rpcgen {fl} -h {f}.x | sed {"-e '/^extern/d'" if f == 'pmap_prot' else ''} -e "s/u_quad_t/u_longlong_t/g;/pthread.h/d;s/^#ifdef 1/#if 1/;s/\\bquad_t/longlong_t/g" > {f}.h', shell=True)

def make(unit, target, q=None):
    m = ['make', '-k', '--no-print-directory', '-f', 'Makefile', '-f', HERE + '/q.mk', f'SRC={TREE}', 'MACH=aarch64', 'MACH64=aarch64', 'NATIVE_MACH=i386', 'BUILD_TYPE=OBJ64', 'POUND_SIGN=#', 'RELEASE=5.11', 'VERSION=arm64-gate', 'NOT_RELEASE_BUILD=#']
    m += ['-s', 'Q=' + q, 'q-print'] if q else ['-n', target]
    return subprocess.run(m, cwd=f'{UTS}/{unit}', stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True).stdout

def cw(a):
    """What illumos's compiler driver (tools/cw/cw.c) does with its flags."""
    pre = ['-finline', '-fno-inline-functions', '-fno-builtin', '-fno-asm', '-nodefaultlibs', '-D__sun', '-w']; out = []; i = 0
    while i < len(a):
        x = a[i]
        if x.startswith('-_gcc=') or x.startswith('-_gnu='):
            x = x.split('=', 1)[1]
            if x in REPLACE: out += REPLACE[x]
            elif not (x.startswith('-W') and not x.startswith(('-Wa,', '-Wp,'))): out.append(x)
        elif x.startswith(('-_', '-err')) or x in ('-v', '-g'): pass
        elif x == '-xc99=%all': out.append('-std=gnu99')
        elif x == '-xc99=%none': out.append('-std=gnu89')
        elif x.startswith('-xO'): out += ['-fno-strict-aliasing', '-fno-unit-at-a-time', '-fno-optimize-sibling-calls', '-O2']
        elif x == '-Y': i += 1; out += ['-nostdinc', '-I' + a[i][2:]]
        elif x in ('-D_KERNEL', '-D_BOOT'): out += [x, '-ffreestanding']
        else: out.append(x)
        i += 1
    return pre + ['-g', '-gdwarf-4', '-fno-pie', '-fno-unwind-tables', '-fno-asynchronous-unwind-tables', '-fno-stack-clash-protection', '-mbranch-protection=none', '-U_FORTIFY_SOURCE', '-Ulinux', '-U__linux__', '-U__linux', '-U__gnu_linux__', '-U__unix', '-Uunix', '-fdebug-prefix-map=' + OUT + '=.'] + out

def need(out, dep, cmd):
    """Has anything that this file was made from changed?"""
    tag = out + '.cmd'
    if not os.path.exists(out) or not os.path.exists(tag) or open(tag).read() != cmd: return True
    t = os.path.getmtime(out)
    if not os.path.exists(dep): return True
    for f in re.sub(r'\\\n', ' ', open(dep).read()).split(':', 1)[1].split():
        if not os.path.exists(f) or os.path.getmtime(f) > t: return True
    return False

def compile_one(job):
    cmd, cwd, out = job; dep = out + '.d'; text = ' '.join(map(shlex.quote, cmd))
    if not need(out, dep, text): return None
    os.makedirs(os.path.dirname(out), exist_ok=True)
    r = subprocess.run(cmd + ['-MD', '-MF', dep], cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors='replace')
    if r.returncode: return f'--- {out}\n{r.stdout[:3000]}'
    d = open(dep).read(); open(dep, 'w').write(re.sub(r'(?<=[ \n])(\.[^ \n\\]*)', lambda m: os.path.normpath(os.path.join(cwd, m[1])), d))
    open(out + '.cmd', 'w').write(text); return None

def assym(unit, objdir):
    """assym.h: the constants that assembler files need, taken from the compiler's own output."""
    q = dict(l.split('=', 1) for l in make(unit, '', 'GENASSYM_CF CPPFLAGS').splitlines() if '=' in l)
    if not q.get('GENASSYM_CF'): return
    cwd = f'{UTS}/{unit}'; cf_ = f"{cwd}/{q['GENASSYM_CF']}"; h = f'{objdir}/assym.h'
    c = ['#define offsetof(type, member) __builtin_offsetof(type, member)']; k = 0; struct_ = ''; body = False
    for l in open(cf_):
        w = l.split()
        if not w or w[0].startswith('#'): continue
        if w[0] == 'include':
            if body: c.append('}'); body = False
            c.append('#' + l.strip()); continue
        if w[0] in ('if', 'ifdef', 'ifndef', 'else', 'elif', 'endif'): c.append('#' + l.strip()); continue
        if w[0] == 'struct': struct_ = w[1]; name, val = w[1] + '_SIZEOF', f'sizeof(struct {w[1]})'
        elif w[0] == 'member': name, val = w[1], f'offsetof(struct {struct_}, {w[2] if len(w) > 2 else w[1]})'
        elif w[0] == 'export': name = val = w[1]
        elif w[0] == 'define': name = w[1]; val = l.split(None, 2)[2].strip()
        else: sys.exit('genassym: ' + l)
        if not body: k += 1; c.append(f'void f{k}(void);\nvoid f{k}(void) {{'); body = True
        c.append(f'__asm__("XYZZY {name} %0" : : "n" ((long)({val})));')
    if body: c.append('}')
    os.makedirs(objdir, exist_ok=True); src = f'{objdir}/assym_gen.c'; new = '\n'.join(c) + '\n'
    if not os.path.exists(src) or open(src).read() != new: open(src, 'w').write(new)
    cmd = [CC] + cw(shlex.split(q['CPPFLAGS']) + ['-xc99=%all', '-_gcc=-mgeneral-regs-only', '-_gcc=-mcmodel=large']) + ['-S', '-o', objdir + '/assym_gen.s', src]
    e = compile_one((cmd, cwd, objdir + '/assym_gen.s'))
    if e: sys.exit(e)
    s = ''.join(f'#define {m[1]} {m[2].replace("#", "").replace("$", "")}\n' for m in re.finditer(r'XYZZY (\S+) (\S+)', open(objdir + '/assym_gen.s').read()))
    if not os.path.exists(h) or open(h).read() != s: open(h, 'w').write(s)

def jobs(unit, target):
    """All compiler calls that make would run for this target."""
    cwd = f'{UTS}/{unit}'; odir = f'{OUT}/obj/{unit}'; res = []
    fix = lambda p: f'{odir}/{os.path.normpath(p)}'
    gen = set()
    text = re.sub(r'\\\n', ' ', make(unit, target))
    for l in text.splitlines():
        if 'vtfontcvt' in l and '-f source' in l:
            w = shlex.split(l); o = fix(w[w.index('-o') + 1]); gen.add(os.path.normpath(w[w.index('-o') + 1]))
            if not os.path.exists(o): os.makedirs(os.path.dirname(o), exist_ok=True); sh([OUT + '/vtfontcvt', '-f', 'source', '-o', o, w[-1]])
            continue
        if '/bin/i386/cw' not in l or ' -c ' not in l: continue
        l = l.replace('`echo 5.11 | sed -e \'s/ /_/g\'`', '5.11').replace('`echo arm64-gate | sed -e \'s/ /_/g\'`', 'arm64-gate')
        w = shlex.split(l); a = w[len(w) - 1 - w[::-1].index('--') + 1:]
        o = a[a.index('-o') + 1]; s = a[-1]
        if os.path.basename(s) in ('dboot.s', 'dtracestubs.s'): continue
        a = a[:a.index('-o')] + a[a.index('-o') + 2:-1]
        s = fix(s) if os.path.normpath(s) in gen else s
        inc = ['-I' + odir + '/obj64']
        lang = ['-x', 'assembler-with-cpp'] if s.endswith('.s') else []
        res.append(([CC] + cw(a) + inc + lang + [s, '-o', fix(o)], cwd, fix(o)))
    return res

def compile_all(js):
    bad = []; n = 0
    with cf.ThreadPoolExecutor(J) as ex:
        for e in ex.map(compile_one, js):
            if e: bad.append(e)
    if bad: print('\n'.join(bad[:12])); sys.exit(f'{len(bad)} of {len(js)} files failed')

# ---- ELF: a kernel module is a relocatable file with a .dynamic section that names what it depends on
def add_dynamic(path, needed, ignmuldef=False):
    b = bytearray(open(path, 'rb').read()); eh = struct.unpack_from('<16sHHIQQQIHHHHHH', b)
    shoff, shnum, shstr = eh[6], eh[12], eh[13]
    sh_ = [list(struct.unpack_from('<IIQQQQIIQQ', b, shoff + 64 * i)) for i in range(shnum)]
    names = bytes(b[sh_[shstr][4]:sh_[shstr][4] + sh_[shstr][5]]); base = len(names); names += b'.dynamic\0.dynstr\0'
    st = b'\0'; dyn = b''
    for n in needed: dyn += struct.pack('<QQ', 1, len(st)); st += n.encode() + b'\0'
    if ignmuldef: dyn += struct.pack('<QQ', 0x6ffffffb, 0x40000)
    dyn += struct.pack('<QQ', 0, 0)
    # what is left of GNU as's $x and $d, which relocations name, keeps its place and loses its name
    sy = next(s for s in sh_ if s[1] == 2); nm = sh_[sy[6]][4]
    for i in range(sy[4], sy[4] + sy[5], 24):
        k = nm + struct.unpack_from('<I', b, i)[0]
        if bytes(b[k:k + 3]) in (b'$x\0', b'$d\0'): struct.pack_into('<I', b, i, 0)
    def put(x):
        while len(b) % 8: b.append(0)
        o = len(b); b.extend(x); return o
    sh_[shstr][4] = put(names); sh_[shstr][5] = len(names)
    sh_.append([base, 6, 0, 0, put(dyn), len(dyn), shnum + 1, 0, 8, 16])
    sh_.append([base + 9, 3, 0, 0, put(st), len(st), 0, 0, 1, 0])
    o = put(b''.join(struct.pack('<IIQQQQIIQQ', *s) for s in sh_))
    struct.pack_into('<Q', b, 40, o); struct.pack_into('<H', b, 60, len(sh_)); open(path, 'wb').write(b)

def newer(out, deps): return not os.path.exists(out) or any(os.path.getmtime(d) > os.path.getmtime(out) for d in deps)

def module(unit):
    q = dict(l.split('=', 1) for l in make(unit, '', 'MODULE OBJECTS LDFLAGS ROOTMODULE ROOTLINK SRC_CONFFILE').splitlines() if '=' in l)
    mod = q['MODULE'] or os.path.basename(unit); objs = q['OBJECTS'].split(); od = f'{OUT}/obj/{unit}'
    cwd = f'{UTS}/{unit}'
    if os.path.exists(cwd):
        if '/genunix' in unit: assym(unit, od + '/obj64')
    # make takes several goals, so ask once for all objects
    text_jobs = jobs_many(unit, objs); compile_all(text_jobs)
    have = {j[2] for j in text_jobs}; files = [f'{od}/{os.path.normpath(o)}' for o in objs]
    lost = [f for f in files if f not in have]
    if lost: sys.exit(f'{unit}: make has no rule for {lost}')
    dst = OUT + '/root' + q['ROOTMODULE'].replace('/proto', '', 1); os.makedirs(os.path.dirname(dst), exist_ok=True)
    if newer(dst, files + [HERE + '/build.py']):          # the link steps are in this file
        full = f'{od}/{mod}.debug'; sh([X + 'ld', '-r', '-z', 'noexecstack', '-o', full] + files); tmp = f'{od}/{mod}.tmp'
        sh([X + 'objcopy', '--strip-debug', '-R', '.comment', '-R', '.note.GNU-stack', full, tmp])
        # GNU as marks code and data with thousands of symbols called $x and $d, and krtld's hash table takes time in the square of equal names
        sh([X + 'objcopy', '-w', '--strip-unneeded-symbol=$[xd]*', tmp])
        lf = q['LDFLAGS'].split(); nd = [lf[i+1] if x == '-N' else x[2:] for i, x in enumerate(lf) if x.startswith('-N')]
        add_dynamic(tmp, nd, 'ignmuldef' in q['LDFLAGS'] or '-zmuldefs' in q['LDFLAGS']); os.replace(tmp, dst)
    for l in q.get('ROOTLINK', '').split():             # the same module under a second name
        l = OUT + '/root' + l.replace('/proto', '', 1); os.makedirs(os.path.dirname(l), exist_ok=True)
        if not os.path.exists(l) or not os.path.samefile(l, dst):
            if os.path.exists(l): os.unlink(l)
            os.link(dst, l)
    conf = q.get('SRC_CONFFILE', ''); c = os.path.normpath(f'{cwd}/{conf}') if conf else ''
    if c and os.path.isfile(c): shutil.copyfile(c, re.sub(r'/aarch64/([^/]+)$', r'/\1', dst) + '.conf')
    return dst, len(files)

def jobs_many(unit, objs):
    global make
    old = make
    def mk(u, t, q=None): return old(u, t, q) if q else run_goals(u, objs)
    make = mk
    try: return jobs(unit, '')
    finally: make = old
def run_goals(unit, goals):
    m = ['make', '-k', '--no-print-directory', '-f', 'Makefile', f'SRC={TREE}', 'MACH=aarch64', 'MACH64=aarch64', 'NATIVE_MACH=i386', 'BUILD_TYPE=OBJ64', 'POUND_SIGN=#', 'RELEASE=5.11', 'VERSION=arm64-gate', 'NOT_RELEASE_BUILD=#', 'ROOT=/proto', '-n'] + goals
    return subprocess.run(m, cwd=f'{UTS}/{unit}', stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True).stdout

if __name__ == '__main__':
    tree()
    units = only or [l.split('#')[0].strip() for l in open(HERE + '/modules.txt') if l.split('#')[0].strip()]
    failed = []
    for u in units:
        if u == 'armv8/unix':
            import unix; unix.build(sys.modules['__main__']); continue
        try: d, n = module(u)
        except SystemExit as e: failed.append(u); print(f'{u}: {e}', flush=True); continue
        print(f'{u}: {n} files -> {os.path.relpath(d, OUT)} {os.path.getsize(d)}', flush=True)
    if failed: sys.exit('failed: ' + ' '.join(failed))

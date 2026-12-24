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
"""Cross-build a small illumos arm64 userland on Linux.  See README.md."""
import sys
from blib import *
from gen import *
from link import *

LIBS = BLD + '/lib'
steps = {}
def step(f):
    steps[f.__name__] = f
    return f

def pics(c):
    return [p[5:] for p in c.mk.words('PICS')]

HC = ROOT + '/hostcompat'
HOSTCC = ('gcc -O1 -w -std=gnu99 -fpermissive -D_GNU_SOURCE -I%s -I%s/sgs -idirafter %s/cmd/sgs/include '
          '-include hostcompat.h ' % (HC, HC, SRC))

@step
def hosttools():
    """Build tools of the gate that run on the build machine."""
    b = HOSTT + '/bin/'
    os.makedirs(b, exist_ok=True)
    # headers of the gate that the host tools need, next to stand-ins of our own
    u = 'uts/common/sys/'
    for d, names in (('sys', [u + 'avl.h', u + 'avl_impl.h']),
                     ('ctf/sys', [u + x + '.h' for x in 'elf elf_386 elf_amd64 elf_SPARC elf_aarch64 elf_notes elftypes link ctf ctf_api machelf list list_impl avl avl_impl'.split()]),
                     ('ctf', ['head/elf.h', 'head/libelf.h', 'head/gelf.h', 'head/ar.h', 'head/macros.h', 'lib/libctf/common/libctf.h', 'common/elfcap/elfcap.h'])):
        for n in names:
            l = '%s/%s/%s' % (HC, d, os.path.basename(n))
            if os.path.lexists(l) and os.readlink(l) != SRC + '/' + n: os.unlink(l)
            if not os.path.lexists(l): os.symlink(SRC + '/' + n, l)
    S = SRC + '/cmd/sgs'
    if not os.path.exists(b + 'rpcgen'):
        sh(HOSTCC.replace('gnu99', 'gnu89') + '-o %srpcgen %s/cmd/rpcgen/*.c' % (b, SRC))
    if not os.path.exists(b + 'sgsmsg'):
        sh(HOSTCC + '-o {b}sgsmsg {s}/tools/sgs/sgsmsg/sgsmsg.c {s}/cmd/sgs/common/assfail.c '
           '{s}/cmd/sgs/common/findprime.c {s}/cmd/sgs/common/string_table.c {s}/common/avl/avl.c'.format(b=b, s=SRC))
    # yacc and lex print wide strings with %ws and %wc, which glibc spells %ls and %lc
    for t, srcs in (('yacc', 'y1 y2 y3 y4'), ('lex', 'main sub1 sub2 sub3 header')):
        if os.path.exists(b + t): continue
        d = HOSTT + '/' + t
        os.makedirs(d, exist_ok=True)
        for f in os.listdir(S + '/%s/common' % t):
            x = open(S + '/%s/common/%s' % (t, f), encoding='latin-1').read()
            if t == 'lex': x = re.sub(r'\bindex\(', 'lex_index(', x)
            x = x.replace('(CHR *)"%%"', '(CHR *)L"%%"')   # reads a narrow string as wide
            write(d + '/' + f, x.replace('%ws', '%ls').replace('%wc', '%lc').replace('*errorf = {stderr}', '*errorf')
                  .replace('\tsargv = argv;', '\terrorf = stderr;\n\tmallopt(M_MMAP_MAX, 0);\n\tsargv = argv;'))
        cs = [x + '.c' for x in srcs.split()]
        if t == 'lex':
            sh('%syacc -P %s/yacc/common/yaccpar -d parser.y' % (b, S), cwd=d)
            cs.append('y.tab.c')
        # lex keeps pointers in ints: link it low and keep malloc on the brk heap
        sh(HOSTCC + ('-include malloc.h -no-pie ' if t == 'lex' else '') + '-I. -o %s%s %s' % (b, t, ' '.join(cs)), cwd=d)

@step
def headers():
    print(sh('python3 %s/tools/headers.py %s %s/hdr %s' % (ROOT, SRC, BLD, OVL)).strip())

@step
def crt():
    c = Comp('lib/crt/aarch64/Makefile', 'crt')
    js = Set()
    c.objects(['crti.o', 'crtn.o', 'values-Xa.o', 'values-xpg6.o', 'mach-crt1.o', 'common-crt.o'], js, prefix='')
    js.go('crt')
    p = c.bld + '/pics/'
    sh('%sld -r %smach-crt1.o %scommon-crt.o -o %scrt1.o' % (T, p, p, p))

@step
def libc():
    c = Comp('lib/libc/aarch64/Makefile', 'libc')
    g = SRC + '/lib/libc/port/gen/'
    if not os.path.exists(c.gen + '/errlst.c'):
        sh('awk -f %serrlist.awk < %serrlist' % (g, g), cwd=c.gen)
    a = genassym(c, SRC + '/lib/libc/aarch64/genassym.cf', c.gen + '/assym.h')
    write(c.bld + '/assym.h', open(a).read())    # tls_get_addr.S says <../assym.h>
    js = Set()
    o = c.objects(pics(c), js)
    js.go('libc')
    archive(c.bld + '/libc_pic.a', o)
    archive(c.bld + '/libc_pic.a', o)

def sgsmsg(comp, name, hdr, data, arr, msgs):
    """The gate's message compiler: %.msg -> %.h + %.c"""
    if all(uptodate(comp.gen + '/' + data, [arr] + msgs, msgs)[:1]) and os.path.exists(comp.gen + '/' + hdr):
        return
    rc, txt = run([HOSTT + '/bin/sgsmsg', '-i', SRC + '/cmd/sgs/messages/sgs.ident', '-h', hdr,
                   '-d', data, '-n', arr] + msgs, cwd=comp.gen)
    if rc: raise Failure('sgsmsg %s: %s' % (name, txt))
    open(comp.gen + '/' + data + '.cmd', 'w').write(uptodate(comp.gen + '/' + data, [arr] + msgs)[1])

def archive(out, objs):
    if os.path.exists(out): os.unlink(out)
    sh('%sar crs %s %s' % (T, out, ' '.join(objs)))
    return out

SGS = SRC + '/cmd/sgs'

@step
def libconv():
    c = Comp('cmd/sgs/libconv/aarch64/Makefile', 'libconv')
    com = SGS + '/libconv/common/'
    names = [o[:-6] for o in c.mk.words('BLTOBJS')]
    if not os.path.exists(c.gen + '/report_bufsize.h'):
        sh('perl %s/tools/libconv_mk_report_bufsize.pl 8000' % SGS, cwd=c.gen)
        # the script writes into the directory it runs in
    for n in names:
        sgsmsg(c, n, n + '_msg.h', n + '_msg.c', 'sgs_msg_libconv_' + n, [com + n + '.msg'])
    write(c.gen + '/vernote.s', """	.section	.rodata, "a"
	.globl	link_ver_string
	.type	link_ver_string, %object
link_ver_string:
	.string	"5.11-1.1790 (illumos sources, cross-built with GNU tools)"
	.size	link_ver_string, .-link_ver_string
""")
    js = Set()
    o = c.objects(pics(c), js)
    js.go('libconv')
    archive(c.bld + '/libconv.a', o)

def undefined(objs):
    """Undefined and defined symbols of a set of objects and archives."""
    rc, t = run([T + 'nm', '-A', '-P'] + list(objs))
    u, d = {}, set()
    for l in t.split('\n'):
        w = l.split()
        if len(w) < 3: continue
        n, k = w[-2:] if len(w) == 3 else w[1:3]
        if k in 'Uwv': u.setdefault(n, set()).add(l.split(':')[0])
        elif k.isupper(): d.add(n)
    return {k: v for k, v in u.items() if k not in d}, d

@step
def rtld():
    c = Comp('cmd/sgs/rtld/aarch64/Makefile', 'rtld')
    r = SGS + '/rtld/common/'
    sgsmsg(c, 'rtld', 'msg.h', 'msg.c', 'rtld_msg', [r + m for m in ('rtld.msg', 'rtld.aarch64.msg', 'rtld.32.msg', 'rtld.64.msg')])
    js = Set()
    o = c.objects(pics(c), js)
    js.go('rtld')
    # liblddbg (LD_DEBUG), libld and librtld (dldump, relocatable objects) are
    # separate objects that ld.so.1 loads on demand.  They are not built here:
    # their entry points become functions that return 0.
    lc = [BLD + '/obj/libconv/libconv.a', BLD + '/obj/libc/libc_pic.a']
    rc, t = run([T + 'ld', '-shared', '-o', c.bld + '/probe', '--no-undefined', '-Bsymbolic'] + o + lc)
    un = sorted(set(re.findall(r"undefined reference to `(\w+)'", t)))
    un = [u for u in un if u not in ('_init', '_fini')]    # from crti.o
    ok = [u for u in un if re.match(r'(Dbg_|Dbg64_|ld64_|rt_dldump$)', u)]
    if set(un) - set(ok): raise Failure('ld.so.1 undefined: %s' % (set(un) - set(ok)))
    st = write(c.gen + '/stubs.s', '\t.text\n' + ''.join(
        '\t.globl %s\n\t.hidden %s\n\t.type %s, %%function\n%s:\n' % (u, u, u, u) for u in ok) + '\tmov x0, #0\n\tret\n')
    sh('%sas %s -o %s/stubs.o' % (T, st, c.bld))
    write(c.bld + '/stubbed.txt', '\n'.join(ok) + '\n')
    cr = BLD + '/obj/crt/pics/'
    out = LIBS + '/ld.so.1'
    # order: boot.o first is not needed, _rt_boot is the entry point
    shlib(out, '/lib/ld.so.1', o + [c.bld + '/stubs.o'], lc, mapf=SGS + '/rtld/common/mapfile-vers',
          pre=[cr + 'crti.o'], post=[cr + 'crtn.o'], entry='_rt_boot', flags=['-Bsymbolic'],
          flags1=0x440)    # -zinterpose -znodlopen
    e = Elf(out)
    bad = [x for x in e.relocs() if x[1] != 1027]
    if bad: raise Failure('ld.so.1 must only have RELATIVE relocations, has %r' % bad[:5])
    if e.get(DT['RELACOUNT']) != len(e.relocs()): raise Failure('RELACOUNT')
    print('ld.so.1:', len(ok), 'entry points stubbed,', len(e.relocs()), 'relative relocations')

GCCLIB = '/usr/lib/gcc-cross/aarch64-linux-gnu/14/libgcc.a'    # quad float helpers; no glibc

@step
def libcso():
    b = BLD + '/obj/libc'
    cr = BLD + '/obj/crt/pics/'
    m = SRC + '/lib/libc/port/mapfile-vers'
    objs = [l for l in sh('ls %s/pics/*.o' % b).split()]
    # the plockstat USDT probes need "dtrace -G" at build time.  Without it the
    # probe calls stay calls, to a function that returns 0.
    un = undefined(objs)[0]
    pl = sorted(u for u in un if u.startswith(('__dtrace_', '__dtraceenabled_')))
    st = write(b + '/gen/usdt.s', '\t.text\n' + ''.join('\t.globl %s\n\t.hidden %s\n%s:\n' % (u, u, u) for u in pl) + '\tmov x0, #0\n\tret\n')
    sh('%sas %s -o %s/usdt.o' % (T, st, b))
    objs.append(b + '/usdt.o')
    out = shlib(LIBS + '/libc.so.1', 'libc.so.1', objs, [GCCLIB], mapf=m, pre=[cr + 'crti.o'], post=[cr + 'crtn.o'],
          rtldinfo='tls_rtldinfo', flags=['-z', 'now'])
    checklib(out)

# relocation types the port's ld.so.1 applies (sgs/rtld/aarch64/aarch64_elf.c, krtld/doreloc.c)
RTLD_RELOCS = {257: 'ABS64', 1024: 'COPY', 1025: 'GLOB_DAT', 1026: 'JUMP_SLOT', 1027: 'RELATIVE',
               1028: 'TLS_DTPMOD', 1029: 'TLS_DTPREL', 1030: 'TLS_TPREL'}

def checklib(out):
    e = Elf(out)
    n = {}
    for r in e.relocs(): n[r[1]] = n.get(r[1], 0) + 1
    bad = set(n) - set(RTLD_RELOCS)
    if bad: raise Failure('%s: relocation types ld.so.1 does not know: %s' % (out, bad))
    un = [s[0] for s in e.symbols('.dynsym') if s[3] == 0 and s[0]]
    print(os.path.basename(out), {RTLD_RELOCS[k]: v for k, v in n.items()}, 'undefined:', len(un), ' '.join(un[:12]))

CRT = BLD + '/obj/crt/pics/'

def library(name, mk, libs, skip=(), prep=None, extra=None, inc=(), drop=(), post_objs=(), ldflags=(), parent=()):
    """Compile a library's own object list and link it against ours."""
    c = Comp(mk, name, inc=inc)
    if prep: prep(c)
    js = Set()
    o = c.objects(pics(c), js, skip=skip, extra=extra)
    js.go(name)
    so = c.mk.x('$(SONAME)')
    m = [os.path.join(c.dir, x) for x in c.mk.words('MAPFILES')]
    L = []
    for l in libs:
        L.append(l if l.endswith('.a') else LIBS + '/' + l)
    out = shlib(LIBS + '/' + so, so, o + list(post_objs), L + [LIBS + '/libc.so.1', GCCLIB], mapf=m[0] if m else None,
                pre=[CRT + 'crti.o'], post=[CRT + 'crtn.o'], drop=drop, flags=ldflags, defs=not parent)
    un = [x[0] for x in Elf(out).symbols('.dynsym') if x[3] == 0 and x[0].startswith('ps_')] if parent else []
    if parent and set(un) - set(parent): raise Failure('%s: undefined %s' % (name, set(un) - set(parent)))
    checklib(out)
    return c

def libelf_prep(c):
    com = SGS + '/libelf/common/'
    sgsmsg(c, 'libelf', 'msg.h', 'msg.c', 'libelf_msg', [com + 'libelf.msg'])
    for n in ('xlate', 'xlate64'):
        if not os.path.exists(c.gen + '/%s.c' % n):
            sh('m4 %s %s.m4 > %s.c' % ('-DLIT=1', com + n, c.gen + '/' + n) if False else 'm4 %s%s.m4 > %s/%s.c' % (com, n, c.gen, n))

def rtld_db_prep(c):
    sgsmsg(c, 'librtld_db', 'msg.h', 'msg.c', 'librtld_db_msg', [SGS + '/librtld_db/common/librtld_db.msg'])

CONV = BLD + '/obj/libconv/libconv.a'

@step
def libs1():
    library('libavl', 'lib/libavl/aarch64/Makefile', [])
    library('libcustr', 'lib/libcustr/aarch64/Makefile', [])
    library('libgen', 'lib/libgen/aarch64/Makefile', [])
    library('libmd', 'lib/libmd/aarch64/Makefile', [])
    library('libmp', 'lib/libmp/aarch64/Makefile', [])
    library('libsaveargs', 'lib/libsaveargs/aarch64/Makefile', [])
    library('libdemangle', 'lib/libdemangle/aarch64/Makefile', ['libcustr.so.1'])
    library('libelf', 'cmd/sgs/libelf/aarch64/Makefile', [CONV], prep=libelf_prep)
    library('librtld_db', 'cmd/sgs/librtld_db/aarch64/Makefile', [CONV], prep=rtld_db_prep,
            parent=('ps_pauxv', 'ps_pdmodel', 'ps_pglobal_lookup', 'ps_pglobal_sym', 'ps_plog', 'ps_pread', 'ps_pwrite', 'ps_pbrandname'))

ZLIB = SRC + '/contrib/zlib'

def plain(name, srcs, js, flags=(), std='-std=gnu99', inc=()):
    """Compile sources that no makefile lists for us."""
    r = []
    for s in srcs:
        o = BLD + '/obj/%s/pics/%s.o' % (name, os.path.basename(s).rsplit('.', 1)[0])
        js.add(o, [CC] + BASE + ['-O2', std, '-fpic', '-g', '-D_REENTRANT'] + list(flags) + ['-I' + i for i in inc] +
               ['-I' + HDR, '-MMD', '-MF', o + '.d', '-MT', 'x', '-c', s, '-o', o], os.path.dirname(s))
        r.append(o)
    return r

def libz():
    js = Set()
    o = plain('libz', [ZLIB + '/%s.c' % x for x in 'adler32 crc32 deflate infback inffast inflate inftrees trees zutil'.split()]
              + [ROOT + '/src/uncompr.c'], js, inc=[ZLIB])
    js.go('libz')
    # the gate's zlib is built with Z_PREFIX; give the usual names too
    al = ['--defsym=%s=%s' % (n, ('zz_' if n == 'uncompress' else 'z_') + n) for n in
          ('uncompress', 'deflateInit_', 'deflate', 'deflateEnd', 'zError', 'inflateInit_', 'inflate', 'inflateEnd')]
    checklib(shlib(LIBS + '/libz.so.1', 'libz.so.1', o, flags=al, libs=[LIBS + '/libc.so.1', GCCLIB], pre=[CRT + 'crti.o'], post=[CRT + 'crtn.o']))

def nsl_prep(c):
    # nis/gen/nis_clnt.h is generated; its users say "nis_clnt.h" and "../nis/gen/nis_clnt.h"
    t = open(BLD + '/hdr-gen/nis_clnt.h').read()
    write(c.gen + '/nis_clnt.h', t)
    write(c.bld + '/nis/gen/nis_clnt.h', t)

@step
def libs2():
    library('libctf', 'lib/libctf/aarch64/Makefile', ['libelf.so.1', 'libavl.so.1'],
            # reading DWARF (ctf_convert) needs libdwarf and is a build-time job
            skip=('ctf_dwarf.o', 'ctf_convert.o'), drop=('ctf_fdconvert', 'ctf_convert_f_flags'), inc=[ZLIB])
    libz()
    library('libproc', 'lib/libproc/aarch64/Makefile', ['librtld_db.so.1', 'libelf.so.1', 'libctf.so.1', 'libsaveargs.so.1'])

@step
def libs3():
    library('libnsl', 'lib/libnsl/aarch64/Makefile', ['libmp.so.2', 'libmd.so.1'], prep=nsl_prep)
    library('libsocket', 'lib/libsocket/aarch64/Makefile', ['libnsl.so.1'])

DTDIR = SRC + '/lib/libdtrace/common/'
DLIB = BLD + '/dlib'

def dtrace_prep(c):
    b = HOSTT + '/bin/'
    if not os.path.exists(c.gen + '/dt_grammar.c'):
        fl = c.mk.x('$(YFLAGS)')
        sh('%syacc %s -P %s/yacc/common/yaccpar %sdt_grammar.y && mv y.tab.h dt_grammar.h && mv y.tab.c dt_grammar.c'
           % (b, fl, SGS, DTDIR), cwd=c.gen)
    if not os.path.exists(c.gen + '/dt_lex.c'):
        sh('%slex -Y %s/lex/common %s %sdt_lex.l > dt_lex.c' % (b, SGS, c.mk.x('$(LFLAGS)'), DTDIR), cwd=c.gen)
    sh('sh %smkerrtags.sh < %sdt_errtags.h > %s/dt_errtags.c' % (DTDIR, DTDIR, c.gen)) if not os.path.exists(c.gen + '/dt_errtags.c') else 0
    sh('sh %smknames.sh < %s/uts/common/sys/dtrace.h > %s/dt_names.c' % (DTDIR, SRC, c.gen)) if not os.path.exists(c.gen + '/dt_names.c') else 0

@step
def libdtrace():
    c = library('libdtrace', 'lib/libdtrace/aarch64/Makefile',
            ['libgen.so.1', 'libproc.so.1', 'librtld_db.so.1', 'libnsl.so.1', 'libsocket.so.1', 'libctf.so.1', 'libelf.so.1'],
            prep=dtrace_prep)
    # the D library, /usr/lib/dtrace
    os.makedirs(DLIB, exist_ok=True)
    flags, incs = cwflags(shlex.split(c.mk.x('$(CFLAGS) $(CPPFLAGS)')))
    for n in c.mk.words('DLIBSRCS'):
        o = DLIB + '/' + n
        if n == 'errno.d': sh('sh %smkerrno.sh < %s/uts/common/sys/errno.h > %s' % (DTDIR, SRC, o))
        elif n == 'signal.d': sh('sh %smksignal.sh < %s/uts/common/sys/iso/signal_iso.h > %s' % (DTDIR, SRC, o))
        elif os.path.exists(DTDIR + n + '.in'):
            sedf = DLIB + '-' + n[:-2] + '.sed'
            cmd = [CC] + BASE + flags + ['-I' + HDR, '-E', '-C', '-D_KERNEL', '-x', 'c', DTDIR + n[:-2] + '.sed.in']
            sh('(%s) 2>/dev/null | tr -d " " | tr \'"\' "@" | sed "s/\\&/\\\\\\&/g" | grep "^s/" > %s' % (' '.join(shlex.quote(x) for x in cmd), sedf))
            if not os.path.getsize(sedf): raise Failure(sedf)
            sh('sed -f %s < %s.in > %s' % (sedf, DTDIR + n, o))
        else:
            for d in (DTDIR, SRC + '/lib/libdtrace/aarch64/'):
                if os.path.exists(d + n): sh('cp %s %s && chmod 644 %s' % (d + n, o, o)); break
            else: raise Failure('no source for ' + n)
    print('D library:', ' '.join(sorted(os.listdir(DLIB))))

def command(name, mk, libs, objs=None, prefix='', extra=(), static=False, inc=(), stubs=False):
    c = Comp(mk, 'cmd_' + name, extra=extra, inc=inc)
    js = Set()
    o = c.objects(objs or [name + '.o'], js, prefix=prefix)
    if stubs: o += plain('cmd_' + name, [ROOT + '/src/small_stubs.c'], js, inc=inc, flags=['-fno-pic'])
    js.go(name)
    out = BLD + '/bin/' + name
    program(out, o, ['%s/%s' % (LIBS, l) for l in libs] + [LIBS + '/libc.so.1', GCCLIB], crt=BLD + '/obj/crt',
            flags=['--allow-shlib-undefined'])
    checklib(out)
    return c

@step
def dtrace():
    command('dtrace', 'cmd/dtrace/aarch64/Makefile', ['libdtrace.so.1', 'libproc.so.1', 'libctf.so.1', 'libelf.so.1'],
            )

@step
def libs4():
    """For sleep, ls and other small commands."""
    library('libm', 'lib/libm_aarch64/aarch64/Makefile', [])
    library('libnvpair', 'lib/libnvpair/aarch64/Makefile', ['libnsl.so.1'])
    library('libcmdutils', 'lib/libcmdutils/aarch64/Makefile', ['libavl.so.1', 'libnvpair.so.1'])

@step
def commands():
    command('sleep', 'cmd/sleep/Makefile', ['libm.so.0'])
    command('ls', 'cmd/ls/aarch64/Makefile', ['libnvpair.so.1', 'libcmdutils.so.1'], extra=['-DNOTERMINFO'], inc=[ROOT + '/src/shim'], stubs=True)
    c = Comp('cmd/sh/Makefile', 'x')
    command('sh', 'cmd/sh/Makefile', ['libgen.so.1'], objs=c.mk.words('OBJS'))
    for n in ('cat', 'echo', 'uname', 'true', 'env', 'date', 'sync'):
        command(n, 'cmd/%s/Makefile' % n, [])
    command('mkdir', 'cmd/mkdir/Makefile', ['libgen.so.1'], objs=['mkdir.o', 'common.o'])
    command('dd', 'cmd/dd/Makefile', ['libcmdutils.so.1'])
    for n in ('modinfo', 'modload'):
        command(n, 'cmd/modload/aarch64/Makefile', [], objs=['modsubr.o', n + '.o'])

@step
def ours():
    """Programs of our own: init0 (static, raw), hello, init."""
    js = Set()
    o = plain('ours', [ROOT + '/src/%s.c' % x for x in ('init0', 'hello', 'init', 'small')], js, flags=['-fno-pic'])
    js.go('ours')
    b = BLD + '/bin/'
    ld(['-static', '-e', '_start', '-o', b + 'init0', o[0]], 'init0')
    for n, x in (('hello', o[1]), ('init', o[2]), ('small', o[3])):
        program(b + n, [x], [LIBS + '/libc.so.1', GCCLIB], crt=BLD + '/obj/crt')
        checklib(b + n)

@step
def ctftools():
    """ctfconvert and ctfmerge of the gate, built to run on Linux."""
    b = HOSTT + '/bin/'
    d = HOSTT + '/ctf'
    H = HC + '/ctf'
    base = ['gcc', '-O2', '-g', '-w', '-std=gnu99', '-fpermissive', '-fno-strict-aliasing', '-D_GNU_SOURCE', '-D_REENTRANT', '-D_LARGEFILE64_SOURCE',
            '-I' + H, '-I' + HC, '-include', 'ctfhost.h', '-DTEXT_DOMAIN="x"']
    js = Set()
    def add(name, srcs, fl):
        r = []
        for x in srcs:
            f2 = []
            n = os.path.basename(x)[:-2] + '.o' if isinstance(x, str) else None
            if isinstance(x, tuple):
                n, x = x
                if n.endswith('64.o') and not x.endswith('64.c'): f2 = ['-D_ELF64']
            o = d + '/' + name + '/' + n
            ini = [f for k, f in PRAG.findall(open(x, encoding='latin-1').read()) if k == 'init']
            if ini:         # #pragma init on Linux: a constructor
                f2 = f2 + ['-iquote', os.path.dirname(x)]
                x = write(o + '.wrap.c', '#include <dlfcn.h>\n#include <unistd.h>\n#define access(path, mode) 0\n'
                    '#define dlopen(path, mode) dlopen("libz.so.1", mode)\n#include "%s"\n' % x + ''.join(
                    '__attribute__((constructor)) static void __c_%s(void) { %s(); }\n' % (f, f) for f in ini))
            js.add(o, base + fl + f2 + ['-MMD', '-MF', o + '.d', '-MT', 'x', '-c', x, '-o', o], os.path.dirname(x)); r.append(o)
        return r
    def srcs(mk, skip=()):
        c = Comp(mk, name='probe'); c.gen = BLD + '/obj/libelf/gen'
        return [(o, c.find('pics/' + o)[0]) for o in pics(c) if o not in skip]
    o = add('libelf', srcs('cmd/sgs/libelf/aarch64/Makefile', skip=('nlist.o',)), ['-I' + BLD + '/obj/libelf/gen', '-I' + SGS + '/libelf/common',
            '-I' + SGS + '/include'])
    o += add('libdwarf', srcs('lib/libdwarf/aarch64/Makefile', skip=('gennames.o',)), ['-I' + SRC + '/lib/libdwarf/common', '-DELF_TARGET_ALL=1'])
    o += add('libctf', srcs('lib/libctf/aarch64/Makefile') + [SRC + '/common/avl/avl.c', SRC + '/common/list/list.c',
             SRC + '/lib/libc/port/gen/strtonum.c'],
             ['-I' + SRC + '/lib/libctf/common', '-I' + SRC + '/common/ctf', '-I' + SRC + '/lib/libdwarf/common', '-I' + SRC + '/lib/mergeq',
              '-DCTF_OLD_VERSIONS', '-DCTF_TOOLS_BUILD'])
    m = {n: add(n, [SRC + '/cmd/%s/%s.c' % (n, n)], ['-I' + SRC + '/lib/libctf/common', '-I' + SRC + '/common/ctf'])
         for n in ('ctfconvert', 'ctfmerge', 'ctfdump')}
    js.go('ctftools')
    for n in m: sh('gcc -o %s%s %s %s -lz -lpthread' % (b, n, m[n][0], ' '.join(dict.fromkeys(o))))

PROTO = os.environ.get('IL_PROTO', ROOT + '/proto')

def install(src, rel, strip=True, mode=0o755):
    d = PROTO + '/' + rel
    os.makedirs(os.path.dirname(d), exist_ok=True)
    if os.path.lexists(d): os.unlink(d)
    if strip:
        # keep .symtab where a user stack trace benefits from it
        how = '--strip-debug' if re.search(r'(libc\.so\.1|ld\.so\.1|libdtrace\.so\.1|sbin/dtrace|/hello|/init)$', rel) else '--strip-all'
        sh('%sstrip %s -o %s %s' % (T, how, d, src))
        # stripping must not move anything that gets loaded
        a, b = Elf(src), Elf(d)
        for p, q in zip(a.ph, b.ph):
            if p != q or (p[0] == 1 and a.b[p[2]+4096:p[2]+p[5]] != b.b[q[2]+4096:q[2]+q[5]]):
                raise Failure('strip changed ' + rel)
    else:
        sh('cp %s %s' % (src, d))
    os.chmod(d, mode)
    return os.path.getsize(d)

@step
def proto():
    # No symbolic links: the kernel mounts an ISO 9660 root without Rock Ridge.
    tot = {}
    for f in sorted(os.listdir(LIBS)):
        if re.search(r'\.so\.\d$', f):
            # libctf opens this one by its full path
            r = 'usr/lib/' if f.startswith('libz') else 'lib/'
            tot[r + f] = install(LIBS + '/' + f, r + f)
    where = {'init': 'sbin', 'sh': 'sbin', 'dtrace': 'usr/sbin', 'uadmin': 'sbin', 'init0': 'sbin', 'uname': 'sbin'}
    for f in sorted(os.listdir(BLD + '/bin')):
        w = where.get(f, 'usr/bin')
        if f == 'small':
            tot['sbin/uadmin'] = install(BLD + '/bin/small', 'sbin/uadmin'); tot['sbin/mount'] = install(BLD + '/bin/small', 'sbin/mount'); continue
        tot[w + '/' + f] = install(BLD + '/bin/' + f, w + '/' + f)
    # no links, so copies: system(3C) runs /usr/bin/sh, scripts say #!/bin/sh
    for r in ('usr/bin/sh', 'bin/sh'): tot[r] = install(BLD + '/bin/sh', r)
    for f in sorted(os.listdir(DLIB)):
        tot['usr/lib/dtrace/' + f] = install(DLIB + '/' + f, 'usr/lib/dtrace/' + f, strip=False, mode=0o444)
    tot['etc/rc'] = install(ROOT + '/src/rc', 'etc/rc', strip=False)
    for k, v in tot.items():
        if not k.startswith('usr/lib/dtrace'): print('%9d %s' % (v, k))
    print('%9d total in %d files' % (sum(tot.values()), len(tot)))

@step
def check():
    """Static checks of the finished root: every undefined symbol resolves
    through the object's own dependencies, relocation types and TLS."""
    objs = {}
    for d, _, fs in os.walk(PROTO):
        for f in fs:
            p = os.path.join(d, f)
            if not os.path.islink(p) and open(p, 'rb').read(4) == b'\x7fELF': objs[os.path.relpath(p, PROTO)] = Elf(p)
    def needed(e):
        st = e.off(e.get(DT['STRTAB'])) if e.dyn else 0
        return [e.b[st+v:e.b.index(0, st+v)].decode() for t, v in e.dyn if t == 1]
    exp = {k: {s[0] for s in e.symbols('.dynsym') if s[3]} for k, e in objs.items()}
    n = 0
    for k, e in objs.items():
        if e.b[7] not in (0, 6): raise Failure('OSABI %s' % k)
        seen, q = set(), [k]
        while q:
            x = q.pop()
            if x in seen: continue
            seen.add(x)
            for l in needed(objs[x]):
                if 'lib/' + l not in objs: raise Failure('%s needs %s' % (x, l))
                q.append('lib/' + l)
        for s in e.symbols('.dynsym'):
            if s[3] == 0 and s[0]:
                n += 1
                if not any(s[0] in exp[x] for x in seen):
                    if s[1] >> 4 == 2 or s[0].startswith('ps_'): continue       # weak, or found in the parent
                    raise Failure('%s: %s is defined nowhere' % (k, s[0]))
        for r in e.relocs():
            if r[1] not in RTLD_RELOCS: raise Failure('%s: relocation %d' % (k, r[1]))
    print('check: %d ELF files, %d references resolve, relocation types ok' % (len(objs), n))
    for k, e in objs.items():
        t = [p for p in e.ph if p[0] == 7]
        if t: print('  TLS in', k, 'size', t[0][6], sorted({RTLD_RELOCS[r[1]] for r in e.relocs() if r[1] > 1027}))

@step
def patch():
    """overlay/ as one unified patch against the gate."""
    out = ''
    for d, _, fs in sorted(os.walk(OVL)):
        for f in sorted(fs):
            r = os.path.relpath(os.path.join(d, f), OVL)
            rc, t = run(['diff', '-u', '--label', 'a/usr/src/' + r, '--label', 'b/usr/src/' + r, SRC + '/' + r, OVL + '/' + r])
            out += t
    write(ROOT + '/user.patch', out)
    print('user.patch: %d lines' % out.count('\n'))

if __name__ == '__main__':
    for a in sys.argv[1:] or list(steps):
        try:
            steps[a]()
        except Failure as e:
            print('STOP in step', a, ':', e)
            sys.exit(1)

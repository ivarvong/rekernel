# SPDX-License-Identifier: MIT
"""Links unix the way illumos's own linker does it: a fixed-address program that keeps, in tables that krtld reads,
every relocation against symbols of genunix and platmod. GNU ld lays it out; the tables are made here."""
import os, re, struct
E_DYN = dict(NEEDED=1, HASH=4, STRTAB=5, SYMTAB=6, RELA=7, RELASZ=8, RELAENT=9, STRSZ=10, SYMENT=11)
LDS = """
OUTPUT_ARCH(aarch64)
ENTRY(dboot_image)
PHDRS { dboot PT_LOAD FILEHDR PHDRS FLAGS(7); text PT_LOAD FLAGS(5); data PT_LOAD FLAGS(7); dynamic PT_DYNAMIC FLAGS(5); note PT_NOTE FLAGS(4); }
SECTIONS {
  . = 0xfffffffffe000000 + SIZEOF_HEADERS; . = ALIGN(0x1000);
  .dboot : { *dboot.o(.data) } :dboot
  . = ALIGN(0x1000);
  .text : { *(.text .text.*) } :text
  .rodata : { *(.rodata .rodata.*) } :text
  .hash ALIGN(8) : { *(.hash) } :text
  .dynsym ALIGN(8) : { *(.kdynsym) } :text
  .dynstr : { *(.kdynstr) } :text
  .rela ALIGN(8) : { *(.krela) } :text
  .dynamic ALIGN(8) : { *(.kdynamic) } :text :dynamic
  .note ALIGN(8) : { *(.note .note.unix*) } :text :note
  . = ALIGN(0x1000);
  .data : { *(.data .data.*) } :data
  .bss : { *(.bss .bss.* COMMON) } :data
  /DISCARD/ : { *(.eh_frame) *(.note.gnu.property) *(.note.GNU-stack) *(.comment) }
}
"""
def syms(b, sh):
    st = next(s for s in sh if s[1] == 2); ss = sh[st[6]]; strs = b[ss[4]:ss[4] + ss[5]]
    for i in range(st[5] // 24):
        n, info, oth, shn, val, size = struct.unpack_from('<IBBHQQ', b, st[4] + 24 * i)
        yield i, strs[n:strs.index(b'\0', n)].decode(), info, shn, val, size, st[4] + 24 * i
def sections(b):
    off = struct.unpack_from('<Q', b, 40)[0]; n = struct.unpack_from('<H', b, 60)[0]
    return [struct.unpack_from('<IIQQQQIIQQ', b, off + 64 * i) for i in range(n)]

def build(B):
    u = 'armv8/unix'; od = f'{B.OUT}/obj/{u}'; o64 = od + '/obj64'
    B.assym(u, o64); js = B.jobs(u, 'obj64/unix') + B.jobs_many(u, ['obj64/vers.o', 'obj64/modstubs.o'])
    js = list({j[2]: j for j in js}.values()); B.compile_all(js)
    q = dict(l.split('=', 1) for l in B.make(u, '', 'OBJECTS KRTLD_OBJECTS DBOOT_OBJECTS').splitlines() if '=' in l)
    # zlib is linked into one object first, in which only a few names stay visible (uts/common/Makefile.rules)
    z = dict(l.split('=', 1) for l in B.make(u, '', 'ZLIB_OBJS').splitlines() if '=' in l)['ZLIB_OBJS'].split()
    zj = B.jobs_many(u, ['obj64/' + o for o in z]); B.compile_all(zj); js += zj
    B.sh([B.X + 'ld', '-r', '-o', o64 + '/zlib_obj.o'] + [o64 + '/' + o for o in z])
    open(o64 + '/zlib.keep', 'w').write('\n'.join(re.search(r'global:(.*?)local:', open(f'{B.UTS}/common/zmod/mapfile').read(), re.S)[1].replace(';', ' ').split()) + '\n')
    B.sh([B.X + 'objcopy', '--keep-global-symbols=' + o64 + '/zlib.keep', o64 + '/zlib_obj.o'])
    p = lambda k: [f'{od}/{os.path.normpath(o)}' for o in q[k].split()]; have = {j[2] for j in js} | {o64 + '/zlib_obj.o'}
    for f in p('OBJECTS') + p('KRTLD_OBJECTS') + p('DBOOT_OBJECTS') + [o64 + '/vers.o', o64 + '/modstubs.o']:
        if f not in have: raise SystemExit('no rule made ' + f)
    ld = [B.X + 'ld']; oc = [B.X + 'objcopy']
    # dboot: a position independent flat file, exactly as in illumos's Makefile
    db = od + '/dboot/obj64/dboot'
    B.sh(ld + ['-nostdlib', '-static', '-pie', '--no-dynamic-linker', '--no-warn-rwx-segments', f'-T{B.UTS}/{u}/dboot/Mapfile.dboot', '-o', db] + p('DBOOT_OBJECTS'))
    if '*UND*' in B.sh([B.X + 'objdump', '-t', db]).replace('0000000000000000         *UND*\t0000000000000000 \n', ''): print('dboot has undefined symbols:', B.sh([B.X + 'nm', '-u', db]))
    B.sh(oc + ['--readonly-text'] + sum([['-j', s] for s in '.text .sdata .data .dynamic .dynsym .rel.dyn .rela.dyn .reloc .eh_frame'.split()], []) + ['--output-target=binary', db, db + '.bin'])
    open(o64 + '/dboot.s', 'w').write(f'\t.data\n\t.globl dboot_image\n\t.type dboot_image,@object\ndboot_image:\n.incbin "{db}.bin"\n\t.size dboot_image, . - dboot_image\n .balign 4096\n')
    B.sh([B.CC, '-c', '-o', o64 + '/dboot.o', o64 + '/dboot.s'])
    # krtld: illumos's linker hides the names that aren't in krtld's mapfile once unix is linked. Here they stay visible.
    B.sh(ld + ['-r', '-o', o64 + '/krtld.o'] + p('KRTLD_OBJECTS'))
    B.sh(ld + ['-r', '-o', o64 + '/unix.o'] + p('OBJECTS') + [o64 + '/vers.o'])
    parts = [o64 + '/' + f for f in ('dboot.o', 'unix.o', 'modstubs.o', 'krtld.o')]
    B.sh(ld + ['-r', '-o', o64 + '/all.o'] + parts[1:]); b = open(o64 + '/all.o', 'rb').read()
    sy = list(syms(b, sections(b))); undef = [s for s in sy if s[1] and s[3] == 0]; glob = [s for s in sy if s[1] and s[3] != 0 and s[2] >> 4]
    # what comes from where
    gen = {l.split()[-1] for l in B.sh([B.X + 'nm', '-g', '--defined-only', f'{B.OUT}/root/kernel/aarch64/genunix']).splitlines()}
    plat = {l.split()[-1] for l in B.sh([B.X + 'nm', '-g', '--defined-only', f'{B.OUT}/root/platform/armv8/kernel/misc/aarch64/platmod']).splitlines()}
    lost = [s[1] for s in undef if s[1] not in gen | plat and not s[1].startswith('__dtrace_probe_') and s[2] >> 4 != 2]
    linkmade = [n for n in lost if n in ('_GLOBAL_OFFSET_TABLE_',)]; lost = [n for n in lost if n not in linkmade]
    if lost: raise SystemExit(f'unix needs symbols that nobody has: {lost}')
    st = b'\0'; off = {}
    def name(n):
        nonlocal st
        if n not in off: off[n] = len(st); st += n.encode() + b'\0'
        return off[n]
    order = [('', 0, 0, 0)] + [(s[1], s[2], 0, 0) for s in undef] + [(s[1], s[2], 1, s[5]) for s in glob]; idx = {s[0]: i for i, s in enumerate(order)}
    nb = 2039; need = [name(n) for n in ('genunix', 'misc/platmod', 'dtracestubs')]
    lds = o64 + '/unix.lds'; open(lds, 'w').write(LDS)
    def tables(rel):
        nonlocal st
        t = ['\t.section .kdynsym,"a"\nkdynsym:']
        for n, info, d, size in order: t.append(f'\t.word {name(n) if n else 0}\n\t.byte {info},0\n\t.hword {0xfff1 if d else 0}\n\t.xword {n if d else 0}\n\t.xword {size}')
        h = [0] * nb; c = [0] * len(order)                # .hash: krtld only takes the two counts from it and builds its own
        t.append(f'\t.section .hash,"a"\nkhash:\t.word {nb},{len(order)}\n\t.zero {4 * (nb + len(order))}')
        t.append('\t.section .krela,"a"\nkrela:'); t += [f'\t.xword {o:#x},{idx[n] << 32 | ty:#x},{a}' for o, ty, n, a in rel]; t.append('krela_end:')
        t.append('\t.section .kdynstr,"a"\nkdynstr:'); t.append(f'\t.incbin "{o64}/dynstr"\nkdynstr_end:')
        t.append('\t.section .kdynamic,"a"'); t += [f'\t.xword 1,{n}' for n in need]
        for k, v in [('HASH', 'khash'), ('STRTAB', 'kdynstr'), ('STRSZ', 'kdynstr_end-kdynstr'), ('SYMTAB', 'kdynsym'), ('SYMENT', '24'), ('RELA', 'krela'), ('RELASZ', 'krela_end-krela'), ('RELAENT', '24')]: t.append(f'\t.xword {E_DYN[k]},{v}')
        t.append('\t.xword 0,0'); open(o64 + '/dynstr', 'wb').write(st); open(o64 + '/tables.s', 'w').write('\n'.join(t) + '\n')
        B.sh([B.CC, '-c', '-o', o64 + '/tables.o', o64 + '/tables.s'])
    out = f'{od}/unix.debug'; und = {s[1] for s in undef}; rel = []
    open(o64 + '/defsym.ld', 'w').write(''.join(f'PROVIDE_HIDDEN({n} = 0xfffffffffe000000);\n' if 0 else f'{n} = 0xfffffffffe000000;\n' for n in sorted(und - {'_GLOBAL_OFFSET_TABLE_'})))
    for round_ in range(6):
        tables(rel)
        B.sh(ld + ['-static', '-z', 'noexecstack', '--no-warn-rwx-segments', '--emit-relocs', '-T', lds, '-o', out] + parts + [o64 + '/tables.o', o64 + '/defsym.ld'])
        b = open(out, 'rb').read(); sh = sections(b); names_ = [s[1] for s in syms(b, sh)]; new = []
        for s in sh:
            if s[1] == 4 and sh[s[7]][2] & 2:              # relocations of a section that is loaded
                for i in range(s[5] // 24):
                    o, info, a = struct.unpack_from('<QQq', b, s[4] + 24 * i); n = names_[info >> 32]
                    if n in und and n != '_GLOBAL_OFFSET_TABLE_': new.append((o, info & 0xffffffff, n, a))
        if new == rel: break
        rel = new
    else: raise SystemExit('the layout does not settle')
    dst = f'{B.OUT}/root/platform/armv8/kernel/aarch64/unix'; os.makedirs(os.path.dirname(dst), exist_ok=True)
    B.sh(oc + ['--strip-debug', '-w', '-N', '$[xd]*', '--remove-relocations=*', out, dst]); b = bytearray(open(dst, 'rb').read()); b[7] = 6      # ELFOSABI_SOLARIS
    for i, n, info, shn, val, size, at in list(syms(b, sections(b))):
        if n in und: struct.pack_into('<IBBHQQ', b, at, struct.unpack_from('<I', b, at)[0], info, 0, 0, 0, 0)
    # krtld adds to what is in the place, and illumos's linker leaves nothing there
    ph = [struct.unpack_from('<IIQQQQQQ', b, struct.unpack_from('<Q', b, 32)[0] + 56 * i) for i in range(struct.unpack_from('<H', b, 56)[0])]
    keep = {282: 0xfc000000, 283: 0xfc000000, 275: 0x9f00001f, 277: 0xffc003ff, 278: 0xffc003ff, 284: 0xffc003ff, 285: 0xffc003ff, 286: 0xffc003ff, 299: 0xffc003ff}
    for o, ty, n, a in rel:
        f = next(o - p[3] + p[2] for p in ph if p[0] == 1 and p[3] <= o < p[3] + p[5])
        if ty == 257: b[f:f + 8] = bytes(8)
        elif ty in keep: struct.pack_into('<I', b, f, struct.unpack_from('<I', b, f)[0] & keep[ty])
        else: raise SystemExit(f'relocation type {ty} for {n}')
    open(dst, 'wb').write(b)
    print(f'{u}: {len(js)} files, {len(rel)} relocations left for krtld, {len(und)} symbols from other modules -> {os.path.relpath(dst, B.OUT)} {len(b)}', flush=True)

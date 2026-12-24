#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""trace.py dir GATE/usr/src: sums up dir/asm.log (QEMU -d in_asm,int) and dir/mmio.log (-trace memory_region_ops_*)."""
import re, struct, subprocess, sys
from collections import Counter, defaultdict
d = sys.argv[1]; ins = {}; pc = None; exc = Counter(); sysc = Counter(); last = None; frm = ''
for l in open(d + '/asm.log', errors='replace'):
    if l.startswith('0x') and l.rstrip().endswith(':'): pc = int(l.strip()[:-1], 16)
    elif l.startswith('OBJD-T: '):
        b = bytes.fromhex(l[8:].strip())
        for k in range(0, len(b), 4): ins[pc + k] = b[k:k + 4]
        pc += len(b)
    elif l.startswith('Taking exception'): last = re.search(r'\[(.*?)\]', l)[1]; frm = ''
    elif l.startswith('...from'): frm = l[3:].strip()
    elif l.startswith('...with ESR'):
        ec, esr = l.split()[2].split('/'); iss = int(esr, 16) & 0x1ffffff
        if last in ('IRQ', 'FIQ'): exc[last, frm, '-', ''] += 1; continue          # ESR is left from before
        if ec == '0x15': sysc[iss & 0xffff] += 1; exc[last, frm, ec, ''] += 1
        elif ec in ('0x24', '0x25', '0x20', '0x21'): exc[last, frm, ec, f'status {iss & 0x3f:#x}' + (' write' if iss & 0x40 and ec in ('0x24', '0x25') else '')] += 1
        elif last in ('IRQ', 'FIQ'): pass
        else: exc[last, frm, ec, ''] += 1
pcs = sorted(ins); open(d + '/code.bin', 'wb').write(b''.join(ins[p] for p in pcs))
dis = subprocess.run(['aarch64-linux-gnu-objdump', '-D', '-b', 'binary', '-maarch64', '-Mno-aliases', d + '/code.bin'], capture_output=True, text=True).stdout
mn = Counter(); regs = defaultdict(set); ops = Counter(); odd = Counter(); ex = {}
where = lambda p: 'user' if p < 0x40000000 else 'start' if p < 1 << 40 else 'kernel'
for l in dis.splitlines():
    g = re.match(r'\s*([0-9a-f]+):\s+([0-9a-f]{8})\s+(\S+)\s*(.*)', l)
    if not g: continue
    p = pcs[int(g[1], 16) // 4]; m, a = g[3], re.split(r'\s+//|\s+<', g[4])[0]; mn[m] += 1; w = where(p)
    if m == 'mrs': regs[a.split(', ')[1]].add('read ' + w)
    elif m == 'msr': regs[a.split(', ')[0]].add('write ' + w + (' #' + a.split('#')[1] if '#' in a else ''))
    elif m in ('sys', 'sysl'): ops[m + ' ' + a.rsplit(', x', 1)[0], w] += 1; ex[m + ' ' + a.rsplit(', x', 1)[0], w] = g[2]
    elif m in ('hint', 'wfi', 'wfe', 'sev', 'sevl', 'isb', 'dsb', 'dmb', 'clrex', 'eret', 'hvc', 'smc', 'svc', 'brk', 'hlt', 'nop', 'yield', 'csdb'): ops[m + ' ' + a, w] += 1
    if re.search(r'\b[vqdsbh]\d+\b', a): odd['SIMD/FP: ' + m] += 1
name = {}
al = subprocess.run(['aarch64-linux-gnu-objdump', '-D', '-b', 'binary', '-maarch64', d + '/code.bin'], capture_output=True, text=True).stdout
for l in al.splitlines():
    g = re.match(r'\s*([0-9a-f]+):\s+([0-9a-f]{8})\s+(\S+)\s*(.*)', l)
    if g: name[g[2]] = g[3] + ' ' + g[4].split(',')[0]
print(f'== instructions translated: {len(ins)} different addresses, {len(mn)} mnemonics\n' + ' '.join(f'{m}:{c}' for m, c in mn.most_common()))
print('\n== SIMD and floating point\n' + ' '.join(f'{m[9:]}:{c}' for m, c in odd.most_common()))
print('\n== system registers'); [print(f'{r:24} {"; ".join(sorted(s))}') for r, s in sorted(regs.items())]
print('\n== other system instructions (places in the code)'); [print(f'{c:6} {w:7} {name.get(ex.get((o, w)), o) if (o, w) in ex else o}') for (o, w), c in sorted(ops.items())]
print('\n== exceptions'); [print(f'{c:6} {t} {f} EC {e} {s}') for (t, f, e, s), c in exc.most_common()]
names = {}
for l in open(sys.argv[2] + '/uts/aarch64/os/name_to_sysnum'):
    q = l.split('#')[0].split()
    if len(q) == 2: names[int(q[1])] = q[0]
print('\n== system calls: ' + ', '.join(f'{names.get(n, n) if n < 0x8000 else "fast trap %#x" % n} {c}' for n, c in sorted(sysc.items())))
mm = defaultdict(Counter); vals = defaultdict(set)
for l in open(d + '/mmio.log', errors='replace'):
    g = re.search(r'memory_region_ops_(read|write) cpu \S+ mr \S+ addr (0x[0-9a-f]+) value (0x[0-9a-f]+) size (\d+) name \'(.*?)\'', l)
    if g: mm[g[5]][int(g[2], 16), g[1], int(g[4])] += 1; vals[g[5], int(g[2], 16), g[1]].add(int(g[3], 16))
print('\n== device registers')
for n, c in mm.items():
    print(f'-- {n}: {sum(c.values())} accesses')
    for (a, rw, s), k in sorted(c.items()):
        v = vals[n, a, rw]; print(f'   {a:#x} {rw} {s} bytes x{k}' + (' values ' + ' '.join(f'{x:#x}' for x in sorted(v)) if len(v) <= 6 else f' {len(v)} different values'))

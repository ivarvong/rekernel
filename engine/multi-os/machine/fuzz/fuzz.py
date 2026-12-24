#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Random instructions on random registers, here and in QEMU, and every register, flag and byte compared.
  fuzz.py KIND COUNT SEED       KIND: simd, int, mem, simdmem, insn:HEX:MASK, or simd! for defined ones only, each encoding as often
Needs clang, ld.lld, llvm-objcopy, llvm-mc 18, qemu-system-aarch64, and the native build in $CARGO_TARGET_DIR."""
import os, sys, struct, subprocess, random, collections, mmap
here = os.path.dirname(os.path.abspath(__file__)); W = os.environ.get('FUZZ_DIR', '/tmp/w/fuzz'); T = os.environ.get('CARGO_TARGET_DIR', here + '/../target')
RAM = 0x20000000; os.makedirs(W, exist_ok=True)
def build():
    o = W + '/h'
    subprocess.run(['clang-18', '--target=aarch64-none-elf', '-O2', '-ffreestanding', '-fno-builtin', '-mgeneral-regs-only', '-nostdlib', '-fuse-ld=lld', '-T', here + '/link.ld', here + '/start.S', here + '/main.c', '-o', o + '.elf'], check=True)
    subprocess.run(['llvm-objcopy-18', '-O', 'binary', o + '.elf', o + '.bin'], check=True)
def ok(i, kind):
    c = i >> 25 & 15
    if kind == 'simd':
        if c & 7 != 7: return False
        # AES, SHA and the long polynomial product are optional, and this processor says that it has none
        if i & 0xff3e0c00 == 0x4e280800 or i & 0xff3e0c00 == 0x5e280800 or i & 0xff208c00 == 0x5e000000: return False
        if i & 0xbf20fc00 == 0x0e20e000 and i >> 22 & 3 == 3: return False
        return True
    if kind == 'int':
        return c & 7 == 5 or c == 8 or (c == 9)
    if kind == 'simdmem': return i & 0xbe000000 == 0x0c000000
    if kind == 'mem':
        if c & 5 != 4: return False
        if i & 0x3b000000 == 0x18000000: return False # literals: the code around them is not the same thing in both
        if i & 0x3f000000 == 0x08000000: # exclusive and ordered: fields that should be ones, and a status in the base or the data, are left open
            pair = i >> 21 & 1; o2 = i >> 23 & 1; l = i >> 22 & 1; rs = i >> 16 & 31
            if not pair and i >> 10 & 31 != 31 or (l or o2) and rs != 31: return False
            if not l and not o2 and rs in (i & 31, i >> 5 & 31, i >> 10 & 31): return False
            if l and pair and i & 31 == i >> 10 & 31: return False
        if i & 0x3b000000 == 0x39000000: # an unsigned offset has to stay in the memory
            return i >> 10 & 0xfff < 64
        return True
    return True
def make(kind, n, seed):
    r = random.Random(f'{kind} {seed}'); out = []
    fix = None
    if kind.startswith('insn:'): _, v, m = kind.split(':'); fix = int(v, 16), int(m, 16)
    if kind == 'simd!': d = defined(); return [i | r.getrandbits(10) for i in (d * (n // len(d) + 1))[:n]] if n >= len(d) else [r.choice(d) | r.getrandbits(10) for _ in range(n)]
    while len(out) < n:
        i = r.getrandbits(32)
        if fix: i = i & ~fix[1] & 0xffffffff | fix[0]
        elif kind == 'simd':
            i |= 0x0e000000
            if r.random() < .7: i &= 0x7fffffff
            if r.random() < .3: i |= 0x00200000
            if r.random() < .3 : i |= 0x400
            if r.random() < .15: i = i & 0xffc1f3ff | 0x00200800
        elif kind == 'simdmem': i = i & 0xbeffffff & ~0x02000000 | 0x0c000000 | r.getrandbits(1) << 24; i = i if r.random() < .5 else i & 0xffe0ffff if i >> 23 & 1 == 0 else i
        elif kind == 'mem':
            if r.random() < .5: i = i & 0xc7ffffff | 0x38000000
            if i & 0x3f000000 == 0x08000000: i |= (0x1f << 10 if r.random() < .7 else 0) | (0x1f << 16 if i >> 22 & 3 else 0)
            if i & 0x3b000000 == 0x39000000: i &= ~(0xfc0 << 10)
        if ok(i, kind.split(':')[0]): out.append(i)
    return out
def defined():
    # every setting of the bits that choose the SIMD or floating point operation, tried here once: which are not undefined?
    f = W + '/defined'
    if not os.path.exists(f):
        r = random.Random(1); all = [(k >> 15 & 15) << 28 | 7 << 25 | (k >> 11 & 15) << 21 | (k & 0x7ff) << 10 | r.getrandbits(10) for k in range(1 << 19)]; all = [i for i in all if ok(i, 'simd')]; good = []
        for a in range(0, len(all), 100000): p = all[a:a + 100000]; e = struct.unpack(f'<{len(p)}Q', ours(put(p, 1, 0, len(p), 2), 8 * len(p), 'defined')); good += [i for i, x in zip(p, e) if x == 0]
        open(f, 'w').write('\n'.join(map(str, good)))
    return [int(x) & ~0x3ff for x in open(f)]
def put(ins, seed, first, count, dump): return struct.pack('<4Q', seed, first, count, dump) + struct.pack(f'<{len(ins)}I', *ins)
def qemu(data, size, tag):
    f = f'{W}/{tag}.ram'; open(f'{W}/{tag}.in', 'wb').write(data)
    with open(f, 'wb') as h: h.truncate(RAM)
    subprocess.run(['qemu-system-aarch64', '-M', 'virt,memory-backend=ram,virtualization=off', '-cpu', 'cortex-a57', '-object', f'memory-backend-file,id=ram,size={RAM},mem-path={f},share=on', '-m', str(RAM >> 20), '-nographic', '-monitor', 'none', '-serial', 'none', '-nodefaults',
        '-device', f'loader,file={W}/h.bin,addr=0x40200000,force-raw=on', '-device', f'loader,file={W}/{tag}.in,addr=0x50000000,force-raw=on', '-device', 'loader,addr=0x40200000,cpu-num=0'], check=True, timeout=900)
    with open(f, 'rb') as h: h.seek(0x18000000); return h.read(size)
def ours(data, size, tag):
    open(f'{W}/{tag}.in2', 'wb').write(data)
    return subprocess.run([T + '/release/bare', f'{W}/h.bin', f'{W}/{tag}.in2', str(size)], check=True, stdout=subprocess.PIPE, timeout=100).stdout
def dis(i):
    r = subprocess.run(['llvm-mc-18', '--disassemble', '-triple=aarch64', '-mattr=+all'], input=' '.join('0x%02x' % b for b in struct.pack('<I', i)), text=True, capture_output=True).stdout.strip().split('\n')[-1].strip()
    return r if r and not r.startswith('.') else 'undefined'
def state(b):
    v = struct.unpack('<100Q', b[:800]); d = {f'x{k}': v[k] for k in range(31)}; d['sp'] = v[31]
    for k in range(32): d[f'q{k}'] = v[33 + 2 * k] << 64 | v[32 + 2 * k]
    for k, n in enumerate(('nzcv', 'fpcr', 'fpsr', 'esr')): d[n] = v[96 + k]
    return d
if __name__ == '__main__':
    kind, n, seed = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]); tag = f'{kind.replace(":", "_")}-{seed}'
    if not os.path.exists(W + '/h.bin') or os.environ.get('BUILD'): build()
    ins = make(kind, n, seed); d = put(ins, seed, 0, n, 0); a, b = qemu(d, 8 * n, tag), ours(d, 8 * n, tag)
    a, b = struct.unpack(f'<{n}Q', a), struct.unpack(f'<{n}Q', b); bad = [k for k in range(n) if a[k] != b[k]]
    print(f'{kind} seed {seed}: {n - len(bad)} of {n} the same, {len(set(a))} different results')
    seen = collections.OrderedDict()
    for k in bad[:4000]:
        t = dis(ins[k]).split(); s = (t[0], t[1].split('.')[1].split('[')[0].strip(',') if len(t) > 1 and '.' in t[1] else t[1][0] if len(t) > 1 else ''); seen.setdefault(s, []).append(k)
    print(' '.join(f'{m[0]}.{m[1]}:{len(v)}' for m, v in seen.items()))
    for m, v in list(seen.items())[:int(os.environ.get('SHOW', '12'))]:
        k = v[0]; d = put(ins, seed, k, 1, 1); x, y = state(qemu(d, 1024, tag)), state(ours(d, 1024, tag)); d = put([0xd503201f] * (k + 1), seed, k, 1, 1); z = state(ours(d, 1024, tag)); i = ins[k]
        regs = sorted({f'{t}{j}' for t in 'qx' for j in (i & 31, i >> 5 & 31, i >> 16 & 31, i >> 10 & 31) if j < 31 or t == 'q'}) if kind != 'int' else []
        print(f'{i:08x} {dis(i)}\n   fpcr {z["fpcr"]:x} fpsr {z["fpsr"]:x}; in: ' + ' '.join(f'{r}={z[r]:x}' for r in regs if r[0] == 'q'))
        for r in x:
            if x[r] != y[r]: print(f'   {r}: qemu {x[r]:x}, here {y[r]:x}')
    for e in ('ram', 'in', 'in2'): os.path.exists(f'{W}/{tag}.{e}') and os.remove(f'{W}/{tag}.{e}')
    sys.exit(bool(bad))

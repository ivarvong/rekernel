#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Puts a kernel into memory the way illumos's loader64.efi would: one flat file that starts with a tiny shim.

  mkboot.py -k unix -r rootfs -d dtb -o image [-m MiB] [-b ram base] [-a "boot args"] [-e name=value ...]

The file is loaded at base + 0x200000, and the processor starts at its first instruction, at EL1 or EL2, MMU off.
What dboot wants (uts/armv8/dboot/dboot_conf.c): FreeBSD-style module records for the kernel and the root file system,
an environment, a device tree, a UEFI memory map, a UEFI system table (an empty one) and scratch memory."""
import argparse, struct, fixfdt
p = argparse.ArgumentParser(); p.add_argument('-k'); p.add_argument('-r'); p.add_argument('-d'); p.add_argument('-o'); p.add_argument('-m', type=int, default=256)
p.add_argument('-b', type=lambda s: int(s, 0), default=0x40000000); p.add_argument('-a', default=''); p.add_argument('-e', action='append', default=[]); p.add_argument('-s', type=int, default=16, help='MiB of scratch')
p.add_argument('-x', action='append', default=[], help='leave out top-level device tree nodes that start with this')
p.add_argument('-t', action='store_true', help='leave out what of QEMU\'s device tree the boot does not need')
a = p.parse_args()
if a.t: a.x += 'virtio_mmio pcie fw-cfg flash pl061 pl031 gpio-keys platform-bus pmu'.split()
rd = lambda f: open(f, 'rb').read()
base, end = a.b, a.b + (a.m << 20); PG = 4096; up = lambda x: (x + PG - 1) & ~(PG - 1)
unix, root, dtb = rd(a.k), rd(a.r), fixfdt.fix(rd(a.d), a.b, a.m << 20, a.x); load = base + 0x200000
entry, phoff = struct.unpack_from('<QQ', unix, 24); n = struct.unpack_from('<H', unix, 56)[0]
for i in range(n):
    t, f, off, va, pa, fs, ms, al = struct.unpack_from('<IIQQQQQQ', unix, phoff + 56 * i)
    if t == 1 and va <= entry < va + ms: dboot = off + entry - va; break
assert dboot % PG == 0
at = {}; pos = load + PG; body = bytearray(PG)
def put(name, data):
    global pos
    at[name] = pos; body.extend(data + bytes(up(len(data)) - len(data))); pos = up(pos + len(data)); assert pos == load + len(body)
put('unix', unix); put('dtb', dtb)
env = {'bcons.uart.mmio_base': '0x9000000', 'bcons.uart.type': '0xe', 'motherboard-serial-ports-pa': '0x9000000', 'console': 'ttya', 'os_console': 'ttya', 'impl-arch-name': 'armv8', 'ISADIR': 'aarch64', 'fstype': 'hsfs'}
for e in a.e: k, v = e.split('=', 1); env[k] = v
put('env', b''.join(f'{k}={v}'.encode() + b'\0' for k, v in env.items() if v != '') + b'\0\0')
# an EFI system table that offers nothing: no configuration tables, no runtime services
put('systab', struct.pack('<QIIIIQIIQQQQQQQQQQ', 0x5453595320494249, 2 << 16 | 70, 120, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0))
put('root', root)
scratch = pos; ssz = a.s << 20; md_at = scratch + ssz; img_end = md_at + 4 * PG
U = 1 << 63 if False else 0xf
def desc(ty, lo, hi): return struct.pack('<IIQQQQ', ty, 0, lo, 0, (hi - lo) // PG, 0xf) + bytes(8)
mm = []                                       # conventional memory, and what the loader's data takes
if base < load: mm.append(desc(7, base, load))
mm.append(desc(2, load, img_end)); mm.append(desc(7, img_end, end))
mm = b''.join(mm); efimap = struct.pack('<QQI', len(mm), 48, 1); efimap += bytes(32 - len(efimap)) + mm
def rec(t, d): return struct.pack('<II', t, len(d)) + d + bytes(-len(d) % 8)
z = lambda s: s.encode() + b'\0'; q = lambda v: struct.pack('<Q', v); M = 0x8000
mods = rec(1, z('/platform/armv8/kernel/aarch64/unix')) + rec(2, z('elf kernel')) + (rec(6, z(a.a)) if a.a else b'') + rec(3, q(at['unix'])) + rec(4, q(len(unix)))
mods += rec(M | 0x1007, q(scratch)) + rec(M | 0x1008, q(ssz)) + rec(M | 6, q(at['env'])) + rec(M | 0x1003, q(at['dtb'])) + rec(M | 0xc, q(at['systab'])) + rec(M | 0x1004, efimap)
mods += rec(1, z('/platform/armv8/boot_archive')) + rec(2, z('rootfs')) + rec(3, q(at['root'])) + rec(4, q(len(root))) + struct.pack('<II', 0, 0)
# the module records sit in front, in the shim's own page or behind it if they are long
if len(mods) < PG - 64: body[64:64 + len(mods)] = mods; mp = load + 64
else: raise SystemExit('module records too long')
shim = [0x580000c0, 0x580000e1, 0xd61f0020, 0xd503201f, 0xd503201f, 0xd503201f]      # ldr x0, .+24; ldr x1, .+28; br x1
body[0:24] = struct.pack('<6I', *shim); body[24:40] = q(mp) + q(at['unix'] + dboot)
assert img_end < end, 'not enough memory'
open(a.o, 'wb').write(body)
print(f'image {len(body)} bytes at {load:#x}; unix {at["unix"]:#x} root {at["root"]:#x} scratch {scratch:#x} free from {img_end:#x} to {end:#x}')

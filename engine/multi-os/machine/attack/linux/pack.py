# SPDX-License-Identifier: MIT
# pack.py VMLINUZ INIT OUTDIR : takes the kernel out of its EFI wrapper, makes an initramfs with /init, and a device tree (Python only)
import gzip, struct, sys, zlib, os
v, init, out = open(sys.argv[1], 'rb').read(), open(sys.argv[2], 'rb').read(), sys.argv[3]
if v[4:8] == b'zimg': off, size = struct.unpack('<II', v[8:16]); print('compression', v[24:32]); v = zlib.decompressobj(31).decompress(v[off:off + size])
assert v[56:60] == b'ARMd'; open(out + '/Image', 'wb').write(v); print('text_offset', struct.unpack('<Q', v[8:16])[0], 'size', struct.unpack('<Q', v[16:24])[0])
def ent(n, mode, d=b'', rdev=(0, 0), ino=[0]):
    ino[0] += 1; h = b'070701' + b''.join(b'%08X' % x for x in (ino[0], mode, 0, 0, 1, 0, len(d), 0, 0, rdev[0], rdev[1], len(n) + 1, 0)); b = h + n.encode() + b'\0'; b += b'\0' * (-len(b) % 4) + d; return b + b'\0' * (-len(b) % 4)
rd = ent('dev', 0o40755) + ent('dev/console', 0o20600, rdev=(5, 1)) + ent('proc', 0o40755) + ent('sys', 0o40755) + ent('init', 0o100755, init) + ent('TRAILER!!!', 0); open(out + '/initrd', 'wb').write(rd)
S = {}; sb = b''; body = b''
def tok(t): global body; body += struct.pack('>I', t)
def prop(n, d):
    global body, sb
    if n not in S: S[n] = len(sb); sb += n.encode() + b'\0'
    if isinstance(d, str): d = d.encode() + b'\0'
    if isinstance(d, list): d = b''.join(struct.pack('>I', x) for x in d)
    body += struct.pack('>III', 3, len(d), S[n]) + d + b'\0' * (-len(d) % 4)
def node(n, props, kids=()):
    global body; tok(1); body += n.encode() + b'\0'; body += b'\0' * (-len(body) % 4)
    for k, d in props: prop(k, d)
    for k in kids: node(*k)
    tok(2)
RAM = int(os.environ.get('RAM', 512)) << 20; R = 0x40000000 + (RAM - 0x200000 - len(rd) & ~4095) # just below the device tree, where native.rs puts it
node('', [('#address-cells', [2]), ('#size-cells', [2]), ('compatible', 'linux,dummy-virt'), ('interrupt-parent', [1])], [
 ('chosen', [('bootargs', os.environ.get('ARGS', 'console=ttyAMA0 earlycon=pl011,0x9000000 rdinit=/init loglevel=4 nokaslr panic=-1')), ('stdout-path', '/pl011@9000000'), ('linux,initrd-start', [0, R]), ('linux,initrd-end', [0, R + len(rd)])]),
 ('memory@40000000', [('device_type', 'memory'), ('reg', [0, 0x40000000, 0, RAM])]),
 ('cpus', [('#address-cells', [1]), ('#size-cells', [0])], [('cpu@0', [('device_type', 'cpu'), ('compatible', 'arm,cortex-a57'), ('reg', [0])])]),
 ('psci', [('compatible', b'arm,psci-1.0\0arm,psci-0.2\0'), ('method', 'hvc')]),
 ('interrupt-controller@8000000', [('compatible', 'arm,cortex-a15-gic'), ('#interrupt-cells', [3]), ('interrupt-controller', b''), ('phandle', [1]), ('reg', [0, 0x8000000, 0, 0x10000, 0, 0x8010000, 0, 0x10000])]),
 ('timer', [('compatible', 'arm,armv8-timer'), ('interrupts', [1, 13, 0x104, 1, 14, 0x104, 1, 11, 0x104, 1, 10, 0x104]), ('always-on', b'')]),
 ('apb-pclk', [('compatible', 'fixed-clock'), ('#clock-cells', [0]), ('clock-frequency', [24000000]), ('phandle', [2])]),
 ('pl011@9000000', [('compatible', b'arm,pl011\0arm,primecell\0'), ('reg', [0, 0x9000000, 0, 0x1000]), ('interrupts', [0, 1, 4]), ('clocks', [2, 2]), ('clock-names', b'uartclk\0apb_pclk\0')])])
tok(9); off = 56; h = struct.pack('>10I', 0xd00dfeed, off + len(body) + len(sb), off, off + len(body), 40, 17, 16, 0, len(sb), len(body)); open(out + '/dtb', 'wb').write(h + b'\0' * 16 + body + sb)

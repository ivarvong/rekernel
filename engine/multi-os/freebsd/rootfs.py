#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""The files of a small root disk, on an ISO image, from FreeBSD's files in ROOT (see unpack.py).
  rootfs.py ROOT OUT.iso [EXTRA ...]    EXTRA: HOSTFILE:/path/in/guest[:mode]
Only files that LIST names go in, unedited. /etc/rekernel.mtree holds the owners and modes of METALOG, for newdisk.sh.
Needs genisoimage."""
import os, re, shutil, subprocess, sys, tempfile
root, out, extra = sys.argv[1], sys.argv[2], sys.argv[3:]
LIST = r'''bin/kenv bin/.* sbin/(init|mount|umount|mount_.*|ifconfig|sysctl|kldload|kldstat|kldunload|reboot|shutdown|halt|mdmfs|mdconfig|newfs|fsck.*|dmesg|route|ping|md5|sha256|nologin|devfs|fsync|ldconfig|swapon)
usr/bin/(id|env|awk|grep|egrep|sed|head|tail|sort|uniq|wc|cut|tr|time|xargs|find|which|uname|printf|true|false|seq|stat|du|touch|vmstat|fstat|top|cmp|diff|file2c|ktrace|kdump|truss|nc|less|vi|login|su|limits|basename|dirname|tee|mktemp|yes|procstat|ldd|uptime|w|ps|getconf|ipcs|lockf|expr|logger|time|nice|bc|dc|hexdump|od|strings|install|jot|script|netstat|sockstat|size|kenv|pgrep|killall|pkill)
usr/sbin/(dtrace|dwatch|lockstat|chown|pciconf|sysrc|jls|jail|jexec|pwd_mkdb|service|mtree|iostat|gstat|kldxref|daemon|makefs|plockstat|dtruss)
usr/lib/dtrace/.* usr/libexec/dwatch/.* libexec/ld-elf.so.1 lib/lib.*\.so.* usr/lib/lib.*\.so(\.[0-9]+)* lib/nvmecontrol/.*
etc/(passwd|master.passwd|group|pwd.db|spwd.db|login.conf.*|rc|rc.subr|rc.conf|defaults/.*|ttys|gettytab|shells|profile|services|protocols|hosts|nsswitch.conf|ld.*conf|libmap.conf|termcap.*|devd.conf|sysctl.conf|syslog.conf|network.subr|rc.shutdown|rc.d/.*|netconfig|host.conf|csh.*|fstab|crontab|newsyslog.conf|pam.d/.*|rc.initdiskless|rc.resume|rc.suspend|rc.bsdextended|rc.firewall)
usr/share/(misc/termcap.*|skel/.*) root/.* boot/kernel/(kernel|dtrace.*|opensolaris.ko|fbt.ko|systrace.*|profile.ko|sdt.ko|fasttrap.ko|dtmalloc.ko|kinst.ko|dtnfscl.ko|linker.hints|linux.*|crypto.ko|random.ko)'''.split()
keep = re.compile('^(%s)$' % '|'.join(LIST)); drop = re.compile(r'usr/lib/(libclang|libLLVM|liblldb|libprivate(gtest|gmock|llvm|clang|lldb|unbound|heimipc.)|libomp|libpmc\.|libgomp|clang|libzfsbootenv|libasan|libtsan)|.*\.(a|debug)$')
lines, dirs, seen = [], {}, set()
for line in open(root + '/METALOG'):
    p = line.split(' ', 1)[0]
    if not p.startswith('./') and p != '.': continue
    name = p[2:].replace('\\040', ' '); line = re.sub(r' (tags|flags|size|sha256digest|time)=\S+', '', line.rstrip('\n'))
    if ' type=dir' in line: dirs[name] = line; continue
    if name in seen: lines = [l for l in lines if l.split(' ', 1)[0] != p]
    if keep.match(name) and not drop.match(name): seen.add(name); lines.append(line)
def add(name, host, mode): lines.append(f'./{name} type=file uname=root gname=wheel mode={mode} contents={host}'); seen.add(name)
for e in extra: h, g, *m = e.split(':'); lines = [l for l in lines if l.split(' ', 1)[0] != '.' + g]; add(g[1:], os.path.abspath(h), m[0] if m else '0755')
need = {''} | {'/'.join(n.split('/')[:k]) for n in seen for k in range(1, n.count('/') + 1)} | set('dev proc tmp mnt root home var var/run var/log var/tmp var/db var/empty usr usr/local usr/local/bin data'.split())
head = [dirs.get(d, f'./{d} type=dir uname=root gname=wheel mode={"1777" if d in ("tmp", "var/tmp") else "0755"}') for d in sorted(need) if d]
with tempfile.TemporaryDirectory(dir=os.path.dirname(os.path.abspath(out))) as tmp: # the chosen files, and their owners and modes beside them
    for d in sorted(need): os.makedirs(f'{tmp}/r/{d}', exist_ok=True)
    spec = []
    for l in sorted(lines):
        n = l.split(' ', 1)[0].replace('\\040', ' '); m = re.search(r' contents=(\S+)', l); k = re.search(r' type=link .*link=(\S+)', l)
        if k: os.symlink(k[1], f'{tmp}/r/{n}')
        else: shutil.copyfile(m[1] if m else f'{root}/{n}', f'{tmp}/r/{n}')
        spec.append(re.sub(r' contents=\S+', '', l))
    open(tmp + '/r/etc/rekernel.mtree', 'w').write('#mtree 2.0\n. type=dir uname=root gname=wheel mode=0755\n' + '\n'.join(head + spec) + '\n')
    for path, ds, fs in os.walk(tmp + '/r', topdown=False):
        for x in ds + fs:
            if not os.path.islink(f'{path}/{x}'): os.chmod(f'{path}/{x}', 0o755)
            os.utime(f'{path}/{x}', (1800000000,) * 2, follow_symlinks=False)
    subprocess.run(['genisoimage', '-quiet', '-input-charset', 'utf-8', '-r', '-U', '-V', 'root', '-o', out, tmp + '/r'], check=True)
# The image holds the moment it was made in many places. Set them all to one time, so that the same files give the same image.
iso = bytearray(open(out, 'rb').read()); T = bytes([127, 1, 15, 8, 0, 0, 0]); todo = [16 * 2048 + 156]; done = set()
for k in range(4): iso[16 * 2048 + 813 + 17 * k:16 * 2048 + 830 + 17 * k] = b'2027011508000000\0'
while todo:
    r = todo.pop(); at, size = int.from_bytes(iso[r + 2:r + 6], 'little') * 2048, int.from_bytes(iso[r + 10:r + 14], 'little'); iso[r + 18:r + 25] = T
    if at in done: continue
    done.add(at); p = at
    while p < at + size:
        n = iso[p]
        if n == 0: p = (p // 2048 + 1) * 2048; continue
        iso[p + 18:p + 25] = T; k = iso.find(b'TF\x1a\x01\x0e', p, p + n)
        if k >= 0: iso[k + 5:k + 26] = T * 3
        c = iso.find(b'CE\x1c\x01', p, p + n) # what didn't fit goes on in another place
        if c >= 0: b = int.from_bytes(iso[c + 4:c + 8], 'little') * 2048 + int.from_bytes(iso[c + 12:c + 16], 'little'); e = b + int.from_bytes(iso[c + 20:c + 24], 'little'); k = iso.find(b'TF\x1a\x01\x0e', b, e); iso[k + 5:k + 26] = T * 3 if k >= 0 else iso[k + 5:k + 26]
        if iso[p + 25] & 2: todo.append(p)
        p += n
open(out, 'wb').write(iso)
print(f'{len(seen)} files, {os.path.getsize(out) >> 20} MB')

#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""The files of a small root disk, on an ISO image, from FreeBSD's files in ROOT (see unpack.py).
  root.py ROOT OUT.iso [EXTRA ...]    EXTRA: HOSTFILE:/path/in/guest[:mode]
Only files that LIST names go in, unedited, and the libraries that they need. (From the multi-OS set-up's rootfs.py.) /etc/rekernel.mtree holds the owners and modes of METALOG, and /etc/rekernel.links the hard links, for newdisk.sh.
Needs genisoimage."""
import os, re, shutil, subprocess, sys, tempfile
root, out, extra = sys.argv[1], sys.argv[2], sys.argv[3:]
LIST = r'''bin/(sh|pax|cat|chflags|chmod|cp|date|dd|df|echo|ed|expr|hostname|kenv|kill|pkill|pgrep|ln|ls|link|mkdir|mv|ps|pwait|pwd|realpath|rm|rmdir|setfacl|getfacl|sleep|stty|sync|test|\[|unlink|uuidgen|cpuset|domainname|timeout|nproc)
sbin/(init|mount|umount|mount_(nullfs|fdescfs|procfs|tmpfs|ufs|cd9660)|ifconfig|sysctl|reboot|halt|shutdown|fastboot|fasthalt|mdconfig|mdmfs|newfs|fsck|fsck_ffs|fsck_ufs|fsck_4.2bsd|dumpfs|tunefs|dmesg|route|ping|ping6|md5|md5sum|sha1|sha1sum|sha256|sha256sum|sha512|sha512sum|nologin|devfs|fsync|ldconfig|swapon|swapoff|kldload|kldstat|kldunload)
usr/bin/(id|groups|whoami|env|awk|nawk|grep|egrep|fgrep|zgrep|sed|head|tail|sort|uniq|wc|cut|tr|time|xargs|find|which|whereis|uname|printf|true|false|seq|stat|readlink|du|touch|vmstat|fstat|top|cmp|comm|diff|sdiff|patch|paste|join|split|csplit|fold|fmt|column|rev|expand|unexpand|nl|tac|tee|yes|procstat|ldd|uptime|w|getconf|getent|getopt|ipcs|ipcrm|lockf|logger|logname|nice|nohup|renice|bc|dc|hexdump|hd|od|xxd|strings|install|jot|script|netstat|sockstat|killall|mktemp|fsync|truncate|mkfifo|basename|dirname|base64|b64encode|b64decode|bintrans|uuencode|uudecode|fetch|nc|host|tar|bsdtar|cpio|bsdcpio|gzip|gunzip|gzcat|zcat|bzip2|bunzip2|bzcat|xz|unxz|xzcat|zstd|unzstd|zstdcat|limits|su|more|less|vi|ex|ktrace|kdump|truss|tty|tput|cksum|sum|chgrp|cal|look|shuf|random|tsort|file2c|m4|pathchk|sleep|protect|minherit|rs|lam|ncal|apply|size|mt|locale|iconv|tset|reset|clear|units|unzip|csh|users|who|last)
usr/sbin/(chown|chroot|daemon|pwd_mkdb|pw|jail|jexec|jls|sysrc|service|mtree|iostat|arp|tcpdump|mknod|setfmac|cpucontrol|lsvfs|vipw|nologin|nscd)
libexec/ld-elf.so.1 libexec/ld-elf.so.hints var/run/ld-elf.so.hints usr/libexec/(flua|getty)
etc/(passwd|master.passwd|group|pwd.db|spwd.db|login.conf.*|shells|profile|services|protocols|nsswitch.conf|ld.*conf|libmap.conf|netconfig|host.conf|csh.*|fstab|ttys|gettytab|sysctl.conf)
usr/share/(misc/termcap|misc/termcap.db) root/\.(profile|shrc) boot/kernel/(nullfs|fdescfs|unionfs|mqueuefs|sem|accf_data|accf_http|accf_dns)\.ko'''.split()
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
def needed(p):
    try: t = subprocess.run(['readelf', '-dW', p], capture_output=True, text=True).stdout
    except OSError: return []
    return re.findall(r'\(NEEDED\).*\[(.*?)\]', t) + re.findall(r'\(FILTER\).*\[(.*?)\]', t)
where = {}
for line in open(root + '/METALOG'):
    p = line.split(' ', 1)[0][2:]
    if re.match(r'(usr/)?lib/lib[^/]*\.so(\.\d+)*$', p): where.setdefault(os.path.basename(p), (p, line))
libs = {'libthr.so.3', 'libm.so.5', 'libc++.so.1', 'libgcc_s.so.1', 'librt.so.1', 'libutil.so.9', 'libz.so.6', 'libcrypt.so.5', 'libexecinfo.so.1', 'libcrypto.so.30', 'libssl.so.30'} # and what programs brought along often need
todo = [f'{root}/{n}' for n in seen if re.match(r'(usr/)?(s?bin|libexec)/', n) and os.path.isfile(f'{root}/{n}')] + [f'{root}/{where[l][0]}' for l in libs]
for p in todo:
    for l in needed(p):
        if l in where and l not in libs: libs.add(l); todo.append(f'{root}/{where[l][0]}')
for l in sorted(libs): p, line = where[l]; seen.add(p); lines.append(re.sub(r' (tags|flags|size|sha256digest|time)=\S+', '', line.rstrip('\n')))
need = {''} | {'/'.join(n.split('/')[:k]) for n in seen for k in range(1, n.count('/') + 1)} | set('dev proc tmp mnt root home var var/run var/log var/tmp var/db var/empty usr usr/local usr/local/bin usr/local/lib data .rekernel .rekernel/work'.split())
head = [dirs.get(d, f'./{d} type=dir uname=root gname=wheel mode={"1777" if d in ("tmp", "var/tmp") else "0755"}') for d in sorted(need) if d]
with tempfile.TemporaryDirectory(dir=os.path.dirname(os.path.abspath(out))) as tmp: # the chosen files, and their owners and modes beside them
    for d in sorted(need): os.makedirs(f'{tmp}/r/{d}', exist_ok=True)
    spec, first, links = [], {}, []
    for l in sorted(lines):
        n = l.split(' ', 1)[0].replace('\\040', ' '); m = re.search(r' contents=(\S+)', l); k = re.search(r' type=link .*link=(\S+)', l)
        if k: os.symlink(k[1], f'{tmp}/r/{n}')
        elif not m and (i := os.stat(f'{root}/{n}')).st_nlink > 1 and first.setdefault(i.st_ino, n) != n: os.link(f'{tmp}/r/{first[i.st_ino]}', f'{tmp}/r/{n}'); links.append(f'ln -f /mnt/{first[i.st_ino]} /mnt/{n}') # FreeBSD's hard links, made on the disk
        else: shutil.copyfile(m[1] if m else f'{root}/{n}', f'{tmp}/r/{n}')
        spec.append(re.sub(r' contents=\S+', '', l))
    open(tmp + '/r/etc/rekernel.links', 'w').write('\n'.join([*links, 'ln /mnt/.rekernel/rescue /mnt/.rekernel/sh', '']))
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

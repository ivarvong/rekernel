#!/bin/sh
# SPDX-License-Identifier: MIT
# setup.sh FOLDER: all that the tests here need. FREEBSD: a folder that ../freebsd/setup.sh made, or it is made now. No kernel is compiled:
# Linux is Alpine's own. ../pinned.py fetches the files. When one has gone from its server, put a saved copy into FOLDER/files. Needs what ../freebsd/setup.sh needs, and Zig 0.16 (ZIG=path).
set -eu; H=$(cd "$(dirname "$0")" && pwd); mkdir -p "$1/files"; D=$(cd "$1" && pwd); L=$H/../linux; cd "$D"
F=${FREEBSD:-$D/freebsd}; [ -e "$F/fbsd.img" ] || sh "$H/../freebsd/setup.sh" "$F"
python3 -I "$H/../pinned.py" files linux
cp "$F/machine.wasm" released.wasm; sh "$H/build.sh" "$D"; PLANT="/pub fn answer/,/^    }/s/self.pc = self.pc.wrapping_add(4);//" NAME=planted sh "$H/build.sh" "$D"; sh "$H/guest/build.sh" "$D"
"${ZIG:-zig}" cc -target arm-linux-musleabi -static -s -o thirtytwo "$H/guest/thirtytwo.c"
"${ZIG:-zig}" cc -target aarch64-linux-musl -mcpu=generic -O1 -static -s -w -o rules "$H/../../library/test/rules/rules.c" # ways round a rule, from the tests of ../../library
echo "== Linux: Alpine's kernel and programs"
cp files/kernel/System.map linux.map; python3 -I "$L/unzboot.py" files/kernel/vmlinuz linux.kernel
python3 -I "$L/mkroot.py" linux.cpio files/alpine-minirootfs-3.25.1-aarch64.tar.gz $(ls files/*.apk | grep -vE "linux-virt|nginx|openssl|pcre2") init="$L/guest/init" run.sh="$H/guest/ready.sh" bin/probe=probe-linux bin/thirtytwo=thirtytwo bin/rules=rules
sh "$L/dtb.sh" linux.dtb "console=ttyAMA0 quiet nokaslr panic=-1 rdinit=/init" 256 linux.cpio
echo "== FreeBSD: its kernel, and its disk with our program on it"
cp "$F/g.dtb" freebsd.dtb; cp "$F/r145/boot/kernel/kernel" freebsd.kernel
cd "$H/../freebsd"; python3 rootfs.py "$F/r145" "$D/freebsd.iso" rc:/etc/rc:0644 newdisk.sh:/etc/newdisk.sh:0644 $(for f in guest/*; do echo "$f:/root/${f#guest/}:0644"; done) "$F/pkg/redis/usr/local/bin/redis-server:/usr/local/bin/redis-server" "$F/pkg/redis/usr/local/bin/redis-cli:/usr/local/bin/redis-cli" "$F/r145/usr/bin/fsync:/usr/bin/fsync" "$D/probe-freebsd:/bin/probe" "$D/thirtytwo:/bin/thirtytwo" "$D/probe-linux-branded:/bin/probe-linux"
TRIAL=$F node ../machine/newdisk.mjs "$D/freebsd.iso" "$D/freebsd.img"
cd "$D"; sha256sum released.wasm filter.wasm linux.kernel linux.cpio freebsd.kernel freebsd.img

#!/bin/sh
# SPDX-License-Identifier: MIT
# run.sh: a debugger's single steps, breakpoints and watchpoints on FreeBSD, and the addresses that a faulting program sees.
# Needs TRIAL (the folder of ../../../freebsd/setup.sh), and clang and lld for step.c.
set -e; here=$(cd "$(dirname "$0")" && pwd); W=$(mktemp -d); B=$TRIAL/pkg/redis/usr/local/bin
clang --target=aarch64-unknown-freebsd14.5 --sysroot="$TRIAL/r145" -O1 -w -fuse-ld=lld -o "$W/step" "$here/step.c"
cd "$here/../../../freebsd"; python3 rootfs.py "$TRIAL/r145" "$W/root.iso" rc:/etc/rc:0644 newdisk.sh:/etc/newdisk.sh:0644 "$B/redis-server:/usr/local/bin/redis-server" "$W/step:/root/step:0755" >/dev/null 2>&1
cd ../machine; node newdisk.mjs "$W/root.iso" "$W/step.img" >/dev/null; DISK=$W/step.img node freebsd.mjs 1 /root/step 2>/dev/null | tee "$W/out"; [ "$(grep -c 'works$\|right$' "$W/out")" = 6 ]; rm -r "$W"

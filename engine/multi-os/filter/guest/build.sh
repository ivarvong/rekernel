#!/bin/sh
# SPDX-License-Identifier: MIT
# guest/build.sh FOLDER: probe.c for both systems, static and without a C library. Needs Zig 0.16 (ZIG=path), for its clang and lld.
set -eu; Z=${ZIG:-zig}; O=$1; cd "$(dirname "$0")"
for t in linux freebsd; do
	"$Z" cc -target aarch64-$t -mcpu=generic -O2 -c -ffreestanding -fno-stack-protector -fno-builtin -mgeneral-regs-only -g0 -Wall -Wno-unused-function -o "$O/probe-$t.o" probe.c
	"$Z" ld.lld -static -z max-page-size=4096 -o "$O/probe-$t" "$O/probe-$t.o"; done
[ "$(dd if="$O/probe-freebsd" bs=1 skip=7 count=1 2>/dev/null | od -An -tu1 | tr -d ' ')" = 9 ] || printf '\011' | dd of="$O/probe-freebsd" bs=1 seek=7 conv=notrunc 2>/dev/null # says that it's for FreeBSD
cp "$O/probe-linux" "$O/probe-linux-branded"; printf '\003' | dd of="$O/probe-linux-branded" bs=1 seek=7 conv=notrunc 2>/dev/null # says that it's for Linux, which FreeBSD wants to know

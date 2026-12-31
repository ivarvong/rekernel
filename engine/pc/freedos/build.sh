#!/bin/sh
# SPDX-License-Identifier: MIT
# build.sh FOLDER: builds FreeDOS's kernel, its two boot sectors and COMMAND.COM from their unchanged source into FOLDER.
# Set WATCOM to an Open Watcom that you have, or it is built from its source first, which takes about 20 minutes and 3 GB. Needs git, make, gcc and nasm.
# What comes out is GPL-2.0 (FreeDOS). If you hand it out, offer the source of the commits below with it.
set -eu; OUT=$(mkdir -p "$1" && cd "$1" && pwd); W=${WORK:-$(mktemp -d)}; mkdir -p "$W"
get() { [ -d "$W/$1" ] || { git init -q "$W/$1" && git -C "$W/$1" fetch -q --depth 1 "https://github.com/$2" "$3" && git -C "$W/$1" checkout -q FETCH_HEAD && git -C "$W/$1" submodule -q update --init --recursive --depth 1; }; }
if [ -z "${WATCOM:-}" ]; then
	get watcom open-watcom/open-watcom-v2 67bb3be3d0e022f6ba1da5c39834b315d3dbf5e6
	(cd "$W/watcom"; export OWROOT="$W/watcom" OWTOOLS=GCC OWDOCBUILD=0 OWDISTRBUILD=0 OWGUINOBUILD=1 OWDOCQUIET=1 OWVERBOSE=0 OWOBJDIR=binbuild; set +eu; . ./cmnvars.sh; cd "$W/watcom"; ./build.sh rel) > "$W/watcom.log" 2>&1
	WATCOM="$W/watcom/rel"
fi
export WATCOM PATH="$WATCOM/binl64:$PATH"; unset INCLUDE
get kernel FDOS/kernel 5ffb5502d39a10a30f5b8a9e8beeba0bf30245d3   # ke2046
get freecom FDOS/freecom 352c845032584fbda68ba7dd7df36b46c6b74f3c  # 0.87
(cd "$W/kernel"; make all XCPU=86 XUPX=) > "$W/kernel.log" 2>&1
(cd "$W/freecom"; INCLUDE="$WATCOM/h" ./build.sh -r wc english) > "$W/freecom.log" 2>&1
cp "$W/kernel/bin/kernel.sys" "$W/freecom/command.com" "$OUT/"; for n in 12 16; do cp "$W/kernel/boot/fat${n}com.bin" "$OUT/fat$n.bin"; done
cd "$OUT"; sha256sum kernel.sys fat12.bin fat16.bin command.com

#!/bin/bash
# SPDX-License-Identifier: MIT
# build.sh OUT [WORK]: the kernel folder for FreeBSD 14.5 on arm64, from FreeBSD's own downloads. No patch, and nothing of FreeBSD is compiled. FreeBSD makes
# both file systems itself, in the machine, with its own newfs. Downloads 187 MB into WORK (OUT.work) once.
# Needs curl, python3 with lzma, dtc, genisoimage, rustup, and Node 24. On Ubuntu 24.04:
#   apt install device-tree-compiler genisoimage
# FACTS=1: makes kernel.json again too, from FreeBSD's debug symbols and source (another 300 MB, and needs nm and gdb-multiarch), and compares it with the one here.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); mkdir -p "$1" "${2:-$1.work}/dl"; O=$(cd "$1" && pwd); W=$(cd "${2:-$1.work}" && pwd)
echo "== our machine"
sh "$here/../build-machine.sh" "$O"; export MACHINE="$O/machine.wasm"
echo "== FreeBSD's files"
REL=https://download.freebsd.org/releases/arm64/14.5-RELEASE
get() { [ -f "$W/dl/$1" ] || { curl -fsS --retry 3 -o "$W/dl/$1.part" "$REL/$1"; mv "$W/dl/$1.part" "$W/dl/$1"; }; echo "$2  $W/dl/$1" | sha256sum -c -; }
get kernel.txz 82a35be62ee66494e58f5306f86ed89aadfbd030a78021a35df0e6b0890e1a3e
get base.txz 4b7a61ed4ddbd598b5048d5800898ba0d43dcba4cdb12ba58302e0202eaa26aa
[ -e "$W/root/done" ] || { rm -rf "$W/root"; python3 -I "$here/unpack.py" "$W/root" "$W/dl"; touch "$W/root/done"; }
cp "$W/root/boot/kernel/kernel" "$O/kernel"; cp "$here/kernel.json" "$O/kernel.json"
dtc -q -I dts -O dtb -o "$O/machine.dtb" "$here/machine.dts"
dtc -q -I dts -O dtb -o "$W/make.dtb" "$here/machine-one-disk.dts"
sh "$here/image.sh" "$W/root" "$W/root.iso"
echo "== FreeBSD makes its disks"
make() { node "$here/make.mjs" "$O/kernel" "$W/make.dtb" "$W/root.iso" "$@"; }
make newdisk 1024 "$O/root.pages" # only the pages that aren't zero
make newdata 1024 "$O/data.pages"
if [ -n "${FACTS:-}" ]; then echo "== kernel.json, from the debug symbols and the source"
	get kernel-dbg.txz 694dd980b05932cb046eb5c4abfb65337a6fea6d96a4b445ff41c524e53970c5
	get src.txz 267fb92d47160d81011127dbd742a96a98e783c27f00886612520940d9e688aa
	mkdir -p "$W/facts"; tar xJf "$W/dl/kernel-dbg.txz" -C "$W/facts" ./usr/lib/debug/boot/kernel/kernel.debug; tar xJf "$W/dl/src.txz" -C "$W/facts" usr/src/sys
	python3 -I "$here/facts.py" "$O/kernel" "$W/facts/usr/lib/debug/boot/kernel/kernel.debug" "$W/facts/usr/src/sys" "$here/programs.txt" > "$W/kernel.json"
	cmp "$W/kernel.json" "$here/kernel.json" && echo "the same as here"
fi
(cd "$O" && sha256sum machine.wasm kernel machine.dtb root.pages data.pages)

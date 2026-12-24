#!/bin/sh
# SPDX-License-Identifier: MIT
# setup.sh DIR: everything that ../machine/*freebsd.mjs needs, from nothing, in DIR. No patch, and nothing of FreeBSD is compiled.
# Needs curl, python3, zstd, dtc, genisoimage, Node 24 and Rust 1.100.1 with wasm32-unknown-unknown (rustup fetches it). About 190 MB of downloads.
set -eu
here=$(cd "$(dirname "$0")" && pwd); mkdir -p "$1/dl"; cd "$1"; D=$PWD
python3 -I "$here/../pinned.py" dl freebsd # when a file has gone from FreeBSD's servers: a saved copy in DIR/dl, or LATER=1
[ -e r145/METALOG.done ] || { python3 "$here/unpack.py" r145 dl; touch r145/METALOG.done; }
mkdir -p pkg/redis; tar --zstd -xf dl/redis.pkg -C pkg/redis
sed 's|BOOTARGS||' "$here/machine.dts" | dtc -q -I dts -O dtb -o g.dtb
cp "$here/freebsd-14.5.json" freebsd.json
"$here/../build-machine.sh" "$D"
sh "$here/image.sh" "$D/r145" "$D/pkg/redis/usr/local/bin" "$D/root.iso"
TRIAL=$D node "$here/../machine/newdisk.mjs" "$D/root.iso" "$D/fbsd.img"
sha256sum machine.wasm fbsd.img

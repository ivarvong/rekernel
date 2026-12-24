#!/bin/bash
# SPDX-License-Identifier: MIT
# build.sh [DIR]: everything that the runs here need, from pinned sources. Nothing in Linux is changed: no patch, no edited
# file, and the configuration is the kernel's own `make virtconfig`. About 15 minutes on 4 cores, 4 GB of disk.
# Needs git, make, gcc, bc, flex, bison, python3, tar, dtc, mke2fs, libssl and libelf headers, an arm64 cross compiler
# (aarch64-linux-gnu-), Rust 1.100.1 with the target wasm32-unknown-unknown (rustup fetches it), and Node 24. On Ubuntu 24.04:
#   apt install gcc-aarch64-linux-gnu device-tree-compiler flex bison bc libelf-dev libssl-dev e2fsprogs
# LINUX_GIT: another copy of the stable tree.
# Alpine's files: ../pinned.py fetches them. When one has gone from Alpine's servers it says so. Put a saved copy into DIR/files, or say LATER=1.
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd); D=${1:-/tmp/rekernel-linux}; mkdir -p "$D/files"; cd "$D"
COMMIT=7595a62d45ee1a2297eafa5f2ef5d0a45142d84d   # Linux 7.3.4, tag v7.3.4 of the stable tree
GIT=${LINUX_GIT:-https://git.kernel.org/pub/scm/linux/kernel/git/stable/linux.git}

echo "== Alpine's files"
python3 -I "$H/../pinned.py" files linux

echo "== the machine"
"$H/../build-machine.sh" "$D"
(cd "$H/../machine" && CARGO_TARGET_DIR="$D/target" cargo build -q --release 2> "$D/cargo.log") || { grep -A 5 '^error' "$D/cargo.log"; exit 1; }  # the native program, for some of the tests

echo "== Alpine's kernel, as Alpine built it"
cp files/kernel/vmlinuz vmlinuz; cp files/kernel/System.map alpine.map
python3 -I "$H/unzboot.py" vmlinuz alpine.Image

echo "== roots, device trees and an empty disk"
ROOT="files/alpine-minirootfs-3.25.1-aarch64.tar.gz $(ls files/*.apk | grep -vE "linux-virt|nginx|openssl|pcre2")"; WEB="$ROOT $(ls files/*.apk | grep -E "nginx|openssl|pcre2")"
for r in race redis work disk check web; do A=$ROOT; [ $r = web ] && A=$WEB; python3 -I "$H/mkroot.py" $r.cpio $A init="$H/guest/init" run.sh="$H/guest/$r.sh"
  sh "$H/dtb.sh" $r.dtb "console=ttyAMA0 quiet nokaslr panic=-1 rdinit=/init date=1798761600" 256 $r.cpio; done
# The tests of the processor: a small program of ours, and one of the attacker's as the first process.
aarch64-linux-gnu-gcc -O1 -static -w -o spaces "$H/guest/spaces.c"; aarch64-linux-gnu-gcc -O1 -static -no-pie -w -o gaps "$H/../machine/attack/linux/init.c"
for r in processor reuse; do python3 -I "$H/mkroot.py" $r.cpio $ROOT init="$H/guest/init" run.sh="$H/guest/$r.sh" spaces=spaces; sh "$H/dtb.sh" $r.dtb "console=ttyAMA0 quiet nokaslr panic=-1 rdinit=/init date=1798761600" 256 $r.cpio; done
sh "$H/dtb.sh" processor-kaslr.dtb "console=ttyAMA0 quiet kpti=1 panic=-1 rdinit=/init date=1798761600" 256 processor.cpio
cp race.cpio kaslr.cpio; sh "$H/dtb.sh" kaslr.dtb "console=ttyAMA0 quiet panic=-1 rdinit=/init date=1798761600" 256 kaslr.cpio
python3 -I "$H/mkroot.py" gaps.cpio init=gaps; sh "$H/dtb.sh" gaps.dtb "console=ttyAMA0 loglevel=4 nokaslr panic=-1 rdinit=/init date=1798761600" 256 gaps.cpio
rm -f disk.img; U=11111111-2222-3333-4444-555555555555; E2FSPROGS_FAKE_TIME=1700000000 mke2fs -q -t ext4 -U $U -E hash_seed=$U,lazy_itable_init=0,lazy_journal_init=0 -b 4096 -F disk.img 64M

echo "== Linux 7.3.4"
if [ ! -d linux/.git ]; then git init -q linux; git -C linux fetch -q --depth 1 "$GIT" tag v7.3.4; git -C linux checkout -q FETCH_HEAD; fi
[ "$(git -C linux rev-parse HEAD)" = $COMMIT ] && [ -z "$(git -C linux status --porcelain)" ] || { echo "linux isn't $COMMIT, unchanged"; exit 1; }
unset KCFLAGS KAFLAGS KCPPFLAGS KCONFIG_ALLCONFIG KBUILD_DEFCONFIG LOCALVERSION LLVM   # the caller's, which would change the kernel
export ARCH=arm64 CROSS_COMPILE=aarch64-linux-gnu- KBUILD_BUILD_TIMESTAMP=2026-12-24 KBUILD_BUILD_USER=rekernel KBUILD_BUILD_HOST=rekernel
make -s -C linux O="$D/kernel" virtconfig; make -s -C linux O="$D/kernel" -j"$(nproc)" Image
python3 -I -c 'import re,json,sys; print(json.dumps({int(m[1]): m[3] for m in (re.match(r"(\d+)\s+(\S+)\s+(\S+)", l) for l in open(sys.argv[1])) if m and m[2] in ("common", "64", "renameat", "rlimit", "memfd_secret", "stat64")}))' linux/scripts/syscall.tbl > syscalls.json
sha256sum machine.wasm kernel/arch/arm64/boot/Image alpine.Image race.cpio race.dtb disk.img
echo "Try: LINUX_DIR=$D node $H/one.mjs virt redis"

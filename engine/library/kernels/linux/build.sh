#!/bin/bash
# SPDX-License-Identifier: MIT
# build.sh OUT [WORK]: the kernel folder for Linux 7.3.4, built from kernel.org's source. No patch, and the configuration is the kernel's own `make virtconfig`.
# About 15 minutes on 4 cores and 4 GB of disk in WORK (OUT.work), which a second run uses again.
# Needs git, make, gcc, bc, flex, bison, libssl and libelf headers, an arm64 cross compiler, rustup, and Node 24. On Ubuntu 24.04:
#   apt install gcc-aarch64-linux-gnu flex bison bc libelf-dev libssl-dev
# REKERNEL_KERNEL: rekernel's own kernel, whose first files (BusyBox and a shell) this one gets too.
# LINUX_GIT: another copy of the stable tree. The script checks the commit, whichever it is.
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd); mkdir -p "$1" "${2:-$1.work}"; O=$(cd "$1" && pwd); W=$(cd "${2:-$1.work}" && pwd)
: "${REKERNEL_KERNEL:?the .wasm file of rekernel\'s own kernel}"
COMMIT=7595a62d45ee1a2297eafa5f2ef5d0a45142d84d   # tag v7.3.4 of the stable tree
GIT=${LINUX_GIT:-https://git.kernel.org/pub/scm/linux/kernel/git/stable/linux.git}

echo "== our machine"
sh "$H/../build-machine.sh" "$O"
echo "== the first files"
node -e 'const fs = require("fs"); fs.writeFileSync(process.argv[2], new Uint8Array(WebAssembly.Module.customSections(new WebAssembly.Module(fs.readFileSync(process.argv[1])), "unkernel.initrd")[0]))' "$REKERNEL_KERNEL" "$O/programs.cpio"
echo "== Linux 7.3.4"
[ -d "$W/linux/.git" ] || git init -q "$W/linux"
if ! git -C "$W/linux" rev-parse -q --verify HEAD > /dev/null; then git -C "$W/linux" fetch -q --depth 1 "$GIT" tag v7.3.4; git -C "$W/linux" checkout -q FETCH_HEAD; fi
[ "$(git -C "$W/linux" rev-parse HEAD)" = $COMMIT ] && [ -z "$(git -C "$W/linux" status --porcelain)" ] || { echo "$W/linux isn't $COMMIT, unchanged"; exit 1; }
export ARCH=arm64 CROSS_COMPILE=aarch64-linux-gnu- KBUILD_BUILD_TIMESTAMP=2026-12-24 KBUILD_BUILD_USER=rekernel KBUILD_BUILD_HOST=rekernel
# Linux compiles nothing with Rust here, but it writes the version that it finds into its configuration, and that is a part of the file.
export RUSTUP_TOOLCHAIN=1.100.1; rustc --version | grep -q '^rustc 1\.100\.1 ' || { echo "needs Rust 1.100.1: rustup toolchain install 1.100.1"; exit 1; }
# The linker's build ID is also of the debug information, which has the folder's name in it. Without that name the kernel is the same file wherever it is built.
unset KCPPFLAGS KCONFIG_ALLCONFIG KBUILD_DEFCONFIG LOCALVERSION LLVM   # the caller's, which would change the kernel
export KCFLAGS="-fdebug-prefix-map=$W=/build" KAFLAGS="-fdebug-prefix-map=$W=/build"
[ -f "$W/kernel/.config" ] || make -s -C "$W/linux" O="$W/kernel" virtconfig
make -s -C "$W/linux" O="$W/kernel" -j"$(nproc)" Image; make -s -C "$W/linux" O="$W/kernel" -j"$(nproc)" modules_prepare
cp "$W/kernel/arch/arm64/boot/Image" "$O/Image"
echo "== where things are in it"
mkdir -p "$W/facts"; cp "$H/offsets.c" "$H/Makefile" "$W/facts/"
make -s -C "$W/linux" O="$W/kernel" M="$W/facts" offsets.s
node "$H/facts.mjs" "$W/kernel/System.map" "$W/facts/offsets.s" "Linux 7.3.4" "$O/Image" > "$O/kernel.json"
(cd "$O" && sha256sum machine.wasm Image programs.cpio kernel.json)

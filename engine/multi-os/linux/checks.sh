#!/bin/sh
# SPDX-License-Identifier: MIT
# checks.sh FOLDER: every check in CLAIMS.md but the build and the speed, results into FOLDER. About 9 minutes on 4 cores.
# Needs qemu-system-aarch64 with its ROM files (apt install qemu-system-arm ipxe-qemu), and LINUX_DIR as build.sh left it.
cd "$(dirname "$0")"; O=${1:-/tmp/rekernel-linux-results}; mkdir -p "$O"
sha256sum "${LINUX_DIR:=/tmp/rekernel-linux}/machine.wasm" | cut -c1-64 > "$O/machine.txt"; export LINUX_DIR
node replay.mjs virt 40 4 seeds > "$O/replay-virt.txt" 2>&1
node replay.mjs alpine 10 4 seeds > "$O/replay-alpine.txt" 2>&1
ROOT=kaslr node replay.mjs virt 6 4 seeds > "$O/replay-virt-kaslr.txt" 2>&1
ROOT=web node replay.mjs virt 6 4 seeds > "$O/replay-virt-web.txt" 2>&1
(node replay.mjs virt 0 2 forks,plants > "$O/forks-plants-virt.txt" 2>&1) &
(node replay.mjs alpine 0 2 forks > "$O/forks-alpine.txt" 2>&1) & wait
(node processor.mjs virt > "$O/processor-virt.txt" 2>&1) & (node processor.mjs alpine > "$O/processor-alpine.txt" 2>&1) &
(for k in virt alpine; do for r in redis check web; do sh qemu.sh $k $r; done; done > "$O/qemu.txt" 2>&1) & wait
(node date.mjs > "$O/date.txt" 2>&1) & (node disk.mjs virt > "$O/disk.txt" 2>&1) & (node strace.mjs virt redis 1 5003 "$LINUX_DIR/calls.txt" > "$O/strace.txt" 2>&1; head -143 "$LINUX_DIR/calls.txt.stacks" > "$O/redis-stacks.txt") &
(for r in "virt race 4" "virt race 5" "alpine race 3"; do node watched.mjs $r; done > "$O/watched.txt" 2>&1) & wait

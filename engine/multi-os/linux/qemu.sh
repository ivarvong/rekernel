#!/bin/sh
# SPDX-License-Identifier: MIT
# qemu.sh KERNEL ROOT: the same kernel and files in QEMU's arm64 computer and in ours; what the programs say is compared.
# Left out: times, speeds, process numbers, and what comes from chance (run_id, a random member).
D=${LINUX_DIR:-/tmp/rekernel-linux}; H=$(dirname "$0"); case $1 in virt) K=$D/kernel/arch/arm64/boot/Image;; *) K=$D/$1.Image;; esac
plain() { tr -d '\r' | sed -n '/^up:/,/^end /p' | grep -vE 'run_id|per second|^[a-h] [a-h] [a-h] $|M (0|2)|^mark|^  [a-z]' ; }
timeout 110 qemu-system-aarch64 -M virt,gic-version=2 -cpu cortex-a57 -m 256 -nographic -no-reboot -kernel "$K" -initrd "$D/$2.cpio" -append "console=ttyAMA0 quiet nokaslr panic=-1 rdinit=/init date=${DATE:-1798761600}" < /dev/null 2>&1 | plain > "$D/qemu-$1-$2.txt" &
node "$H/one.mjs" "$1" "$2" 1 | plain > "$D/ours-$1-$2.txt"; wait
if ! grep -q "^end 0" "$D/ours-$1-$2.txt"; then echo "$1 $2: NOTHING TO COMPARE, our run did not finish"; exit 1
elif cmp -s "$D/qemu-$1-$2.txt" "$D/ours-$1-$2.txt"; then echo "$1 $2: the same $(wc -l < "$D/ours-$1-$2.txt") lines in QEMU and here"; else echo "$1 $2: DIFFERENT"; diff "$D/qemu-$1-$2.txt" "$D/ours-$1-$2.txt"; exit 1; fi

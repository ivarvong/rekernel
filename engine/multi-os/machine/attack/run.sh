#!/bin/sh
# SPDX-License-Identifier: MIT
# run.sh [NATIVE]: what a kernel and its programs see of the processor and the disk, against what the Arm architecture and Virtio say.
# kernel/ is a bare-metal kernel written for this: page tables of every size, EL0, two address spaces, tagged pointers, faults in the middle
# of an access, traps, single step, breakpoints, interrupts, a broken disk driver. It prints WRONG for what differs.
# With ALPINE=vmlinuz-virt also Alpine's stock Linux with linux/init.c as its first program. QEMU=1 runs the kernel on QEMU instead.
# Needs gcc-aarch64-linux-gnu, and Rust if NATIVE isn't built yet. A part that takes over T seconds (600) counts as stopped. attack/freebsd/run.sh is the same for FreeBSD.
case "$ALPINE" in ""|/*) ;; *) ALPINE=$PWD/$ALPINE;; esac; cd "$(dirname "$0")"; N=${1:-${CARGO_TARGET_DIR:-../target}/release/native}; bad=0
[ -x "$N" ] || [ -n "$QEMU" ] || (cd .. && cargo build -q --release) || exit 2 # NATIVE is the machine as a native program
W=$(mktemp -d)
CC="aarch64-linux-gnu-gcc -O1 -w -ffreestanding -fno-builtin -mgeneral-regs-only -mstrict-align -fno-pic -no-pie -mcmodel=small -nostdlib -fno-stack-protector -mno-outline-atomics -DDISK"
$CC -T kernel/link.ld -Wl,--build-id=none,--no-warn-rwx-segments -o "$W/k.elf" kernel/start.S kernel/main.c && aarch64-linux-gnu-objcopy -O binary "$W/k.elf" "$W/k.bin" || exit 2
part() { # which part to run stands in the program's bytes 8 and 9
	cp "$W/k.bin" "$W/k$1.bin"; printf "$(printf '\\%03o\\%03o' $(($1 & 255)) $(($1 >> 8)))" | dd of="$W/k$1.bin" bs=1 seek=8 conv=notrunc 2>/dev/null; head -c 1048576 /dev/zero > "$W/d$1"
	if [ -n "$QEMU" ]; then timeout ${T:-600} qemu-system-aarch64 -M virt,gic-version=2 -cpu cortex-a57 -m 512M -display none -serial stdio -monitor none -global virtio-mmio.force-legacy=false -drive "if=none,id=d,file=$W/d$1,format=raw,cache=unsafe" -device virtio-blk-device,drive=d -device "loader,file=$W/k$1.bin,addr=0x40200000,cpu-num=0"
	else RAM=512 timeout ${T:-600} "$N" "$W/k$1.bin" /dev/null "$W/d$1" 1 60; fi > "$W/o$1" 2>&1; }
# 0: all that comes back. 1 to 12: parts that could stop a machine. 50, 51: random maps. 60: random NaNs. 100 to 123: the disk.
for k in 0 1 2 3 4 5 6 7 8 9 10 11 12 50 51 60 100 101 110 111 112 113 114 115 116 117 118 119 120 121 122; do part $k & [ $((k % 4)) = 3 ] && wait; done; wait
for k in 0 1 2 3 4 5 6 7 8 9 10 11 12 50 51 60 100 101 110 111 112 113 114 115 116 117 118 119 120 121 122; do
	echo "part $k: $(grep -a '^total' "$W/o$k" || echo 'STOPPED BEFORE ITS END')"; grep -a '^WRONG' "$W/o$k"; grep -aq '^total: .* 0 wrong' "$W/o$k" || bad=1; done
if [ -n "$ALPINE" ]; then aarch64-linux-gnu-gcc -O1 -static -no-pie -w -o "$W/init" linux/init.c && python3 -I linux/pack.py "$ALPINE" "$W/init" "$W" >/dev/null || exit 2
	RAM=512 INITRD=$W/initrd timeout ${T:-600} "$N" "$W/Image" "$W/dtb" /dev/null 1 60 2>&1 | tr -d '\r' | sed -n '/^[1-6]\. /p' | tee "$W/linux"
	[ "$(grep -c 'works$\|: Bus error\|(hardware: 0, 0, 0)$\|: 0 of 200 reads in the parent and 0 of 200\|10 hits, the program ended well' "$W/linux")" = 10 ] || bad=1; fi
rm -r "$W"; [ $bad = 0 ] && echo "nothing wrong" || { echo "SOMETHING IS WRONG"; exit 1; }

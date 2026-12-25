#!/bin/sh
# SPDX-License-Identifier: MIT
# attack.sh KERNEL-FOLDER [WORK]: the checks of engine/multi-os/machine on the machine with machine.patch, and the same for the devices that the patch adds.
#   1. attack/run.sh: a bare kernel that tries what the Arm architecture says about memory, faults, traps and debugging, and 13 broken drivers for the machine's own disk.
#      With ALPINE=vmlinuz-virt also its 6 checks inside Alpine's Linux.
#   2. The same disk drivers, right and broken, against the disk that the library serves (attack.ts, on the module in KERNEL-FOLDER),
#      and drivers that ask the host for more than it has (hostile.c).
#   3. 400,000 random drivers for that disk and for the network card (a test in virtio.rs).
#   4. fuzz.py: random instructions against QEMU. COUNT=0 leaves that out.
# Needs rustup, gcc-aarch64-linux-gnu, Node 24, and for 4 clang-18, lld, llvm-18 and qemu-system-arm. About 5 minutes on 4 cores.
set -eu; [ "$1" = bare ] || folder=$(cd "$1" && pwd); here=$(cd "$(dirname "$0")" && pwd); W=${2:-$(mktemp -d)}; mkdir -p "$W"; W=$(cd "$W" && pwd); m=$here/../../multi-os/machine; bad=0
[ -d "$W/machine" ] || { cp -R "$m" "$here/../../multi-os/rust-toolchain.toml" "$W/"; patch -s -p1 -d "$W/machine" < "$here/machine.patch"; }
cd "$W/machine"
bare() { aarch64-linux-gnu-gcc -O1 -w -ffreestanding -fno-builtin -mgeneral-regs-only -mstrict-align -fno-pic -no-pie -mcmodel=small -nostdlib -fno-stack-protector -mno-outline-atomics -T attack/kernel/link.ld -Wl,--build-id=none,--no-warn-rwx-segments -o "$W/$1.elf" attack/kernel/start.S "$2" $3; aarch64-linux-gnu-objcopy -O binary "$W/$1.elf" "$W/$1.bin"; }
[ "$1" != bare ] || { bare h "$here/hostile.c" ""; exit; } # for tools/plants-kernels.ts
export CARGO_TARGET_DIR="$W/target" RUSTFLAGS=-Awarnings; cargo build -q --release
echo "== 1. the processor and its own disk"; sh attack/run.sh "$W/target/release/native" || bad=1
echo "== 2. the library's disk"
bare k attack/kernel/main.c -DDISK; bare h "$here/hostile.c" ""; node "$here/attack.ts" "$folder" "$W/k.bin" "$W/h.bin" || bad=1
echo "== 3. random drivers"; cargo test -q --release --lib -- --nocapture 2>&1 | grep -E 'requests|test result' || bad=1
[ "${COUNT:=20000}" = 0 ] || { echo "== 4. random instructions, against QEMU"; for k in simd int mem simdmem; do mkdir -p "$W/fuzz-$k"; FUZZ_DIR="$W/fuzz-$k" python3 fuzz/fuzz.py $k "$COUNT" "${SEED:-71}" || bad=1; done; }
[ $bad = 0 ] && echo "all of it is right" || { echo "SOMETHING IS WRONG"; exit 1; }

#!/bin/sh
# SPDX-License-Identifier: MIT
# trace.sh image MiB dir GATE/usr/src: boot the image twice in QEMU and list in dir/uses.txt what it used: instructions, system registers, exceptions, device registers
i=$1; m=$2; d=$3; mkdir -p "$d"
"$(dirname "$0")"/run.sh "$i" "$m" 120 -d in_asm,int,unimp,guest_errors -D "$d/asm.log" </dev/null > "$d/con1" 2>&1 &
"$(dirname "$0")"/run.sh "$i" "$m" 120 -trace 'memory_region_ops_*' -D "$d/mmio.log" </dev/null > "$d/con2" 2>&1 & wait
python3 "$(dirname "$0")/trace.py" "$d" "$4" > "$d/uses.txt"

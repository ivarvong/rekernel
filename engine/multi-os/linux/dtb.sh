#!/bin/sh
# SPDX-License-Identifier: MIT
# dtb.sh out.dtb "kernel arguments" RAM_MB [initramfs]: the machine's device tree
D=$(dirname "$0"); [ -n "$4" ] && { N=$(stat -c %s "$4"); S=$(((0x40000000 + ($3 << 20) - 0x200000 - N) & ~4095)); I="linux,initrd-start = <0 $(printf %#x $S)>; linux,initrd-end = <0 $(printf %#x $((S + N)))>;"; }
sed -e "s|bootargs = \"[^\"]*\";|bootargs = \"$2\"; $I|" -e "s|0x10000000>|$(printf %#x $(($3 << 20)))>|" "$D/machine.dts" | dtc -q -I dts -O dtb -o "$1" -

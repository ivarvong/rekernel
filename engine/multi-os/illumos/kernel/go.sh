#!/bin/sh
# SPDX-License-Identifier: MIT
# go.sh OUT MiB seconds "boot flags" [mkboot options] -- [qemu options]: make OUT/boot.img and boot it in QEMU, console on stdout
O=$1; m=$2; t=$3; a=$4; shift 4; H=$(dirname "$0"); mk=""; while [ $# -gt 0 ] && [ "$1" != -- ]; do mk="$mk $1"; shift; done; [ "$1" = -- ] && shift
python3 -B "$H/mkboot.py" -k "$O/root/platform/armv8/kernel/aarch64/unix" -r "$O/root.iso" -d "$O/machine.dtb" -m "$m" "-a=$a" -o "$O/boot.img" $mk && "$H/run.sh" "$O/boot.img" "$m" "$t" "$@" </dev/null

#!/bin/sh
# SPDX-License-Identifier: MIT
# run.sh image MiB seconds [qemu options]
i=$1; m=$2; t=$3; shift 3
exec timeout -k 2 "$t" qemu-system-aarch64 -machine virt,gic-version=2 -cpu cortex-a53 -smp 1 -m "$m" -nographic -no-reboot -net none -device loader,file="$i",addr=0x40200000,force-raw=on -device loader,addr=0x40200000,cpu-num=0 "$@"

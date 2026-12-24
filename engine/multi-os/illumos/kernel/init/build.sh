#!/bin/sh
# SPDX-License-Identifier: MIT
# init/build.sh DIR: the test program, as DIR/sbin/init
mkdir -p "$1/sbin" && aarch64-linux-gnu-gcc-14 -O1 -ffreestanding -nostdlib -static -fno-pie -no-pie -fno-stack-protector -Wall -Wl,--build-id=none -Wl,-z,max-page-size=4096 -o "$1/sbin/init" "$(dirname "$0")/init.c"

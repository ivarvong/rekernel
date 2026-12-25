#!/bin/bash
# SPDX-License-Identifier: MIT
# Builds the two small programs of our own that the page puts into the machine, for arm64 Linux. Needs clang and lld.
#   guest/build.sh FOLDER
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); out=${1:?which folder}; mkdir -p "$out"
flags=(--target=aarch64-linux-none -Os -ffreestanding -fno-stack-protector -fno-asynchronous-unwind-tables -mno-outline-atomics -nostdlib -fuse-ld=lld -Wl,--build-id=none -s -Wall -Wextra)
clang "${flags[@]}" -static -Wl,-z,norelro -o "$out/pty" "$here/pty.c"
clang "${flags[@]}" -shared -fPIC -Wl,-soname,libreadline.so.8 -o "$out/libreadline.so.8" "$here/readline.c"

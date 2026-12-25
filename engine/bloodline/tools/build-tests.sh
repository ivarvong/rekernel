#!/bin/bash
# SPDX-License-Identifier: MIT
# The programs of the tests: known (test/known), and of Blood's own bjq (its jq) and the to-do server.   . env.sh, then: build-tests.sh <where to>     About 5 minutes on 4 cores the first time.
set -euo pipefail
out=$(realpath -m "${1:?where to}"); here=$(cd "$(dirname "$0")" && pwd); mkdir -p "$out"; export PROFILED=1
(cd "$here/../test/known" && "$here/build-blood.sh" known.main "$out/known")
clang=$(command -v clang-18 || command -v clang); lib=$BLOOD_MUSL_SYSROOT/usr/lib/aarch64-linux-musl
$clang --target=aarch64-linux-musl -O1 -fno-stack-protector -isystem "$BLOOD_MUSL_SYSROOT/usr/include/aarch64-linux-musl" -static -nostdlib -fuse-ld=lld -o "$out/self" "$lib/crt1.o" "$here/../test/known/self.c" "$lib/libc.a" /usr/lib/gcc-cross/aarch64-linux-gnu/*/libgcc.a
cd "${BLOOD_SOURCE:?the source of Blood, see setup.sh}"
"$here/build-blood.sh" bjq.main "$out/bjq"
"$here/build-blood.sh" bench.everyday.todobackend.main "$out/todo"

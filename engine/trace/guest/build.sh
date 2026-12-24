#!/bin/bash
# SPDX-License-Identifier: MIT
# guest/build/ (CLAIMS.md: Zig 0.16.0, gcc 13.3; others make other code, so other counts): the test programs, static, branches and calls with musl (Zig) and glibc (aarch64-linux-gnu-gcc), stripped, and with symbols as *.full
set -euo pipefail
cd "$(dirname "$0")"; mkdir -p build; ZIG=${ZIG:-python3 -m ziglang}
$ZIG cc -target aarch64-linux-musl -mcpu=generic -static -O2 -g -o build/branches.full branches.c
aarch64-linux-gnu-gcc -static -O2 -g -o build/branches-glibc.full branches.c
$ZIG cc -target aarch64-linux-musl -mcpu=generic -static -O2 -g -o build/calls.full calls.c 2>/dev/null
aarch64-linux-gnu-gcc -static -O2 -g -w -o build/calls-glibc.full calls.c
$ZIG cc -target aarch64-linux-musl -mcpu=generic -static -O2 -g -o build/atoms.full atoms.c
aarch64-linux-gnu-gcc -static -O2 -g -w -o build/faults.full faults.c
aarch64-linux-gnu-gcc -static -O2 -g -w -o build/kinds.full kinds.c
for f in atoms faults kinds branches branches-glibc calls calls-glibc; do aarch64-linux-gnu-strip -o build/$f build/$f.full; done
sha256sum build/*

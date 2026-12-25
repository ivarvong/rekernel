#!/bin/bash
# SPDX-License-Identifier: MIT
# A Blood program for rekernel, and what says its functions and lines.   . env.sh (of setup.sh), then in the program's package:
#   build-blood.sh <entry, such as todo.main> <where to>
# makes  <where to>         the program, as `blood build` makes it: a release build, stripped
#        <where to>.names   the same, but the linker leaves the symbol table in. Its code must be the same byte for byte, and Bloodline refuses it if it isn't
#        <where to>.lines   the same source with --symbols: its code is nearly the same, and the debug data says which line an instruction is of
# With PROFILED=1 also  <where to>.own, where Blood's own profiler works too: with musl it doesn't otherwise (one-thread.c says why).
# BLOOD_CPU=generic, because the emulator's processor has no dot product (UDOT), which Blood uses in its thread pool otherwise.
set -euo pipefail
entry=${1:?the entry}; out=$(realpath -m "${2:?where to}"); here=$(cd "$(dirname "$0")" && pwd); blood=${BLOOD:-blood}
export BLOOD_CPU=${BLOOD_CPU-generic} BLOOD_MUSL_SYSROOT=${BLOOD_MUSL_SYSROOT:?an arm64 musl, see setup.sh}
T=$(mktemp -d); trap 'rm -r "$T"' EXIT
clang=$(command -v clang-18 || command -v clang); mkdir "$T/names" "$T/own"
# Blood calls the linker through the newest clang in the path. These stand before each of them and drop the switch that strips.
wrap() { for n in clang $(compgen -c clang- | grep -xE 'clang-[0-9]+' | sort -u); do c=$(command -v "$n") || continue; { echo '#!/bin/bash'; echo 'a=(); for x in "$@"; do [ "$x" = -Wl,-s ] || a+=("$x"); done'; echo "exec $c \"\${a[@]}\" $2"; } > "$1/$n"; chmod +x "$1/$n"; done; }
wrap "$T/names" ""
b() { "$blood" build "$entry" --target aarch64-unknown-linux-musl "$@" >"$T/$$.$RANDOM" 2>&1 || { cat "$T/$$".*; return 1; }; }
# One after the other: Blood gives up a build when another of the same source begins. The second is linked from the objects that it kept of the first.
b -o "$out"
PATH="$T/names:$PATH" b -o "$out.names"
if [ -n "${PROFILED:-}" ]; then "$clang" --target=aarch64-linux-musl -O1 -fno-builtin -c -o "$T/one.o" "$here/one-thread.c"; wrap "$T/own" "$T/one.o"; PATH="$T/own:$PATH" b -o "$out.own"; fi
b --symbols -o "$out.lines"
ls -l "$out" "$out.names" "$out.lines"

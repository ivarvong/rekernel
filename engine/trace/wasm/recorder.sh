#!/bin/bash
# SPDX-License-Identifier: MIT
# recorder.sh [out [source]]: recorder.c + peek.wat -> recorder.wasm. Needs clang and wasm-ld 18 or later, and Binaryen (BINARYEN=<its bin folder>).
set -euo pipefail
OUT=$(realpath -m "${1:-$(dirname "$0")/recorder.wasm}"); SRC=$(realpath "${2:-$(dirname "$0")/recorder.c}"); cd "$(dirname "$0")"; T=$(mktemp -d); trap 'rm -r "$T"' EXIT
B=${BINARYEN:+$BINARYEN/}
F="--enable-multimemory --enable-bulk-memory --enable-sign-ext --enable-mutable-globals --enable-nontrapping-float-to-int"
${CC:-clang} --target=wasm32 -O3 -Wall -Wextra -Wno-unused-parameter -ffreestanding -fno-builtin -nostdlib -mbulk-memory -msign-ext -mno-reference-types -mno-multivalue \
	-Wl,--no-entry,--export-memory,--strip-all,-z,stack-size=4096 -o "$T/r.wasm" "$SRC"
${B}wasm-as $F "${PEEK:-peek.wat}" -o "$T/p.wasm"
${B}wasm-merge $F "$T/r.wasm" recorder "$T/p.wasm" peek -o "$T/m.wasm"
${B}wasm-opt $F -O3 --inlining-optimizing --remove-unused-module-elements "$T/m.wasm" -o "$OUT"
# The guest's memory is the imported one. Only loads may name it.
${B}wasm-dis $F "$OUT" -o "$T/r.wat"
guest=$(sed -n 's/.*(import "env" "memory" (memory \(\$[^ ]*\).*/\1/p' "$T/r.wat")
[ -n "$guest" ] || { echo "no imported memory"; exit 1; }
bad=$(grep -F "$guest" "$T/r.wat" | grep -vE '^\s*\(import|^\s*\(?i(32|64)\.load(8_u|16_u|32_u)? ' || true)
[ -z "$bad" ] || { echo "something other than a load touches the guest's memory:"; echo "$bad"; exit 1; }
echo "recorder.wasm: $(stat -c %s "$OUT") bytes, $(grep -cF "$guest" "$T/r.wat") uses of guest memory, all loads"

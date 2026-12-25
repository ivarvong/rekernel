#!/bin/bash
# SPDX-License-Identifier: MIT
# lens.wat -> lens.wasm. Needs wat2wasm (WABT 1.0.34). Refuses a module that could write to any memory.
set -euo pipefail
cd "$(dirname "$0")"
T=$(mktemp -d); trap 'rm -r "$T"' EXIT
wat2wasm --enable-multi-memory "${1:-lens.wat}" -o "$T/lens.wasm"
wasm2wat --enable-multi-memory "$T/lens.wasm" > "$T/lens.txt"
if grep -nE 'store|memory\.(fill|copy|init|grow)|atomic|v128' "$T/lens.txt"; then echo "this module could change memory"; exit 1; fi
mv "$T/lens.wasm" "${2:-lens.wasm}"
echo "lens.wasm: $(stat -c %s "${2:-lens.wasm}") bytes, $(grep -cE '\.load' "$T/lens.txt") loads, no store"

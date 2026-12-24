#!/bin/sh
# SPDX-License-Identifier: MIT
# all.sh COUNT SEED: four kinds of instructions side by side, COUNT of each.
cd "$(dirname "$0")"; W=${FUZZ_DIR:-/tmp/w/fuzz}; mkdir -p "$W"; for k in simd int mem simdmem; do python3 fuzz.py $k "$1" "$2" > "$W/$k.txt" 2>&1 & done; wait; cat "$W/simd.txt" "$W/int.txt" "$W/mem.txt" "$W/simdmem.txt"

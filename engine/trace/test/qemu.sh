#!/bin/bash
# SPDX-License-Identifier: MIT
# qemu.sh PROGRAM ARGS...: every record of a static program, against QEMU's register dump. PROGRAM.full is the same with symbols.
cd "$(dirname "$0")/.."; P=$1; shift; T=$(mktemp -d); trap 'rm -r "$T"' EXIT
. test/needs.sh; needs "$P" "$P.full"
python3 test/oracle.py "$P" "$@" > "$T/q" 2> "$T/qe" & 
node bin/trace.ts prog="$P" args="$*" classes=branch,select,chain,vector,cas,diff,load,jump,arith code=all every raw pipe ${JIT:+jit} > "$T/u" 2> "$T/ue"; wait
grep -E '"(observed|wrongWay)' "$T/ue" | grep -q '"unknownFlags":0,"wrongWay":0,"gaps":0' || { echo "recorder's own checks failed"; cat "$T/ue"; exit 1; }
cmp <(grep branches: "$T/qe") <(grep branches: "$T/ue") || exit 1
R=$(python3 test/compare.py "$T/q" "$T/u" "$P.full"); S=$?
echo "$(basename "$P") $*: $R"; exit $S

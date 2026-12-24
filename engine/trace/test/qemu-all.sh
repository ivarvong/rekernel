#!/bin/bash
# SPDX-License-Identifier: MIT
# qemu-all.sh [first] [last] [n]: the three test programs, several seeds, against QEMU. Adds up. Ends with 0 if every run is the same, 1 if not, 2 if nothing could be compared.
cd "$(dirname "$0")/.."; . test/needs.sh; needs guest/build/branches{,.full} guest/build/branches-glibc{,.full} guest/build/atoms{,.full}
A=${1:-1}; B=${2:-8}; [ "$A" -le "$B" ] || { echo "NOT CHECKED: no seed from $A to $B" >&2; exit 2; }
T=$(mktemp -d); trap 'rm -r "$T"' EXIT; want=$((3 * (B - A + 1)))
seq "$A" "$B" | xargs -P 4 -I{} sh -c 'for p in branches branches-glibc atoms; do test/qemu.sh guest/build/$p {} '"${3:-200}"' > '"$T"'/$p.{} 2>&1 || { echo "FAIL $p {}"; cat '"$T"'/$p.{}; } >> '"$T"'/bad; done'
[ -s "$T/bad" ] && cat "$T/bad"
same=$(cat "$T"/{branches,atoms}* | grep -c ': same: [1-9][0-9]* from QEMU')
cat "$T"/{branches,atoms}* | grep -o ': same: [0-9]* from QEMU' | awk -v n="$same" -v w="$want" '{ s += $3 } END { print n " of " w " runs the same, " s + 0 " records" }'
grep -hv 'from QEMU' "$T"/{branches,atoms}* | tr ',' '\n' | awk 'NF == 2 { c[$1] += $2 } END { for (k in c) printf "%s %d, ", k, c[k]; print "" }'
[ ! -s "$T/bad" ] && [ "$same" = "$want" ]

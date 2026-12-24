#!/bin/sh
# SPDX-License-Identifier: MIT
# speed.sh RUNS: the same programs on this Linux and on the one that rekernel ships, in turn. Seconds of the host's clock,
# then millions of guest instructions: here the kernel's are among them, there only the programs' are.
# Needs REKERNEL_KERNEL as today/today.mjs says. Run nothing else meanwhile.
cd "$(dirname "$0")"; for i in $(seq "${1:-3}"); do
node one.mjs virt work 1 | sed -n 's/^  \(.*\): \(.*\) s, \(.*\) M inst.*/\1 here \2 \3/p'
node today/today.mjs | sed -n 's/^{"name":"\([^"]*\)","seconds":\([0-9.]*\),"instructions":\([0-9]*\)[0-9]\{6\},.*/\1 shipped \2 \3/p'; done |
awk '{ k = $1 " " $2; v[k] = v[k] " " $3; m[k] = $4 } END { for (k in v) print k ":" v[k] " s, " m[k] " M" }' | sort

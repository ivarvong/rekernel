#!/bin/bash
# SPDX-License-Identifier: MIT
# A copy of ../machine in .machine/, for the tests and for bin/run.ts.
set -euo pipefail
cd "$(dirname "$0")"; rm -rf .machine; mkdir .machine
M=${MACHINE:-../machine}
(cd "$M" && tar cf - --exclude=.cache --exclude=guest/build --exclude=node_modules .) | tar xf - -C .machine
# One folder deeper than ../machine, so what it imports from ../aot is one step further away.
sed "s|\"../../aot/|\"../../../aot/|" "$M/src/machine.ts" > .machine/src/machine.ts
mkdir -p .cache .machine/guest
# Only the tests need these.
for d in .cache guest/build; do ln -sfn "$(cd "$M" && pwd)/$d" .machine/$d 2> /dev/null || echo "no link to $d: copy the folder to a disk with symbolic links to run the tests" >&2; done

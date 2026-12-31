#!/bin/sh
# SPDX-License-Identifier: MIT
# x87.sh COUNT SEED: random floating point instructions on this computer's own processor and on the machine's, results compared. Encodings that are left out become FNOP and are not counted.
set -eu; cd "$(dirname "$0")"; W=${WORK:-/tmp/pc}; mkdir -p "$W"; gcc -O1 -o "$W/x87-real" x87.c; B=../machine/target/release/x87
$B make "$1" "$2" > "$W/x87.in.$2"; "$W/x87-real" < "$W/x87.in.$2" > "$W/x87.out.$2"; $B compare "$W/x87.in.$2" "$W/x87.out.$2"; rm "$W/x87.in.$2" "$W/x87.out.$2"

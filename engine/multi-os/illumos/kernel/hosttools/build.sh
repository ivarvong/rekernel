#!/bin/sh
# SPDX-License-Identifier: MIT
# hosttools/build.sh GATE/usr/src OUT: illumos's vtfontcvt for this machine, as OUT/vtfontcvt; build.py needs it for the console fonts
set -e; H=$(cd "$(dirname "$0")" && pwd); mkdir -p "$2"
gcc -w -std=gnu99 -D_GNU_SOURCE -include "$H/shim.h" -o "$2/vtfontcvt" "$1/cmd/vtfontcvt/vtfontcvt.c" "$1/common/lz4/lz4.c" -I"$1/common/lz4" -I"$1/cmd/vtfontcvt"

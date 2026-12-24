#!/bin/sh
# SPDX-License-Identifier: MIT
# sym.sh addr ...: where in unix
exec aarch64-linux-gnu-addr2line -fpie "${OUT:-out}/obj/armv8/unix/unix.debug" "$@"

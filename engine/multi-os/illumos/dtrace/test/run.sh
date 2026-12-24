#!/bin/sh
# SPDX-License-Identifier: CDDL-1.0
# test/run.sh WORK [seconds] [qemu options]: tests of the providers in QEMU, without illumos's own dtrace command. WORK is what ../../build.sh made.
# dofgen.py compiles the small D programs of $TESTS (all.txt) to DOF, and dtmini.c, a program without libraries, enables them as /sbin/init.
set -e; T=$(cd "$(dirname "$0")" && pwd); W=$(cd "$1" && pwd); t=${2:-240}; [ $# -ge 2 ] && shift 2 || shift; K=$T/../../kernel; O=$W/dtmini; mkdir -p "$O/sbin"
(cd "$T" && python3 -B dofgen.py "${TESTS:-all.txt}" "$O/tests.h" $ONLY)
aarch64-linux-gnu-gcc-14 -O1 -Wall -Wno-unused-function -I"$O" -I"$T" -ffreestanding -fno-omit-frame-pointer -fno-stack-protector -fno-pie -mno-outline-atomics -nostdlib -static -no-pie -Wl,-z,max-page-size=65536,--build-id=none $CF -o "$O/sbin/init" "$T/dtmini.c"
rm -f "$O/tests.h"; cp "$W/machine.dtb" "$W/dtrace/"
GATE=$W/gate-dtrace/usr/src "$K/mkroot.sh" "$W/dtrace" "$O" >/dev/null; "$K/go.sh" "$W/dtrace" "${MEM:-512}" "$t" "${ARGS:--v}" -- "$@" | tr -d '\r'

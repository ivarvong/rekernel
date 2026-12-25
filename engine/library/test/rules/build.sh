#!/bin/bash
# SPDX-License-Identifier: MIT
# test/rules/rules, for arm64 Linux, with Zig 0.16.0 (`python3 -m pip install ziglang==0.16.0`, or ZIG=...).
set -euo pipefail
cd "$(dirname "$0")"; ZIG=${ZIG:-python3 -m ziglang}
$ZIG cc -target aarch64-linux-musl -mcpu=generic -static -O2 -s -w -o rules rules.c

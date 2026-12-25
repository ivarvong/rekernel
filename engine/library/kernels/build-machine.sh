#!/bin/sh
# SPDX-License-Identifier: MIT
# build-machine.sh FOLDER: compiles the machine that the kernels here run in, into FOLDER/machine.wasm. It is engine/multi-os/machine with machine.patch: a network
# card, disks that the host serves (so that they can fail, be slow and lose power), a clock chip, stops at a time or a function, and a state that can be saved.
# The source there stays as it is. The compiler and the call are those of engine/multi-os/build-machine.sh.
set -eu; mkdir -p "$1"; out=$(cd "$1" && pwd); here=$(cd "$(dirname "$0")" && pwd); src=$here/../../multi-os
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
cp -R "$src/machine" "$src/build-machine.sh" "$src/rust-toolchain.toml" "$tmp/"
patch -s -p1 -d "$tmp/machine" < "$here/machine.patch"
sh "$tmp/build-machine.sh" "$out"

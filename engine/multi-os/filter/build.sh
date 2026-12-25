#!/bin/sh
# SPDX-License-Identifier: MIT
# build.sh FOLDER: the machine with filter.patch in FOLDER/filter.wasm. ../machine stays as it is: the patch goes into a copy.
# PLANT: a sed command for the patched filter.rs, to see whether the tests notice a mistake.
set -eu; H=$(cd "$(dirname "$0")" && pwd); mkdir -p "$1"; out=$(cd "$1" && pwd); T=$(mktemp -d)
mkdir "$T/machine"; cp -r "$H/../machine/src" "$T/machine/"; cp "$H/../build-machine.sh" "$H/../rust-toolchain.toml" "$T/"
patch -s -d "$T/machine" -p1 < "$H/filter.patch"; [ -z "${PLANT:-}" ] || sed -i "$PLANT" "$T/machine/src/filter.rs"
sh "$T/build-machine.sh" "$T"; cp "$T/machine.wasm" "$out/${NAME:-filter}.wasm"; sha256sum "$out/${NAME:-filter}.wasm"

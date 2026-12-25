#!/bin/bash
# SPDX-License-Identifier: MIT
# What Bloodline is tested with, fetched and checked: Blood 0.0.22 and its source, and a C library for arm64. Into the folder that you name (about 900 MB).
#   ./setup.sh ~/bloodline-inputs
# Before that, on Ubuntu 24.04:  apt install clang lld wabt git curl libgcc-13-dev-arm64-cross      (WABT only to build lens.wasm anew)
set -euo pipefail
D=$(realpath -m "${1:?the folder to put it in}"); mkdir -p "$D"; cd "$D"
get() { [ -f "$2" ] || { curl -fL --retry 3 -o "$2.part" "$1" && mv "$2.part" "$2"; }; echo "$3  $2" | sha256sum -c -; }
get https://github.com/anomalyco/blood/releases/download/v0.0.22/blood-0.0.22-linux-x86_64.tar.gz blood.tar.gz f2189452575967f00d754e8a9c67dc6a915f9d8e8110b65514dcf52547e20b7b
get http://ports.ubuntu.com/ubuntu-ports/pool/universe/m/musl/musl-dev_1.2.4-2_arm64.deb musl-dev.deb 56e4fa8e6fcd2825ca9e262e8807d2038d4a0e91274bd51fce1653b219f5ae92
[ -d compiler ] || { mkdir compiler.part && tar -xzf blood.tar.gz -C compiler.part && mv compiler.part compiler; }
[ -d musl ] || { mkdir musl.part && dpkg-deb -x musl-dev.deb musl.part && mv musl.part musl; }
[ -d source ] || { git clone -q --depth 1 --branch v0.0.22 https://github.com/anomalyco/blood source.part && mv source.part source; }
[ "$(git -C source rev-parse HEAD)" = 0d07ddcf89721ce27cff19f8a346029fc0f28937 ] || { echo "the source isn't the one that the release was made of"; exit 1; }
blood=$(find "$D/compiler" -maxdepth 3 -type f -name blood -perm -u+x | head -1); [ -n "$blood" ] || { echo "no compiler in the archive"; exit 1; }
printf 'export BLOOD=%q\nexport BLOOD_MUSL_SYSROOT=%q\nexport BLOOD_SOURCE=%q\n' "$blood" "$D/musl" "$D/source" > env.sh
echo "ready:  . $D/env.sh"

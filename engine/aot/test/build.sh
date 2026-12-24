#!/bin/bash
# SPDX-License-Identifier: MIT
# The programs that the tests run: guest/t.c, guest/args.c, example/count.c and jq 1.8.1, all compiled by the toolchain: build.sh TOOLCHAIN [JQ_TARBALL]
# TOOLCHAIN is the folder that toolchain/build.sh made.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); sdk=$(cd "$1" && pwd); tar=${2:-}; jobs=${JOBS:-$(nproc)}
sum=2be64e7129cecb11d5906290eba10af694fb9e3e7f9fc208a311dc33ca837eb0
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
"$sdk/bin/rk-cc" -O2 -s "$here/guest/t.c" -lm -o "$here/guest/t.wasm"
"$sdk/bin/rk-cc" -O2 -s "$here/guest/args.c" -o "$here/guest/args.wasm"
"$sdk/bin/rk-cc" -O2 -o "$here/../example/count.wasm" "$here/../example/count.c"
[ -n "$tar" ] || { tar=$work/jq.tar.gz; curl -fsSL -o "$tar" https://github.com/jqlang/jq/releases/download/jq-1.8.1/jq-1.8.1.tar.gz; }
echo "$sum  $tar" | sha256sum -c --quiet
tar -xzf "$tar" -C "$work"; cd "$work/jq-1.8.1"
export PATH=$sdk/bin:$PATH # by name: jq keeps how it was configured
{ CC=rk-cc AR=rk-ar RANLIB=rk-ranlib CFLAGS=-O2 LDFLAGS=-s ./configure --host=aarch64-linux-musl --with-oniguruma=builtin --disable-shared --enable-static --disable-docs --disable-maintainer-mode && make -j"$jobs"; } > "$here/guest/jq.log" 2>&1 || { tail -n 20 "$here/guest/jq.log"; exit 1; }
cp jq "$here/guest/jq.wasm"; rm "$here/guest/jq.log"
cd "$here/guest" && sha256sum t.wasm jq.wasm

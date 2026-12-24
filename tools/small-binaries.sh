#!/bin/bash
# SPDX-License-Identifier: MIT
# Makes the four small binaries of this repository again, and compares:   tools/small-binaries.sh [folder of kernel/build.sh]
# From that folder it takes clang, Binaryen and mke2fs. It also needs curl, and for SQLite what demo/control/build.sh names.
set -euo pipefail
cd "$(dirname "$0")/.."; W="$(cd "${1:-kernel/out}" && pwd)" T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
bad=0; same() { if cmp -s "$1" "$2"; then echo "same   $2"; else echo "OTHER  $2"; bad=1; fi; }

# The recorder of the trace: C and a little WebAssembly text.
CC="$W/llvm/bin/clang" PATH="$W/llvm/bin:$PATH" BINARYEN="$W/unkernel/vendor/toolchain/binaryen/bin" engine/trace/wasm/recorder.sh "$T/recorder.wasm" > /dev/null
same "$T/recorder.wasm" engine/trace/wasm/recorder.wasm

# The machine's hash function: WebAssembly text, assembled by wabt 1.0.39.
(cd "$T" && curl -fsSLO https://github.com/WebAssembly/wabt/releases/download/1.0.39/wabt-1.0.39-linux-x64.tar.gz && echo "1df1254b6639f5f1f89665907ee8cd0cd30114f40483515e583cccb86240840f  wabt-1.0.39-linux-x64.tar.gz" | sha256sum -c --quiet && tar -xzf wabt-1.0.39-linux-x64.tar.gz)
"$T/wabt-1.0.39/bin/wat2wasm" engine/machine/wasm/hash.wat -o "$T/hash.wasm"; same "$T/hash.wasm" engine/machine/wasm/hash.wasm

# The empty ext4 disk of the demos, as engine/machine/guest/build.sh makes it, with mke2fs 1.47.0.
truncate -s 256M "$T/disk"
E2FSPROGS_FAKE_TIME=1800000000 "$W/e2fsprogs-build/misc/mke2fs" -t ext4 -q -b 4096 -U 00000000-0000-4000-8000-000000000001 -E hash_seed=00000000-0000-4000-8000-000000000002,lazy_itable_init=0,lazy_journal_init=0,packed_meta_blocks=1,num_backup_sb=0 -O sparse_super2,^resize_inode "$T/disk"
node -e 'const fs = require("fs"), z = require("zlib"), [made, br, out] = process.argv.slice(1), want = z.brotliDecompressSync(fs.readFileSync(br)), b = fs.readFileSync(made); fs.writeFileSync(out, want.equals(b.subarray(0, want.length)) && b.subarray(want.length).every((x) => !x) ? fs.readFileSync(br) : "other");' "$T/disk" demo/empty-ext4.img.br "$T/disk.br"
same "$T/disk.br" demo/empty-ext4.img.br

# SQLite with the switch at the race. Its script compares by itself.
cp -r demo/control "$T/control"; (cd "$T" && sh control/build.sh > sqlite.log 2>&1) || true
if grep -q "the same as in the repository" "$T/sqlite.log"; then echo "same   demo/control/libsqlite3.so.br"; else echo "OTHER  demo/control/libsqlite3.so.br"; tail -3 "$T/sqlite.log"; bad=1; fi
exit $bad

#!/bin/bash
# SPDX-License-Identifier: MIT
# guest/build/: test.cpio (our test programs as static aarch64 binaries, and an init) and data.img (an empty ext4). Byte-reproducible.
# Needs Zig (pip install ziglang, or ZIG=/path/to/zig) and mkfs.ext4.
set -euo pipefail
cd "$(dirname "$0")"; mkdir -p build
ZIG=${ZIG:-python3 -m ziglang}
for f in *.c; do [ build/${f%.c} -nt $f ] || $ZIG cc -target aarch64-linux-musl -mcpu=generic -static -O2 -s -Wno-unused-result -o build/${f%.c} $f; done
node="${NODE:-node}"; "$node" --disable-warning=ExperimentalWarning mkcpio.ts build/test.cpio init=test-init:755 $(for f in *.c; do echo "bin/${f%.c}=build/${f%.c}:755"; done)
if [ ! -f build/data.img ]; then
	truncate -s 256M build/data.img
	E2FSPROGS_FAKE_TIME=1800000000 mkfs.ext4 -q -b 4096 -U 00000000-0000-4000-8000-000000000001 -E hash_seed=00000000-0000-4000-8000-000000000002,lazy_itable_init=0,lazy_journal_init=0,packed_meta_blocks=1,num_backup_sb=0 -O sparse_super2,^resize_inode build/data.img
	# Only up to the last block that isn't zero: a disk is as large as its spec says (size: 256 << 20), and zero past its image.
	"$node" -e 'const fs = require("fs"), b = fs.readFileSync("build/data.img"); let n = b.length; while (n && !b[n - 1]) n--; fs.writeFileSync("build/data.img", b.subarray(0, Math.ceil(n / 4096) * 4096));'
fi
sha256sum build/test.cpio build/data.img

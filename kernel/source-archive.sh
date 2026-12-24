#!/bin/bash
# SPDX-License-Identifier: MIT
# Packs the complete source of kernel.wasm into one archive, to go wherever the kernel goes:   kernel/source-archive.sh [folder of build.sh] [where to]
# Run it after build.sh. kernel/build.sh inside the archive makes the same kernel from it, and only fetches the general tools: LLVM, Binaryen and gcc.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)" W="$(cd "${1:-$(dirname "$0")/out}" && pwd)" to="$(mkdir -p "${2:-$(dirname "$0")/../engine/library/out}" && cd "${2:-$(dirname "$0")/../engine/library/out}" && pwd)"
NAME=rekernel-kernel-7.3.4-1-source WANT=634cd6761a2212fa7b31ec9bf98522481e5b8c8ff62c3042d2295dff6e6a9c51 TOOLS='llvm.tar.xz|llvm-src.tar.xz|binaryen-.*|gcc-.*|binutils-.*'
sha256sum -c --quiet <<< "$WANT  $W/kernel.wasm" # so that it is the source of that file
d="$W/$NAME"; rm -rf "$d"; mkdir -p "$d/kernel/out/downloads"
(cd "$here" && cp -r README.md build.sh parts.ts sources.txt patches busybox "$d/kernel/")
for r in $(sed -n 's/^commit \([^ ]*\) .*/\1/p' "$here/sources.txt"); do cp -r "$W/$r.git" "$d/kernel/out/"; rm -rf "$d/kernel/out/$r.git/"{hooks,FETCH_HEAD}; git -C "$d/kernel/out/$r.git" -c pack.compression=0 -c core.compression=0 repack -q -a -d -F; done # packed loosely, since zstd does it better
for f in $(sed -n 's/^file \([^ ]*\) .*/\1/p' "$here/sources.txt" | grep -vxE "$TOOLS"); do cp "$W/downloads/$f" "$d/kernel/out/downloads/"; done
sed 's/^    SOURCE_SHA256$/    (in the README of the package)/' "$here/../engine/library/kernel-package.md" > "$d/README.md"; cp "$here/../LICENSES/GPL-2.0.txt" "$d/LICENSE"
(cd "$d" && find . -type f ! -name SHA256SUMS | LC_ALL=C sort | xargs -d '\n' sha256sum > SHA256SUMS)
tar -C "$W" --sort=name --owner=0 --group=0 --numeric-owner --mtime=@1767225600 -cf - "$NAME" | zstd -q -T0 -17 --long=27 -f -o "$to/$NAME.tar.zst"; rm -rf "$d"
(cd "$to" && sha256sum "$NAME.tar.zst" | tee "$NAME.tar.zst.sha256"; du -h "$NAME.tar.zst")

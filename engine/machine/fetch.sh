#!/bin/bash
# SPDX-License-Identifier: MIT
# The kernel that this folder and the demos run without a build: a file of rekernel's own release (GPL-2.0, not kept here), checked by its SHA-256.
# Its source and licences are beside it in the release. ../../kernel/build.sh makes the same bytes. REKERNEL_RELEASE: another address for the release's files.
set -euo pipefail
cd "$(dirname "$0")"; mkdir -p .cache
SHA=634cd6761a2212fa7b31ec9bf98522481e5b8c8ff62c3042d2295dff6e6a9c51
[ -f .cache/kernel.wasm ] && echo "$SHA  .cache/kernel.wasm" | sha256sum -c --quiet && exit 0
curl -fsSL -o .cache/kernel.wasm.part "${REKERNEL_RELEASE:-https://github.com/ivarvong/rekernel/releases/download/v0.1.0}/rekernel-kernel-7.3.4-1.wasm"
echo "$SHA  .cache/kernel.wasm.part" | sha256sum -c --quiet && mv .cache/kernel.wasm.part .cache/kernel.wasm

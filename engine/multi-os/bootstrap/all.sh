#!/bin/sh
# SPDX-License-Identifier: MIT
# The machine builds itself:  all.sh EMPTY_FOLDER   (about 20 minutes, 4 GB of memory, 5 GB of disk)
# Needs Rust 1.100.1 with the target wasm32-unknown-unknown, Node 22 or later, Python 3, dtc, mkfs.erofs and zstd.
# On Ubuntu 24.04:  apt install device-tree-compiler erofs-utils zstd;  rustup toolchain install 1.100.1 -t wasm32-unknown-unknown
# RUSTC: another compiler than rustup's 1.100.1. DOWNLOADS: a folder that keeps the five files from the net (190 MB).
# LATER=1, when one of them has gone: see ../pinned.py. It also needs unsquashfs (apt install squashfs-tools).
set -eu
here=$(cd "$(dirname "$0")" && pwd); mkdir -p "$1"; W=$(cd "$1" && pwd); D=${DOWNLOADS:-$W/downloads}; R=${RUSTC:-$(rustup which --toolchain 1.100.1 rustc 2>/dev/null || echo rustc)}
[ -z "$(ls "$W")" ] || { echo "$W isn't empty"; exit 1; }
[ "$("$R" --version)" = "rustc 1.100.1 (20ddd0171 2026-11-25)" ] || { echo "needs rust-lang.org's rustc 1.100.1, and this is $("$R" --version)"; exit 1; }
# With rustup's component rust-src installed, rustc writes the standard library's source files under their path on this computer. This puts the usual names back.
std="$("$R" --print sysroot)/lib/rustlib/src/rust=/rustc/$("$R" -vV | sed -n 's/^commit-hash: //p')"
printf '#!/bin/sh\nexec "%s" --remap-path-prefix "%s" "$@"\n' "$R" "$std" > "$W/rustc"; chmod +x "$W/rustc"; R=$W/rustc
run() { echo; echo "== $1"; shift; node "$here/run.mjs" "$@"; }
same() { cmp "$1" "$2" && echo "the same: $1 $2"; }

echo "== 1. The original, built on this computer"
mkdir "$W/original"; (cd "$here/../machine" && "$here/build.sh" "$R" "$W/original"); sha256sum "$W/original/machine.wasm"
python3 -I "$here/image.py" "$D" "$here/../machine" "$W/image"
python3 -I "$here/image.py" "$D" "$here/../machine" "$W/image-hello" hello
run "2. The original builds the copy" "$W/original/machine.wasm" "$W/image" "$W/copy" 1
same "$W/original/machine.wasm" "$W/copy/machine.wasm"
run "3. The original and the copy boot Linux and compile a line of Rust" "$W/original/machine.wasm" "$W/image-hello" "$W/hello-original" 7 > "$W/hello-original.txt" || { cat "$W/hello-original.txt"; exit 1; }; cat "$W/hello-original.txt"
node "$here/run.mjs" "$W/copy/machine.wasm" "$W/image-hello" "$W/hello-copy" 7 > "$W/hello-copy.txt"
a=$(sed -n 's/; here .*//; /^power off/p' "$W/hello-original.txt"); b=$(sed -n 's/; here .*//; /^power off/p' "$W/hello-copy.txt"); echo "$b"
[ -n "$a" ] && [ "$a" = "$b" ] && echo "the same instructions, path and memory" || { echo "DIFFERENT"; exit 1; }
same "$W/hello-original/machine.wasm" "$W/hello-copy/machine.wasm"
run "4. The copy builds itself, with another seed" "$W/copy/machine.wasm" "$W/image" "$W/copy-of-copy" 2
same "$W/original/machine.wasm" "$W/copy-of-copy/machine.wasm"

echo; echo "== 5. Can this fail? One digit of the source changed, built here and inside"
cp -r "$here/../machine" "$W/changed"; sed -i 's/0xbf58_476d_1ce4_e5b9/0xbf58_476d_1ce4_e5b8/' "$W/changed/src/devices.rs"
! cmp -s "$here/../machine/src/devices.rs" "$W/changed/src/devices.rs" || { echo "nothing was changed"; exit 1; }
mkdir "$W/changed-here"; (cd "$W/changed" && "$here/build.sh" "$R" "$W/changed-here")
python3 -I "$here/image.py" "$D" "$W/changed" "$W/image-changed" > "$W/image-changed.txt"
node "$here/run.mjs" "$W/original/machine.wasm" "$W/image-changed" "$W/changed-inside" 1 > "$W/changed-inside.txt" || { cat "$W/changed-inside.txt"; exit 1; }; tail -n 3 "$W/changed-inside.txt"
same "$W/changed-here/machine.wasm" "$W/changed-inside/machine.wasm"
if cmp -s "$W/original/machine.wasm" "$W/changed-inside/machine.wasm"; then echo "THE CHANGE DIDN'T SHOW"; exit 1; fi
echo "$(cmp -l "$W/original/machine.wasm" "$W/changed-inside/machine.wasm" | wc -l) bytes differ from the original, as they should"
echo; echo "All five hold."

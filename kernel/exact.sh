#!/bin/bash
# SPDX-License-Identifier: MIT
# The kernel that engine/machine's numbers come from, 6ffdcde0...:   kernel/exact.sh [folder]      after kernel/build.sh with the same folder; about 5 minutes on 4 cores
# It is the same source without the instruction observer, so without unkernel's patch 0003 and Linux's 0007.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)" W="$(cd "${1:-$(dirname "$0")/out}" && pwd)" O="$W/exact" U="$W/exact/unkernel" L="$W/exact/unkernel/vendor/src/linux-wasm-kernel"
WANT=6ffdcde014f4930a5414596218ee64495498c0ae386a829c07a1c07c48e2da83
[ -f "$W/unkernel/vendor/build/initramfs/base.cpio" ] || { echo "run kernel/build.sh first" >&2; exit 1; }
export JOBS="${JOBS:-$(nproc)}" ZIG_GLOBAL_CACHE_DIR="$W/zig-cache" ZIG="$W/zig/ziglang/zig" PATH="$W/llvm/bin:$PATH" KW_SMP=0 KW_RELEASE=0
as() { git -c user.name=rekernel -c user.email=rekernel@localhost "$@"; }
if [ ! -f "$O/.trees" ]; then
	rm -rf "$O"; mkdir "$O"; git clone -q "file://$W/unkernel.git" "$U"; as -C "$U" am -q "$here"/patches/unkernel/000[124]-*.patch
	git clone -q "file://$W/linux.git" "$L"; as -C "$L" am -q $(sed "s|^|$U/kernel/patches/linux/|" "$U/kernel/patches/linux/series"); as -C "$L" am -q "$here"/patches/linux/000[1-6]-*.patch
	git -C "$L" checkout -q -b kw-arm64-user; touch "$O/.trees"
fi
T="$U/vendor/toolchain"; mkdir -p "$T"; cp -a "$W/unkernel/vendor/toolchain/." "$T/"; rm "$T/bin/wasm-ld"
# This kernel was first linked by the same linker under another name: unkernel's own build of it, which names itself by a git commit that was made on the spot.
# Linux writes that name into its banner. Nobody can make that commit again, so this gives the name.
cat > "$T/bin/wasm-ld" <<X
#!/bin/bash
for a in "\$@"; do case "\$a" in -v | --version) echo "LLD 22.1.8 (https://github.com/llvm/llvm-project.git 931b476048112bd4aba72b0e515a3beacef19bd5) (compatible with GNU linkers)"; exit ;; esac; done
exec -a wasm-ld "$W/lld/bin/lld" "\$@"
X
chmod +x "$T/bin/wasm-ld"
(cd "$U" && kernel/build.sh kernel) > "$O/kernel.log" 2>&1 || { tail -30 "$O/kernel.log"; exit 1; }
# The file system and the empty disk are those of the other kernel.
node "$U/kernel/tools/bundle.mjs" "$U/vendor/build/kernel/vmlinux32.wasm" "$W/unkernel/vendor/build/initramfs/base.cpio" -o "$W/kernel-exact.wasm" --cmdline "console=hvc0 rdinit=/init" --no-gzip --datadisk "$W/unkernel/vendor/build/disk/kwdata.kwsparse.gz"
sha256sum -c <<< "$WANT  $W/kernel-exact.wasm"

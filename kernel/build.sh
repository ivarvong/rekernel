#!/bin/bash
# SPDX-License-Identifier: MIT
# Builds rekernel's kernel from public sources and the patches beside this file:   kernel/build.sh [folder]      default: kernel/out
# README.md goes through the same steps by hand and says what each one is for. The steps below have its numbers.
# Needs x86-64 Linux, 25 GB of disk and the packages that README.md names. A step that is done isn't done again.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)" W="$(mkdir -p "${1:-$(dirname "$0")/out}" && cd "${1:-$(dirname "$0")/out}" && pwd)" JOBS="${JOBS:-$(nproc)}"
WANT=634cd6761a2212fa7b31ec9bf98522481e5b8c8ff62c3042d2295dff6e6a9c51
export JOBS ZIG_GLOBAL_CACHE_DIR="$W/zig-cache" ZIG="$W/zig/ziglang/zig" PATH="$W/llvm/bin:$W/e2fsprogs-build/misc:$W/e2fsprogs-build/e2fsck:$PATH"
export LINUX_REPO="file://$W/linux.git" BUSYBOX_STATIC="$W/busybox.static" KW_SMP=0 KW_RELEASE=0 KWEMU_OBS=1
say() { echo; echo "== $*"; }
as() { git -c user.name=rekernel -c user.email=rekernel@localhost "$@"; }
for t in git curl cmake ninja make gcc g++ flex bison bc zstd xz patch python3 node sha256sum; do command -v $t > /dev/null || { echo "this needs $t: see README.md" >&2; exit 1; }; done
[ "$(node -p '+process.versions.node.split(".")[0] >= 22')" = true ] || { echo "this needs Node 22 or later" >&2; exit 1; }

# 1. The sources, each one checked. sources.txt has their addresses.
say "1. sources"; mkdir -p "$W/downloads"
while read -r kind name sum url; do
	case "$kind" in
	file) f="$W/downloads/$name"
		if ! { [ -f "$f" ] && sha256sum -c --status <<< "$sum  $f"; }; then
			rm -f "$f"; echo "$url"; curl -fsSL --retry 3 -o "$f.part" "$url"; sha256sum -c --quiet <<< "$sum  $f.part"; mv "$f.part" "$f"
		fi ;;
	commit) f="$W/$name.git" # one commit, by its id
		if [ "$(git -C "$f" rev-parse -q --verify refs/heads/source 2> /dev/null)" != "$sum" ]; then
			echo "$url $sum"; git init -q --bare "$f"; git -C "$f" fetch -q --depth 1 "$url" "$sum"; git -C "$f" update-ref refs/heads/source "$sum"; git -C "$f" symbolic-ref HEAD refs/heads/source
		fi ;;
	esac
done < <(grep -E '^(file|commit) ' "$here/sources.txt")

# 2. The compilers, as their projects release them.
say "2. compilers"
[ -x "$W/llvm/bin/clang" ] || { rm -rf "$W/llvm.part"; mkdir "$W/llvm.part"; tar -xJf "$W/downloads/llvm.tar.xz" -C "$W/llvm.part" --strip-components=1 --exclude={mlir,flang,fir,MLIR,libMLIR,libFortran}"*"; mv "$W/llvm.part" "$W/llvm"; }
[ -x "$ZIG" ] || { python3 -I -m zipfile -e "$W/downloads/zig.whl" "$W/zig"; chmod +x "$ZIG"; }
clang --version | head -1; echo "zig $("$ZIG" version)"

# 3. unkernel with our patches, and Linux with unkernel's patches and ours.
say "3. source trees"; U="$W/unkernel" L="$W/unkernel/vendor/src/linux-wasm-kernel"
if [ ! -f "$W/.trees" ]; then
	rm -rf "$U"; git clone -q "file://$W/unkernel.git" "$U"
	as -C "$U" am -q "$here"/patches/unkernel/*.patch
	[ -z "${NEXT:-}" ] || as -C "$U" am -q "$here"/patches/next/*.patch # README.md, "For the next kernel"
	git clone -q "file://$W/linux.git" "$L"
	as -C "$L" am -q $(sed "s|^|$U/kernel/patches/linux/|" "$U/kernel/patches/linux/series")
	as -C "$L" am -q "$here"/patches/linux/*.patch
	git -C "$L" checkout -q -b kw-arm64-user # the branch where unkernel's build looks for a finished tree
	mkdir -p "$U/vendor/downloads"; cp "$W/downloads/"{libva,vulkan-headers,binaryen}-*.tar.gz "$U/vendor/downloads/"
	touch "$W/.trees"
fi
echo "linux tree $(git -C "$L" rev-parse 'HEAD^{tree}')"

# 4. The linker: LLVM's lld with unkernel's three patches, against the libraries of the release.
say "4. linker"
if [ ! -x "$W/lld/bin/lld" ]; then
	rm -rf "$W/llvm-src"; mkdir "$W/llvm-src"
	tar -xJf "$W/downloads/llvm-src.tar.xz" -C "$W/llvm-src" --strip-components=1 llvm-project-22.1.8.src/{lld,llvm/cmake,llvm/utils,cmake,third-party,libunwind/include}
	for p in "$U"/kernel/patches/llvm/*.patch; do patch -s -p1 -d "$W/llvm-src" < "$p"; done
	cmake -G Ninja -S "$W/llvm-src/lld" -B "$W/lld" -DCMAKE_BUILD_TYPE=Release -DLLVM_DIR="$W/llvm/lib/cmake/llvm" > "$W/lld.log"
	ninja -C "$W/lld" -j "$JOBS" lld >> "$W/lld.log" || { tail -30 "$W/lld.log"; exit 1; }
fi
T="$U/vendor/toolchain/bin"; mkdir -p "$T"; ln -sf "$W/lld/bin/lld" "$T/wasm-ld"
for t in clang llvm-ar llvm-nm llvm-objcopy llvm-objdump llvm-ranlib llvm-readelf llvm-strip; do ln -sf "$W/llvm/bin/$t" "$T/$t"; done
"$T/wasm-ld" --version

# 5. The kernel, with the emulator inside, for 64 and then for 32 bits.
say "5. kernel"
(cd "$U" && kernel/build.sh binaryen && kernel/build.sh kernel) > "$W/kernel.log" 2>&1 || { tail -30 "$W/kernel.log"; exit 1; }
grep "kernel stamps" "$W/kernel.log"

# 6. The template of an empty data disk, with the mke2fs whose version we name.
say "6. data disk"
if [ ! -x "$W/e2fsprogs-build/e2fsck/e2fsck" ]; then
	rm -rf "$W/e2fsprogs" "$W/e2fsprogs-build"; git clone -q "file://$W/e2fsprogs.git" "$W/e2fsprogs"; mkdir "$W/e2fsprogs-build"
	(cd "$W/e2fsprogs-build" && ../e2fsprogs/configure --disable-nls --disable-uuidd --disable-fsck --without-libarchive && make -j "$JOBS" libs && make -C misc mke2fs && make -C e2fsck e2fsck) > "$W/e2fsprogs.log" 2>&1 || { tail -30 "$W/e2fsprogs.log"; exit 1; }
fi
hash -r; (cd "$U" && kernel/build.sh datadisk)

# 7. busybox, from Alpine's sources with Alpine's compiler.
say "7. busybox"
[ -f "$BUSYBOX_STATIC" ] || "$here/busybox/build.sh" "$W"
sha256sum -c <<< "999cb969d09093a71716cfc747bb53cdada3f332c05eb5046c56e0f66a4d6d22  $BUSYBOX_STATIC"

# 8. The small file system that Linux starts from, and everything in one file.
say "8. file system"
(cd "$U" && kernel/build.sh base) > "$W/base.log" 2>&1 || { tail -30 "$W/base.log"; exit 1; }
cp "$U/vendor/build/bundle/unkernel.wasm" "$W/kernel.wasm"

say "result"
if sha256sum -c <<< "$WANT  $W/kernel.wasm"; then echo "These are the bytes that rekernel is tested with."; else node "$here/parts.ts" "$W/kernel.wasm"; echo "Other bytes. README.md, \"If the sum differs\", says how to find the part."; exit 1; fi

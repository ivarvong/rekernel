#!/bin/bash
# SPDX-License-Identifier: MIT
# Builds the busybox of the first file system, to the bytes of Alpine Linux's own package:   busybox/build.sh <the folder of kernel/build.sh>
# Alpine compiled it on arm64 with its own gcc. This makes the same gcc as a cross compiler on x86-64, so it needs no arm64 computer, no emulator and none of Alpine's programs:
# only its recipes and patches (aports, as of Alpine 3.24.0) and the upstream sources that these name. The program's banner says January 10, 2026, but that is
# the day of the recipe. The package was built for 3.24.0, with that release's compiler, C library and headers.
set -euo pipefail
W="$(cd "$1" && pwd)" D="$W/downloads" X="$W/busybox" S="$W/busybox/root" TG=aarch64-alpine-linux-musl JOBS="${JOBS:-$(nproc)}"
mkdir -p "$X/src" "$S/usr/include"; A="$X/aports/main"
export PATH="$X/cross/bin:$PATH" SOURCE_DATE_EPOCH=1768059508 LC_ALL=C MAKEFLAGS="-j$JOBS"
# The flags of Alpine's abuild 3.16.0.
AF="-Os -fstack-clash-protection -Wformat -Werror=format-security" LF="-Wl,--as-needed,-O1,--sort-common -Wl,-z,pack-relative-relocs"
quiet() { local log="$X/$1.log"; shift; "$@" >> "$log" 2>&1 || { tail -30 "$log"; echo "see $log" >&2; exit 1; }; }
step() { [ ! -f "$X/.done-$1" ] || return 1; echo "   $1"; }
finished() { touch "$X/.done-$1"; }
patches() { # recipe, folder: Alpine's patches in the order of the recipe
	local p; for p in $(sed -n '/^source="/,/"$/p' "$A/$1/APKBUILD" | grep -oE '[^ 	"]+\.patch' || true); do patch -s -p1 -d "$2" < "$A/$1/$p"; done
}
sources() { # recipe, archive, folder in it
	rm -rf "${X:?}/src/$3"; tar -xf "$D/$2" -C "$X/src"; patches "$1" "$X/src/$3"
}

if step recipes; then
	rm -rf "$X/aports"; mkdir "$X/aports"
	git -C "$W/aports.git" archive refs/heads/source main/{binutils,gcc,linux-headers,fortify-headers,musl,skalibs,utmps,busybox} | tar -x -C "$X/aports"
	finished recipes
fi
if step headers; then # of the C library, Linux 7.0 and fortify-headers. busybox has arrays whose size comes from Linux's headers, so another Linux gives another program.
	sources musl musl-1.2.6.tar.gz musl-1.2.6; echo 1.2.6 > "$X/src/musl-1.2.6/VERSION"
	sources linux-headers linux-7.0.tar.xz linux-7.0; quiet headers make -C "$X/src/linux-7.0" ARCH=arm64 headers
	(cd "$X/src/linux-7.0/usr/include" && find . -name '*.h' | tar -cf - -T -) | tar -xf - -C "$S/usr/include"; rm -rf "${X:?}/src/linux-7.0"
	quiet headers make -C "$X/src/musl-1.2.6" ARCH=aarch64 prefix=/usr DESTDIR="$S" install-headers
	sources fortify-headers fortify-headers-3.0.1.tar.gz fortify-headers-3.0.1; quiet headers make -C "$X/src/fortify-headers-3.0.1" DESTDIR="$S" PREFIX=/usr install
	finished headers
fi
COMMON=(--build=x86_64-pc-linux-gnu --host=x86_64-pc-linux-gnu --target=$TG --prefix="$X/cross" --with-sysroot="$S" --disable-multilib --disable-nls --disable-werror)
if step binutils; then
	sources binutils binutils-2.45.1.tar.xz binutils-2.45.1; mkdir -p "$X/binutils"; cd "$X/binutils"
	quiet binutils ../src/binutils-2.45.1/configure "${COMMON[@]}" --disable-gdb --disable-gprofng --disable-gold --enable-64-bit-bfd --enable-default-execstack=no --enable-default-hash-style=gnu \
		--enable-deterministic-archives --enable-ld=default --enable-new-dtags --enable-plugins --enable-relro --enable-threads --with-mmap
	quiet binutils make MAKEINFO=true; quiet binutils make MAKEINFO=true install; cd "$X"; rm -rf "${X:?}/binutils" "${X:?}/src/binutils-2.45.1"
	finished binutils
fi
if step gcc; then # Alpine's options, for C alone
	sources gcc gcc-15.2.0.tar.xz gcc-15.2.0; echo 15.2.0 > "$X/src/gcc-15.2.0/gcc/BASE-VER"; mkdir -p "$X/gcc"; cd "$X/gcc"
	CFLAGS=-O2 CXXFLAGS=-O2 quiet gcc ../src/gcc-15.2.0/configure "${COMMON[@]}" --with-pkgversion="Alpine 15.2.0" --enable-checking=release --disable-cet --disable-fixed-point --disable-symvers --enable-__cxa_atexit --enable-default-pie --enable-default-ssp \
		--enable-languages=c --enable-linker-build-id --with-arch=armv8-a --with-abi=lp64 --disable-libquadmath --disable-libssp --disable-libsanitizer --disable-libgomp --disable-libatomic --disable-libitm \
		--disable-bootstrap --with-linker-hash-style=gnu --enable-threads --enable-tls --enable-shared
	quiet gcc make MAKEINFO=true all-gcc; quiet gcc make MAKEINFO=true install-gcc
	finished gcc
fi
if step musl; then # with debug information under Alpine's path, since the program's build id is a hash that sees it. The C library needs gcc's small runtime, and the shared half of that needs the C library: so first the static half.
	cd "$X/gcc"; quiet musl make configure-target-libgcc; quiet musl make -C $TG/libgcc enable_shared=no; quiet musl make -C $TG/libgcc enable_shared=no install
	cd "$X/src/musl-1.2.6"
	CC=$TG-gcc CROSS_COMPILE=$TG- CFLAGS="-g -ffile-prefix-map=$PWD=/home/buildozer/aports/main/musl/src/musl-1.2.6" LDFLAGS=-Wl,-soname,libc.musl-aarch64.so.1 quiet musl ./configure --host=$TG --prefix=/usr --sysconfdir=/etc --enable-debug
	quiet musl make; quiet musl make DESTDIR="$S" install
	$TG-gcc -g -c "$A/musl/__stack_chk_fail_local.c" -o "$X/ssp.o"; $TG-ar rc "$S/usr/lib/libssp_nonshared.a" "$X/ssp.o"
	finished musl
fi
if step libgcc; then # both halves, with Alpine's flags
	cd "$X/gcc"; rm -rf "${X:?}/gcc/$TG"; quiet libgcc make MAKEINFO=true CFLAGS_FOR_TARGET="-Os -fstack-clash-protection -Wformat -O2" LDFLAGS_FOR_TARGET="$LF" all-target-libgcc; quiet libgcc make MAKEINFO=true install-target-libgcc
	$TG-strip -g "$($TG-gcc -print-file-name=libgcc.a)" # as the recipe of gcc does
	cd "$X"; rm -rf "${X:?}/gcc" "${X:?}/src/gcc-15.2.0"
	finished libgcc
fi
if step skalibs; then
	sources skalibs skalibs-2.15.0.0.tar.gz skalibs-2.15.0.0; cd "$X/src/skalibs-2.15.0.0"
	CROSS_COMPILE=$TG- CFLAGS="$AF" LDFLAGS="$LF" quiet skalibs ./configure --host=$TG --prefix=/usr --with-sysdep-devurandom=yes --with-sysdep-posixspawnearlyreturn=no --with-sysdep-procselfexe=/proc/self/exe
	quiet skalibs make; quiet skalibs make DESTDIR="$S" install
	finished skalibs
fi
if step utmps; then
	sources utmps utmps-0.1.3.3.tar.gz utmps-0.1.3.3; cd "$X/src/utmps-0.1.3.3"
	CROSS_COMPILE=$TG- CFLAGS="$AF" LDFLAGS="$LF" quiet utmps ./configure --host=$TG --prefix=/usr --enable-shared --disable-allstatic --with-sysdeps="$S/usr/lib/skalibs/sysdeps" --with-include="$S/usr/include" --with-lib="$S/usr/lib/skalibs" --with-dynlib="$S/usr/lib" --enable-utmp
	quiet utmps make; quiet utmps make DESTDIR="$S" install
	finished utmps
fi
echo "   busybox"
sources busybox busybox-1.37.0.tar.bz2 busybox-1.37.0; B="$X/build-static"; rm -rf "$B"; mkdir "$B"
sed -e 's/.*CONFIG_PIE.*/# CONFIG_PIE is not set/' -e 's/.*CONFIG_STATIC\([A-Z_]*\).*/CONFIG_STATIC\1=y/' -e 's/.*CONFIG_SSL_CLIENT.*/CONFIG_SSL_CLIENT=y/' "$A/busybox/busyboxconfig" > "$B/.config"
cd "$B"; export CFLAGS="$AF" LDFLAGS="$LF" CROSS_COMPILE=$TG- HOSTCFLAGS="-O2"
quiet busybox make -C "$X/src/busybox-1.37.0" O="$B" ARCH=arm64 CROSS_COMPILE=$TG- silentoldconfig
quiet busybox make ARCH=arm64 CROSS_COMPILE=$TG- CONFIG_EXTRA_CFLAGS="-I$S/usr/include/utmps" CONFIG_EXTRA_LDLIBS="-lutmps -lskarnet"
cp busybox "$W/busybox.static"

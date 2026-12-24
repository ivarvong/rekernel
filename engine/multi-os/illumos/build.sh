#!/bin/sh
# SPDX-License-Identifier: MIT
# illumos for the machine, from nothing, on x86-64 Linux:   ./build.sh WORK
#   WORK/plain.img     illumos's arm64 kernel with no file of it changed, and a small root with its shell and commands
#   WORK/dtrace.img    the same with dtrace/dtrace-arm64.patch, its seven modules, and type data (CTF) for dtrace
#   WORK/machine.wasm  the computer they run in, made by ../build-machine.sh, as for the other systems
#   WORK/SHA256SUMS
# JOBS=2 is how many compilers run at once. A second run in the same WORK continues. SOURCE=/FOLDER takes the source from a saved clone.
set -eu
COMMIT=c94a72e9617b6b820f36fafadabec28b2571a9a3   # github.com/richlowe/illumos-gate, branch arm64-gate, December 21, 2026
[ $# = 1 ] || { sed -n '3,8s/^# //p' "$0"; exit 1; }
HERE=$(cd "$(dirname "$0")" && pwd); mkdir -p "$1"; W=$(cd "$1" && pwd); J=${JOBS:-2}
export LC_ALL=C TZ=UTC PYTHONDONTWRITEBYTECODE=1

missing=; for t in aarch64-linux-gnu-gcc-14 aarch64-linux-gnu-objcopy gcc make mawk rpcgen dtc git python3 rustc patch; do command -v $t >/dev/null || missing="$missing $t"; done
[ -z "$missing" ] || { echo "missing:$missing"; echo "On Ubuntu 24.04: apt-get install gcc-14-aarch64-linux-gnu binutils-aarch64-linux-gnu gcc libc6-dev make mawk rpcsvc-proto device-tree-compiler git python3 patch"; echo "and Rust from https://rustup.rs with: rustup target add wasm32-unknown-unknown"; exit 1; }
say() { echo "[$(date +%H:%M:%S)] $*"; }

# 1. The source, twice: as it is, and with the DTrace patch.
if [ ! -f "$W/.source" ]; then
	say "source"; git init -q "$W/gate"; git -C "$W/gate" config core.autocrlf false
	git -C "$W/gate" fetch -q --depth 1 "${SOURCE:-https://github.com/richlowe/illumos-gate}" $COMMIT; git -C "$W/gate" checkout -q FETCH_HEAD
	cp -a "$W/gate" "$W/gate-dtrace"; git -C "$W/gate-dtrace" apply "$HERE/dtrace/dtrace-arm64.patch"; touch "$W/.source"
fi
G=$W/gate/usr/src; D=$W/gate-dtrace/usr/src
clean() { [ "$(git -C "$W/gate" rev-parse HEAD)" = $COMMIT ] && [ -z "$(git -C "$W/gate" status --porcelain --ignored)" ]; }
clean || { echo "the source in $W/gate is not the pinned one"; exit 1; }

# 2. The programs: libc, ld.so.1, sh, dtrace and what they need. The scripts write beside themselves, so they work on a copy.
say "programs"; mkdir -p "$W/user"; cp -R "$HERE/user/." "$W/user/"
f=lib/libc/port/print/doprnt.c; mkdir -p "$W/user/overlay/$(dirname $f)"; cp "$G/$f" "$W/user/overlay/$f"; patch -s "$W/user/overlay/$f" "$HERE/user/user.patch"
IL_SRC=$G JOBS=$J python3 "$W/user/tools/build.py" > "$W/user.log" 2>&1 || { tail -20 "$W/user.log"; exit 1; }

# 3. The two kernels.
export OVERLAY=/nonexistent
kernel() { # name, source
	say "$1 kernel"; mkdir -p "$W/$1"; [ -x "$W/$1/vtfontcvt" ] || "$HERE/kernel/hosttools/build.sh" "$2" "$W/$1"
	python3 "$HERE/kernel/build.py" "$2" "$W/$1" -j "$J" $(cat "$HERE/kernel/modules.txt" $3 | sed 's/#.*//') > "$W/$1.log" 2>&1 || { tail -20 "$W/$1.log"; exit 1; }
	python3 "$HERE/kernel/deps.py" "$W/$1" | sed 's/^/  missing module: /'
}
kernel plain "$G" ""; kernel dtrace "$D" "$HERE/dtrace/modules.txt"
# ctfmerge writes into the modules, so it gets a copy: a second run then starts from the same files.
say "type data"; mkdir -p "$W/ctf" "$W/typed/root"; cp -R "$W/dtrace/root/." "$W/typed/root/"; ln -sfn ../dtrace/tree "$W/typed/tree"
python3 "$W/user/tools/ctfkernel.py" "$W/dtrace/obj" "$W/typed/root" "$W/ctf" > "$W/ctf.log" 2>&1 || { tail -20 "$W/ctf.log"; exit 1; }; tail -1 "$W/ctf.log"

# 4. The roots and the images: kernel, root, device tree and loader's records in one file.
dtc -q -I dts -O dtb -o "$W/machine.dtb" "$HERE/kernel/machine.dts"
image() { # folder, source, MiB, name
	GATE=$2 "$HERE/kernel/mkroot.sh" "$W/$1" "$W/user/proto" "$HERE/run/root" | tail -1
	python3 "$HERE/kernel/mkboot.py" -k "$W/$1/root/platform/armv8/kernel/aarch64/unix" -r "$W/$1/root.iso" -d "$W/machine.dtb" -m "$3" -s 4 -o "$W/$4.img"
}
say "images"; image plain "$G" 128 plain; image typed "$D" 160 dtrace
clean || { echo "the build changed the source"; exit 1; }

# 5. The machine: the one module that FreeBSD, Linux and the bootstrap use too.
say "machine"; "$HERE/../build-machine.sh" "$W"
(cd "$W" && sha256sum machine.wasm plain.img dtrace.img | tee SHA256SUMS); say "done"

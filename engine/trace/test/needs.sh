# SPDX-License-Identifier: MIT
# What the comparison with QEMU needs. Sourced from this folder's parent. Without it nothing is compared, so say that and end with 2, which is neither a pass nor a difference.
needs() {
	local m=()
	qemu-aarch64 --version > /dev/null 2>&1 || m+=("qemu-aarch64 (Debian: qemu-user)")
	python3 -c 'import capstone' 2> /dev/null || m+=("capstone for python3")
	llvm-nm --version > /dev/null 2>&1 || m+=("llvm-nm")
	[ -s "${OBSERVER_KERNEL:-.cache/unkernel-observer.wasm}" ] || m+=("the kernel with the hook (KERNEL.md)")
	[ -d .machine/src ] || m+=(".machine (bash setup.sh)")
	for f in "$@"; do [ -s "$f" ] || m+=("$f (guest/build.sh)"); done
	[ ${#m[@]} = 0 ] || { printf 'NOT CHECKED, missing: %s\n' "${m[@]}" >&2; exit 2; }
}

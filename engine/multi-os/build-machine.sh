#!/bin/sh
# SPDX-License-Identifier: MIT
# build-machine.sh FOLDER: compiles the machine into FOLDER/machine.wasm. The same compiler gives the same bytes in any folder.
# The compiler is Rust 1.100.1: rust-toolchain.toml says so to rustup, which fetches it. RUSTC: another one, by its path.
# One call of rustc and no cargo, which would put the name of the computer's own system into the symbols.
set -eu; mkdir -p "$1"; out=$(cd "$1" && pwd); cd "$(dirname "$0")/machine"; R=${RUSTC:-rustc}
[ "$("$R" --version)" = "rustc 1.100.1 (20ddd0171 2026-11-25)" ] || echo "This is $("$R" --version) and not rust-lang.org's 1.100.1, so the module and its hash will differ from those in CLAIMS.md" >&2
# With rustup's component rust-src installed, rustc writes the standard library's source files under their path on this computer. This puts the usual names back.
std="$("$R" --print sysroot)/lib/rustlib/src/rust=/rustc/$("$R" -vV | sed -n 's/^commit-hash: //p')"
exec "$R" --remap-path-prefix "$std" --crate-name wholemachine --edition 2021 --crate-type cdylib --target wasm32-unknown-unknown \
	-C opt-level=3 -C lto=fat -C codegen-units=1 -C panic=abort -A warnings -o "$out/machine.wasm" src/lib.rs

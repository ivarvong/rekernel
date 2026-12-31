#!/bin/sh
# SPDX-License-Identifier: MIT
# build.sh FOLDER: compiles the PC into FOLDER/pc.wasm. The same compiler gives the same bytes in any folder.
# The compiler is Rust 1.100.1, as for engine/multi-os: machine/rust-toolchain.toml says so to rustup. RUSTC: another one, by its path.
set -eu; mkdir -p "$1"; out=$(cd "$1" && pwd); cd "$(dirname "$0")/machine"; R=${RUSTC:-rustc}
[ "$("$R" --version)" = "rustc 1.100.1 (20ddd0171 2026-11-25)" ] || echo "This is $("$R" --version) and not rust-lang.org's 1.100.1, so the module and its hash will differ from those in CLAIMS.md" >&2
std="$("$R" --print sysroot)/lib/rustlib/src/rust=/rustc/$("$R" -vV | sed -n 's/^commit-hash: //p')"
exec "$R" --remap-path-prefix "$std" --crate-name pc --edition 2021 --crate-type cdylib --target wasm32-unknown-unknown \
	-C opt-level=3 -C lto=fat -C codegen-units=1 -C panic=abort -A warnings -o "$out/pc.wasm" src/lib.rs

#!/bin/sh
# SPDX-License-Identifier: MIT
# The one command that builds the machine:  build.sh RUSTC FOLDER   (run it in the folder that holds src/)
# writes FOLDER/machine.wasm. The file's name is part of the module, the folder's isn't.
# No cargo: it puts a hash of its own and of the host's name into the symbols.
exec "$1" --crate-name wholemachine --edition 2021 --crate-type cdylib --target wasm32-unknown-unknown \
  -C opt-level=3 -C lto=fat -C codegen-units=1 -C panic=abort -A warnings -o "$2/machine.wasm" src/lib.rs

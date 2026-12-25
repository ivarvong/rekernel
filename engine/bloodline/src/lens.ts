// SPDX-License-Identifier: MIT
// wasm/lens.wasm, compiled once.
import { readFileSync } from "node:fs";
let module: object | undefined;
export const lens = (): object => (module ??= new WebAssembly.Module(readFileSync(new URL("../wasm/lens.wasm", import.meta.url))));

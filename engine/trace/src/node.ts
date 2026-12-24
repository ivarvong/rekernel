// SPDX-License-Identifier: MIT
// Files, for Node: the recorder and the kernel with the observer hook.
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
const root = fileURLToPath(new URL("..", import.meta.url));
export const loadRecorder = (): WebAssembly.Module => new WebAssembly.Module(readFileSync(process.env.OBSERVER_RECORDER ?? `${root}wasm/recorder.wasm`));
/** For loadImage({ kernel }). Built as KERNEL.md says. */
export const OBSERVER_KERNEL: string = process.env.OBSERVER_KERNEL ?? `${root}.cache/unkernel-observer.wasm`;

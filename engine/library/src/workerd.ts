// SPDX-License-Identifier: MIT
// `rekernel` in Workers and Durable Objects: the kernel comes as a WebAssembly module of the Worker, compiled before it starts.
import kernel from "rekernel-kernel/kernel.wasm";
import { id } from "rekernel-kernel/id";
import hash from "../../machine/wasm/hash.wasm";
import recorder from "../../trace/wasm/recorder.wasm";
import sampler from "../../trace/wasm/sampler.wasm";
import { make } from "./make.ts";
export * from "./api.ts";
export const { boot, loadSnapshot, replay } = make(async () => ({ os: "linux", module: kernel, id, hash, recorder, sampler }));

// SPDX-License-Identifier: MIT
// `rekernel` in a browser: the kernel from the package rekernel-kernel, fetched from where your page has it. Use it in a Web Worker, since a machine
// that computes holds up its thread. Without explore() and defineScenario(), which need Node's threads: a loop over seeds with snapshot.branch() does the same.
import { contentId } from "../../machine/src/util.ts";
import { make } from "./make.ts";
import { unsupported } from "./runtime.ts";
import type { Kernel } from "./world.ts";
export * from "./api.ts";

async function get(u: string | URL): Promise<Response> {
	const r = await fetch(u);
	if (!r.ok) throw new Error(`${u}: ${r.status} ${r.statusText}`);
	return r;
}
const wasm = async (u: string | URL): Promise<WebAssembly.Module> => WebAssembly.compile(await (await get(u)).arrayBuffer());
let found: Promise<Kernel> | undefined;
/** The compiled kernel, once for each page or worker. `file`: the address of one that you built yourself. */
export async function loadKernel(file?: string | URL): Promise<Kernel> {
	const why = unsupported();
	if (why) throw new Error(why);
	// Bundlers find the three files by this very form.
	const [hash, recorder, sampler] = await Promise.all([wasm(new URL("../../machine/wasm/hash.wasm", import.meta.url)), wasm(new URL("../../trace/wasm/recorder.wasm", import.meta.url)), wasm(new URL("../../trace/wasm/sampler.wasm", import.meta.url))]);
	if (file) { const b = new Uint8Array(await (await get(file)).arrayBuffer()); return { os: "linux", module: await WebAssembly.compile(b), id: contentId(b, hash), hash, recorder, sampler }; }
	const k = (await import("rekernel-kernel")) as { id: string; file: URL };
	return { os: "linux", module: await wasm(k.file), id: k.id, hash, recorder, sampler };
}
export const { boot, loadSnapshot, replay } = make(() => (found ??= loadKernel()));

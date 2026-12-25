// SPDX-License-Identifier: MIT
// `rekernel` in Node: the kernel from the package rekernel-kernel, or from the file in REKERNEL_KERNEL.
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { contentId } from "../../machine/src/util.ts";
import { kernelFrom } from "./kernels.ts";
import { make } from "./make.ts";
import { unsupported } from "./runtime.ts";
import { type Kernel, pace } from "./world.ts";
export * from "./api.ts";

pace.breathe = () => new Promise((r) => setImmediate(r));
const wasm = async (u: string | URL): Promise<WebAssembly.Module> => WebAssembly.compile(await readFile(u));
let found: Promise<Kernel> | undefined;
/** The compiled kernel, once for each process. `file`: one that you built yourself, or the folder of a kernel that nobody has changed (kernels/README.md). */
export async function loadKernel(file?: string): Promise<Kernel> {
	const why = unsupported();
	if (why) throw new Error(why);
	const [hash, recorder, sampler] = await Promise.all([wasm(new URL(HASH, import.meta.url)), wasm(new URL(RECORDER, import.meta.url)), wasm(new URL(SAMPLER, import.meta.url))]);
	const own = file ?? process.env.REKERNEL_KERNEL;
	if (own && (await stat(own)).isDirectory()) return kernelFrom(async (f) => new Uint8Array(await readFile(join(own, f))), { hash, recorder, sampler });
	if (own) { const b = new Uint8Array(await readFile(own)); return { os: "linux", module: await WebAssembly.compile(b), id: contentId(b, hash), hash, recorder, sampler }; }
	const k = (await import("rekernel-kernel")) as { id: string; file: URL };
	return { os: "linux", module: await wasm(k.file), id: k.id, hash, recorder, sampler };
}
const HASH = "../../machine/wasm/hash.wasm", RECORDER = "../../trace/wasm/recorder.wasm", SAMPLER = "../../trace/wasm/sampler.wasm";
export const { boot, loadSnapshot, replay } = make(() => (found ??= loadKernel()));
import { type ExploreOptions, type Report, type Scenario, exploreWith } from "./explore.ts";
export { type ExploreOptions, type Report, type Result, type Run, type Scenario, defineScenario } from "./explore.ts";
/** Run a scenario with many seeds. Give it the module that has the scenario as its default export, as a URL or as a path from the current directory, and it uses all cores. */
export const explore = (what: Scenario | URL | string, o?: ExploreOptions): Promise<Report> => exploreWith(boot, what, o);

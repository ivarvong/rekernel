// SPDX-License-Identifier: MIT
// Images from files, for Node. The machine itself (machine.ts, world.ts) uses nothing of Node.
import { fileURLToPath } from "node:url";
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import type { Image } from "./machine.ts";
import { contentId, needJspi } from "./util.ts";

const here = fileURLToPath(new URL("..", import.meta.url));
/** The kernels this folder is tested with, by sha256. */
export const KERNELS: Record<string, { file: string; exact: boolean; jit: boolean }> = {
	// Built by kernel/exact.sh (KERNEL.md): exact stops, and a JIT that a host may leave off. The default.
	"6ffdcde014f4930a5414596218ee64495498c0ae386a829c07a1c07c48e2da83": { file: "unkernel-exact.wasm", exact: true, jit: true },
	// The library's kernel, which fetch.sh downloads and kernel/build.sh builds: the same, and a hook for the trace in ../trace.
	"634cd6761a2212fa7b31ec9bf98522481e5b8c8ff62c3042d2295dff6e6a9c51": { file: "kernel.wasm", exact: true, jit: true },
};
export const cache = process.env.DETVM_CACHE ?? `${here}/.cache`;

export function loadImage(o: Omit<Partial<Image>, "kernel"> & { kernel?: string; initrdExtra?: string[] } = {}): Image {
	needJspi();
	const file = o.kernel ?? [...Object.values(KERNELS).map((k) => `${cache}/${k.file}`)].find((f) => existsSync(f));
	if (!file) throw new Error(`no kernel in ${cache}: see KERNEL.md`);
	const bytes = readFileSync(file);
	const known = KERNELS[createHash("sha256").update(bytes).digest("hex")];
	if (!o.kernel && !known) throw new Error(`${file} is not a kernel this was tested with`);
	const kernel = new WebAssembly.Module(bytes);
	const hash = new WebAssembly.Module(readFileSync(`${here}/wasm/hash.wasm`));
	const { kernel: _k, initrdExtra, ...rest } = o;
	const parts = [new Uint8Array(WebAssembly.Module.customSections(kernel, "unkernel.initrd")[0]!)];
	for (const f of initrdExtra ?? []) {
		// The kernel unpacks archives one after the other; each starts on a 4-byte boundary.
		const pad = (4 - (parts.reduce((n, p) => n + p.length, 0) % 4)) % 4;
		parts.push(new Uint8Array(pad), new Uint8Array(readFileSync(f)));
	}
	const initrd = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	parts.reduce((o2, p) => (initrd.set(p, o2), o2 + p.length), 0);
	return { kernel, kernelId: contentId(bytes, hash), exact: known?.exact ?? false, hash, initrd, ...rest };
}

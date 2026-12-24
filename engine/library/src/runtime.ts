// SPDX-License-Identifier: MIT
/** Why this JavaScript engine can't run rekernel, in words that help. Undefined if it can. */
export function unsupported(): string | undefined {
	if (typeof (WebAssembly as { Suspending?: unknown }).Suspending === "function") return undefined;
	const v = (globalThis as { process?: { versions?: { node?: string } } }).process?.versions?.node, old = v && Number(v.split(".")[0]) < 24;
	if (!v) return "rekernel needs a JavaScript engine that can pause WebAssembly (JSPI): Node 24.20, Chrome or Edge 137, Firefox 153, Safari 27, or later ones";
	return `rekernel needs a JavaScript engine that can pause WebAssembly (JSPI): Node 24.20 or later${v ? `, and this is Node ${v}` : ""}.${v && !old ? " Or start this one with: node --experimental-wasm-jspi" : ""}`;
}

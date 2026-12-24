// SPDX-License-Identifier: MIT
// Puts dist/, the kernel and the runner into one HTML file that a browser opens by itself, with no server.
//
//   npm install --no-save esbuild && node page.ts          makes node-ci.html from dist/
//   node page.ts --expect digests.json                     with what the runs came to in Node, by "file seed", so that the page can say whether it does the same
//   node page.ts --folder web                              or a folder for any web server, with the large parts as files of their own
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { build } from "esbuild";
import type { Index } from "./pack.ts";

const { values: { dist: from, folder, expect } } = parseArgs({ options: { dist: { type: "string", default: "dist" }, folder: { type: "string" }, expect: { type: "string" } } });
const here = import.meta.dirname, dist = resolve(from!), base64 = (f: string): string => readFileSync(f).toString("base64");
const index = JSON.parse(readFileSync(join(dist, "index.json"), "utf8")) as Index;
const wasm = new Map<string, string>();
const { outputFiles } = await build({
	entryPoints: [join(here, "browser/worker.ts")], bundle: true, write: false, format: "esm", target: "esnext", minify: true, conditions: ["browser"], charset: "ascii",
	// The library finds its .wasm files beside its own. Here they are in the page, or beside the worker.
	plugins: [{ name: "wasm", setup(b) { b.onLoad({ filter: /rekernel.*\.js$/ }, ({ path }) => ({ contents: readFileSync(path, "utf8").replace(/new URL\("([^"]+\.wasm)", import\.meta\.url\)/g, (_, f: string) => {
		const file = join(dirname(path), f);
		if (!folder) return `"data:application/wasm;base64,${base64(file)}"`;
		wasm.set(basename(file), file);
		return `new URL("${basename(file)}", globalThis.base ?? location.href)`;
	}), loader: "js" })); } }],
});
const worker = Buffer.from(outputFiles[0]!.contents), names = index.parts.map((_, i) => `part-${i}.bin`), bytes = names.reduce((n, f) => n + statSync(join(dist, f)).size, 0);
const known = expect ? { expect: JSON.parse(readFileSync(expect, "utf8")) as Record<string, string> } : {};
const page = (data: object): string => readFileSync(join(here, "browser/page.html"), "utf8").replace("/*DATA*/", () => JSON.stringify(data).replaceAll("<", "\\u003c"));
if (folder) {
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(folder, "index.html"), page({ index, bytes, ...known, files: { worker: "worker.js", parts: names } }));
	writeFileSync(join(folder, "worker.js"), worker);
	for (const f of names) copyFileSync(join(dist, f), join(folder, f));
	for (const [f, path] of wasm) copyFileSync(path, join(folder, f));
	console.log(`${folder}/: ${names.length + wasm.size + 2} files`);
} else {
	// Not into dist/: a Worker would take it for one of its assets, and it is too large for that.
	const html = page({ index, bytes, ...known, worker: worker.toString("base64"), parts: names.map((f) => base64(join(dist, f))) });
	writeFileSync("node-ci.html", html);
	console.log(`node-ci.html, ${(html.length / 1e6).toFixed(0)} MB`);
}

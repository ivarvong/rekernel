// SPDX-License-Identifier: MIT
// Assembles .cache/workerd: the sources with their types stripped (nothing is bundled), both wasm modules, the data modules
// and the config. Node imports the same .js files from there (compare.ts), so both hosts run the same bytes.
//   node workerd/build.ts [name=file ...]     each name becomes a data module: an initramfs archive or a disk image
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { fileURLToPath } from "node:url";
import { contentId } from "../src/util.ts";

const here = fileURLToPath(new URL(".", import.meta.url)), root = fileURLToPath(new URL("..", import.meta.url));

export function build(data: Record<string, Uint8Array | string> = {}, out = `${root}.cache/workerd/`): string {
	rmSync(out, { recursive: true, force: true });
	mkdirSync(`${out}data`, { recursive: true });
	const js: string[] = [];
	const src = readdirSync(`${root}src`).filter((f) => f.endsWith(".ts") && f !== "node.ts"); // node.ts reads files
	for (const f of [...src.map((f) => `${root}src/${f}`), ...["native", "prepare"].map((f) => `${root}../aot/src/${f}.ts`), `${here}steps.ts`, `${here}world-job.ts`, `${here}worker.ts`]) {
		const name = f.slice(f.lastIndexOf("/") + 1).replace(/ts$/, "js");
		writeFileSync(`${out}${name}`, stripTypeScriptTypes(readFileSync(f, "utf8")).replace(/(\b(?:from|import)\s*")\.{1,2}\/(?:[\w.-]+\/)*([\w-]+)\.ts"/g, '$1./$2.js"'));
		js.push(name);
	}
	writeFileSync(`${out}package.json`, '{ "type": "module" }\n'); // for Node
	// KERNEL=release: the kernel that fetch.sh downloads instead of the one of CLAIMS.md (../KERNEL.md).
	copyFileSync(`${root}.cache/${process.env.KERNEL === "release" ? "kernel" : "unkernel-exact"}.wasm`, `${out}unkernel.wasm`);
	copyFileSync(`${root}wasm/hash.wasm`, `${out}hash.wasm`);
	const kernelId = contentId(readFileSync(`${out}unkernel.wasm`), new WebAssembly.Module(readFileSync(`${out}hash.wasm`)));
	writeFileSync(`${out}kernel.js`, `export const exact = true, kernelId = "${kernelId}";\n`);

	const names = Object.keys(data);
	for (const n of names) {
		if (!/^[\w.-]+$/.test(n)) throw new Error(`a data module's name: letters, digits, "_", "." and "-", not ${n}`);
		const d = data[n]!;
		writeFileSync(`${out}data/${n}`, typeof d === "string" ? readFileSync(d) : d);
	}
	writeFileSync(`${out}data.js`, `${names.map((n, i) => `import d${i} from "./data/${n}";\n`).join("")}export default { ${names.map((n, i) => `"${n}": new Uint8Array(d${i})`).join(", ")} };\n`);
	const config = readFileSync(`${here}config.capnp`, "utf8");
	writeFileSync(`${out}config.capnp`, config.replace("# @modules", [...[...js, "kernel.js"].filter((n) => n !== "worker.js").map((n) => `(name = "${n}", esModule = embed "${n}"),`), ...names.map((n) => `(name = "data/${n}", data = embed "data/${n}"),`)].join("\n    ")));
	return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(build(Object.fromEntries(process.argv.slice(2).map((a) => a.split(/=(.*)/s).slice(0, 2) as [string, string]))));

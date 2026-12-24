// SPDX-License-Identifier: MIT
// Serves the page beside it to this computer, with no bundler. A bundler that knows `new URL("file", import.meta.url)`, such as Vite, does without this.
//
//   node serve.ts [port]          then open http://localhost:8080
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url)), port = Number(process.argv[2] ?? 8080);
const types: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".ts": "text/javascript", ".wasm": "application/wasm" };
/** Where a browser finds each package, by its package.json. */
const packages: Record<string, string> = {};
for (const name of ["rekernel", "rekernel-kernel"]) {
	const { exports: { ".": e } } = JSON.parse(await readFile(join(here, "node_modules", name, "package.json"), "utf8"));
	packages[name] = `/node_modules/${name}/${(e.browser ?? e).default.slice(2)}`;
}
createServer(async (q, r) => {
	try {
		const path = normalize(decodeURIComponent(new URL(q.url!, "http://x").pathname)), file = path === "/" ? "/index.html" : path, type = types[extname(file)];
		if (!type || !(file.startsWith("/node_modules/rekernel") || file.lastIndexOf("/") === 0)) throw new Error("not served");
		let body: Buffer | string = await readFile(join(here, file));
		if (type === "text/javascript") {
			body = file.endsWith(".ts") ? stripTypeScriptTypes(String(body)) : String(body);
			// A worker has no import map, so the names of the packages are written out here.
			body = body.replace(/(from |import\()"(rekernel(?:-kernel)?)"/g, (_, a: string, name: string) => `${a}"${packages[name]}"`);
		}
		r.writeHead(200, { "content-type": type }).end(body);
	} catch { r.writeHead(404).end("not found"); }
}).listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}`));

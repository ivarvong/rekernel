// SPDX-License-Identifier: MIT
// Makes the page: a folder for any static server, and the same as one HTML file.
//   node tools/build.ts OUT PROGRAMS        PROGRAMS: what tools/programs.ts made. The kernel: ../trace/.cache/unkernel-observer.wasm, or the path in REKERNEL_KERNEL
// Needs esbuild (npm install --no-save esbuild@0.28, or its folder in ESBUILD). Publishes nothing. Whoever hands the result on also hands out Linux, so its source has to be offered with it: see README.md.
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { contentId } from "../../machine/src/util.ts";

const { build } = (await import(process.env.ESBUILD ? resolve(process.env.ESBUILD, "lib/main.js") : "esbuild")) as typeof import("esbuild");
const [to, programs] = process.argv.slice(2), here = fileURLToPath(new URL("../", import.meta.url)), engine = resolve(here, "..");
if (!to || !programs) { console.error("node tools/build.ts OUT PROGRAMS"); process.exit(2); }
const out = resolve(to), files = join(out, "page/files");
rmSync(join(out, "page"), { recursive: true, force: true });
mkdirSync(files, { recursive: true });

const kernel = readFileSync(process.env.REKERNEL_KERNEL ?? join(engine, "trace/.cache/unkernel-observer.wasm")), id = contentId(new Uint8Array(kernel), new WebAssembly.Module(readFileSync(join(engine, "machine/wasm/hash.wasm"))));
const zip = (name: string, b: Uint8Array): void => writeFileSync(join(files, `${name}.gz`), gzipSync(b, { level: 9 }));
zip("kernel.wasm", kernel);
for (const f of ["machine/wasm/hash.wasm", "trace/wasm/recorder.wasm", "trace/wasm/sampler.wasm"]) zip(f.split("/").at(-1)!, readFileSync(join(engine, f)));
for (const f of readdirSync(programs).filter((f) => f.endsWith(".pack.gz"))) cpSync(join(programs, f), join(files, f));

// The licences and notices of all that the page carries. They describe one kernel, so another one gets a page that says it isn't to be handed on.
const SHA = "634cd6761a2212fa7b31ec9bf98522481e5b8c8ff62c3042d2295dff6e6a9c51", SOURCE = "ce0dd69b6ba1e8852c3fb4eb770f84e197c41ca36d0acbabe3c64c96cd27f86a", tested = createHash("sha256").update(kernel).digest("hex") === SHA;
const text = (f: string): string => readFileSync(join(engine, "..", f), "utf8").trim(), rule = (s: string): string => `${"=".repeat(78)}\n${s}\n${"=".repeat(78)}`;
if (!tested) console.log("This isn't the tested kernel. The page says that it isn't to be handed on.");
const notices = [
	tested ? "" : "NOT TO BE HANDED ON: this page holds a kernel whose source isn't named here.",
	rule("The page: MIT"), text("LICENSE"),
	rule("What the page carries"), `kernel.wasm      Linux 7.3.4, unkernel's emulator, BusyBox and others: see the next part
sqlite3          SQLite 3.54.1, public domain, from Alpine Linux's package sqlite-3.54.1-r1
valkey-server    Valkey 9.0.9, BSD-3-Clause, with parts under other licences, from Alpine Linux's
valkey-cli       packages valkey-9.0.9-r0 and valkey-cli-9.0.9-r0
libcrypto.so.3   OpenSSL 3.5.10, Apache-2.0, from Alpine Linux's packages
libssl.so.3      libcrypto3-3.5.10-r0 and libssl3-3.5.10-r0
ld-musl          musl 1.2.5, MIT, from Alpine Linux's package musl-1.2.5-r24
pty, libreadline.so.8   small programs of this page's own, MIT

The programs from Alpine Linux are unchanged.

The complete source of kernel.wasm is rekernel-kernel-7.3.4-1-source.tar.zst, in the release v0.1.0 of https://github.com/ivarvong/rekernel
SHA-256 ${SOURCE}`,
	rule("kernel.wasm"), text("engine/library/kernel-package.md").replace("SOURCE_SHA256", SOURCE), rule("GNU General Public License, version 2"), text("LICENSES/GPL-2.0.txt"),
	...([["musl (this text is from version 1.2.6)", "musl"], ["OpenSSL", "openssl"], ["Valkey, and what it contains", "valkey"]] as const).flatMap(([name, f]) => [rule(name), text(`engine/panel/notices/${f}.txt`)]),
].filter(Boolean).join("\n\n") + "\n";
const sizes = Object.fromEntries(readdirSync(files).map((f) => [f, readFileSync(join(files, f)).length]));

const done = await build({
	entryPoints: [join(here, "src/page.ts"), join(here, "src/worker.ts")], outdir: join(out, "page"), bundle: true, format: "esm", target: "es2024", minify: true, legalComments: "none", banner: { js: "// SPDX-License-Identifier: MIT" }, metafile: true, conditions: ["browser"], define: { SIZES: JSON.stringify(sizes) },
	plugins: [{ name: "rekernel", setup(b) {
		b.onResolve({ filter: /^rekernel$/ }, () => ({ path: join(engine, "library/src/browser.ts") }));
		b.onResolve({ filter: /^rekernel-kernel$/ }, () => ({ path: "kernel", namespace: "kernel" }));
		b.onLoad({ filter: /.*/, namespace: "kernel" }, () => ({ contents: `export const id = ${JSON.stringify(id)}, file = "asset:kernel.wasm";`, loader: "js" }));
		// The library's own files are found by this form. src/worker.ts knows where they are.
		b.onLoad({ filter: /library\/src\/browser\.ts$/ }, (a) => {
			let n = 0;
			const contents = readFileSync(a.path, "utf8").replace(/new URL\("[^"]*?([\w-]+\.wasm)", import\.meta\.url\)/g, (_, f: string) => { n++; return `"asset:${f}"`; });
			if (n !== 3) throw new Error(`the library asks for ${n} files, and not for 3`);
			return { contents, loader: "ts" };
		});
	} }],
});
for (const [f, o] of Object.entries(done.metafile.outputs)) if (o.imports.some((i) => i.external)) throw new Error(`${f} imports something from outside`);
const put = (s: string, from: string, by: string): string => { if (!s.includes(from)) throw new Error(`the page has no ${from}`); return s.replace(from, () => by); };
const html = readFileSync(join(here, "src/index.html"), "utf8"), css = readFileSync(join(here, "src/style.css"), "utf8"), page = readFileSync(join(out, "page/page.js"), "utf8");
writeFileSync(join(out, "page/NOTICES.txt"), notices); writeFileSync(join(out, "page/index.html"), put(html, "<!--notices-->", `<p><a href="NOTICES.txt">All licences and notices</a></p>`)); writeFileSync(join(out, "page/style.css"), css);
// The same in one file, which also opens from a disk.
const given = Object.fromEntries([["worker.js", readFileSync(join(out, "page/worker.js"))] as const, ...readdirSync(files).map((f) => [f, readFileSync(join(files, f))] as const)].map(([k, b]) => [k, b.toString("base64")]));
let one = put(html, '<link rel="stylesheet" href="style.css">', `<style>${css}</style>`);
const plain = (t: string): string => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
one = put(one, "<!--notices-->", `<pre id="notices" tabindex="0">${plain(notices)}</pre>`);
one = put(one, '<script type="module" src="page.js"></script>', `${Object.entries(given).map(([k, b]) => `<script id="file-${k}" type="text/plain">${b}</script>`).join("\n")}\n<script type="module">${page.replaceAll("</script", "<\\/script")}</script>`);
writeFileSync(join(out, "rekernel-panel.html"), one);
const MB = (n: number): string => `${(n / 1e6).toFixed(1)} MB`;
console.log(`${join(out, "page")}: ${MB([...Object.values(sizes), page.length, given["worker.js"]!.length * 0.75].reduce((a, b) => a + b, 0))}\n${join(out, "rekernel-panel.html")}: ${MB(one.length)}, sha256 ${createHash("sha256").update(one).digest("hex").slice(0, 16)}`);

// SPDX-License-Identifier: MIT
// Makes the two packages, rekernel and rekernel-kernel, as folders and as .tgz files. Publishes nothing.
//   node tools/build.ts [folder]        default: out/. Needs tsc 6 (or TSC=<path>), @types/node 24 beside it (or TYPE_ROOTS=<the folder @types>) and the kernel in ../trace/.cache (or REKERNEL_KERNEL=<path>), which kernel/build.sh in the repository's root builds
// Only the tested kernel's package names the archive with its source, by the sum that kernel/source-archive.sh leaves there. Without one it is marked private, so that npm refuses to publish it.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { contentId } from "../../machine/src/util.ts";

const here = fileURLToPath(new URL("../", import.meta.url)), engine = `${here}../`, out = `${resolve(process.argv[2] ?? `${here}out`)}/`;
const VERSION = "0.1.0", KERNEL_VERSION = "7.3.4-1", SHA = "634cd6761a2212fa7b31ec9bf98522481e5b8c8ff62c3042d2295dff6e6a9c51";
const json = (f: string, x: unknown): void => writeFileSync(f, `${JSON.stringify(x, null, 2)}\n`);
const repository = { type: "git", url: "git+https://github.com/ivarvong/rekernel.git", directory: "engine/library" };
const missing = (what: string, how: string): never => { console.error(`${what} isn't there. ${how}`); process.exit(1); };

// The kernel, under its own licence.
const from = process.env.REKERNEL_KERNEL ?? `${engine}trace/.cache/unkernel-observer.wasm`;
if (!existsSync(from)) missing(`The kernel, ${from},`, "Get it as README.md says under Install, or give the path of one that you have in REKERNEL_KERNEL");
const tsc = process.env.TSC ?? [`${here}node_modules/.bin/tsc`].find(existsSync) ?? "tsc";
try { execFileSync(tsc, ["--version"], { stdio: "ignore" }); } catch { missing("TypeScript's compiler, tsc,", "Install it with `npm install --no-save typescript@6 @types/node@24`, or give its path in TSC"); }
const types = process.env.TYPE_ROOTS ?? `${here}node_modules/@types`;
if (!existsSync(`${types}/node`)) missing(`${types}/node`, "Install it with `npm install --no-save @types/node@24`, or give the folder that has it in TYPE_ROOTS");
for (const x of ["rekernel", "rekernel-kernel", `rekernel-${VERSION}.tgz`, `rekernel-kernel-${KERNEL_VERSION}.tgz`]) rmSync(`${out}${x}`, { recursive: true, force: true });
const k = `${out}rekernel-kernel/`, kernel = readFileSync(from), sha = createHash("sha256").update(kernel).digest("hex");
// Another computer's build can have other bytes (KERNEL.md). Then the package says that nobody has tested it, and the source archive isn't its source.
const tested = sha === SHA;
if (!tested) console.log(`This isn't the kernel that this version is tested with. It is ${sha}, and the tested one is ${SHA}. The packages are made all the same, and rekernel-kernel says so in its README. Recipes, snapshots and digests don't carry over between the two. \`node test/runs.test.ts\` with REKERNEL_KERNEL=${from} says whether runs are the same.`);
const source = `${out}rekernel-kernel-${KERNEL_VERSION}-source.tar.zst`, sum = tested && existsSync(`${source}.sha256`) ? readFileSync(`${source}.sha256`, "utf8").slice(0, 64) : undefined;
mkdirSync(k, { recursive: true });
writeFileSync(`${k}kernel.wasm`, kernel);
const id = contentId(new Uint8Array(kernel), new WebAssembly.Module(readFileSync(`${engine}machine/wasm/hash.wasm`)));
writeFileSync(`${k}id.js`, `// Which kernel this is. SHA-256 of kernel.wasm: ${sha}\nexport const id = "${id}";\n`);
writeFileSync(`${k}index.js`, `export { id } from "./id.js";\nexport const file = new URL("./kernel.wasm", import.meta.url);\n`);
writeFileSync(`${k}index.d.ts`, "export declare const id: string;\nexport declare const file: URL;\n");
writeFileSync(`${k}id.d.ts`, "export declare const id: string;\n");
copyFileSync(`${engine}../LICENSES/GPL-2.0.txt`, `${k}LICENSE`);
writeFileSync(`${k}README.md`, readFileSync(`${here}kernel-package.md`, "utf8").replace("\n\n## What is in it", (h) => (tested ? h : `\n\n**This isn't the build that rekernel is tested with.** Its kernel.wasm has the SHA-256 ${sha}, and the tested one ${SHA}. Recipes, snapshots and digests don't carry over between the two.${h}`)).replace("SOURCE_SHA256", sum ?? "(not made yet: this package was built to be tried on one computer, and isn't to be passed on)"));
json(`${k}package.json`, {
	name: "rekernel-kernel", version: KERNEL_VERSION, description: "unkernel's Linux 7.3.4 in WebAssembly with its arm64 emulator, and rekernel's patches: the kernel that rekernel runs", license: "GPL-2.0-only", type: "module", repository, ...(sum ? {} : { private: true }),
	exports: { ".": { types: "./index.d.ts", default: "./index.js" }, "./id": { types: "./id.d.ts", default: "./id.js" }, "./kernel.wasm": "./kernel.wasm", "./package.json": "./package.json" },
	files: ["kernel.wasm", "id.js", "id.d.ts", "index.js", "index.d.ts", "LICENSE", "README.md"],
});

// The library. The folders inside dist/ are those of the repository, so that sources and maps agree.
const r = `${out}rekernel/`;
mkdirSync(r, { recursive: true });
execFileSync(tsc, ["-p", `${here}tsconfig.build.json`, "--outDir", `${r}dist`, "--typeRoots", types], { stdio: "inherit" });
for (const f of ["machine/wasm/hash.wasm", "trace/wasm/recorder.wasm", "trace/wasm/sampler.wasm"]) { mkdirSync(`${r}dist/${f.slice(0, f.lastIndexOf("/"))}`, { recursive: true }); copyFileSync(`${engine}${f}`, `${r}dist/${f}`); }
copyFileSync(`${engine}../LICENSE`, `${r}LICENSE`);
for (const f of ["README.md", "REFERENCE.md", "STABILITY.md", "LIMITS.md"]) if (existsSync(`${here}${f}`)) copyFileSync(`${here}${f}`, `${r}${f}`);
cpSync(`${here}examples`, `${r}examples`, { recursive: true, filter: (f) => !/\/(kv\/kv|flaky\.test)(-freebsd)?$|\/tailwind\/(\.cache|out)$/.test(f) });
const at = (f: string): { types: string; default: string } => ({ types: `./dist/library/src/${f}.d.ts`, default: `./dist/library/src/${f}.js` });
json(`${r}package.json`, {
	name: "rekernel", version: VERSION, description: "An instrumented Linux machine for your own software: see everything it does, change the conditions, replay any run exactly", license: "MIT", type: "module", repository,
	engines: { node: ">=24.20" },
	bin: { rekernel: "./dist/library/src/cli.js" },
	// `default` also answers TypeScript with "moduleResolution": "bundler", which knows no condition of ours.
	exports: { ".": { workerd: at("workerd"), browser: at("browser"), node: at("node"), ...at("node") }, "./cloudflare": at("cloudflare"), "./package.json": "./package.json" },
	dependencies: { "rekernel-kernel": KERNEL_VERSION },
	files: ["dist", "examples", "LICENSE", "*.md"],
	sideEffects: false,
});
for (const d of [k, r]) execFileSync("npm", ["pack", d, "--pack-destination", out, "--silent"], { stdio: "inherit" });
if (!sum) console.log(`rekernel-kernel has no source beside it yet, so it isn't to be passed on: ${tested ? "kernel/source-archive.sh makes the archive" : "the archive that kernel/source-archive.sh makes is that of the tested kernel"}`);

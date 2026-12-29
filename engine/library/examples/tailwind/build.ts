// SPDX-License-Identifier: MIT
// Unmodified Tailwind CSS in a small Linux machine. It starts once. Each page is then built in a copy of that machine.
//
//   node build.ts                         the pages in pages/, to out/
//   node build.ts a.html b.html           other pages
//   node build.ts --compare               and build each with this computer's own Node too: is the CSS the same?
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { gunzipSync } from "node:zlib";
import { boot, printed } from "rekernel";

const { values: o, positionals } = parseArgs({ allowPositionals: true, options: { compare: { type: "boolean" } } });
const here = import.meta.dirname, cache = join(here, ".cache"), out = join(here, "out");
const pages = positionals.length ? positionals : readdirSync(join(here, "pages")).map((f) => join(here, "pages", f));
const CLI = "node_modules/@tailwindcss/cli/dist/index.mjs", css = readFileSync(join(here, "app/input.css"));
const since = (t: number): string => `${((performance.now() - t) / 1000).toFixed(2)} s`;
mkdirSync(cache, { recursive: true });
mkdirSync(out, { recursive: true });

/** Node for arm64, from Alpine Linux: the packages that ../node-ci/node.lock.json names, as one tar archive. */
async function nodeRoot(): Promise<Uint8Array> {
	const lock = JSON.parse(readFileSync(join(here, "../node-ci/node.lock.json"), "utf8")) as Record<string, string>, tars: Uint8Array[] = [];
	for (const [name, sum] of Object.entries(lock)) {
		const f = join(cache, name);
		if (!existsSync(f)) {
			const r = await fetch(`https://dl-cdn.alpinelinux.org/alpine/v3.23/main/aarch64/${name}`);
			if (!r.ok) throw new Error(`${name}: ${r.status}. Alpine keeps only the newest build of a package: node ../node-ci/image.ts --update takes that`);
			writeFileSync(f, new Uint8Array(await r.arrayBuffer()));
		}
		const b = readFileSync(f), is = createHash("sha256").update(b).digest("hex");
		if (is !== sum) throw new Error(`${f} has the SHA-256 ${is}, and node.lock.json says ${sum}`);
		// Zeros end an archive. Without them, the next one goes on.
		const tar = gunzipSync(b);
		tars.push(tar.subarray(0, Math.ceil((tar.findLastIndex((x) => x !== 0) + 1) / 512) * 512));
	}
	return Buffer.concat([...tars, new Uint8Array(1024)]);
}

/** Tailwind from npm, which checks every package against app/package-lock.json. No install scripts run. */
function tailwind(name: string, ...platform: string[]): string {
	const dir = join(cache, name);
	cpSync(join(here, "app"), dir, { recursive: true });
	execFileSync("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund", ...platform], { cwd: dir, stdio: ["ignore", "ignore", "inherit"], shell: process.platform === "win32" });
	return dir;
}

const root = await nodeRoot(), dir = tailwind("machine", "--os=linux", "--cpu=arm64", "--libc=musl"), files: Record<string, Uint8Array | string> = { "/app/input.css": css, "/app/page.html": "" };
for (const e of readdirSync(join(dir, "node_modules"), { recursive: true, withFileTypes: true })) {
	if (e.isFile() && !e.name.endsWith(".wasm")) { // which is Tailwind for other machines
		const f = join(e.parentPath, e.name); files[`/app${f.slice(dir.length).replaceAll("\\", "/")}`] = readFileSync(f);
	}
}

// Tailwind builds an empty page, and then waits for the page to change.
let began = performance.now();
const run = `/bin/busybox --install -s; cd /app && node ${CLI} -i input.css -o out.css --watch=always 2>&1`;
await using world = await boot({ machines: { m: { root, files, run, memory: 1024 } }, watch: { calls: false } });
await world.waitFor(printed(/^Done in/), { for: "600s", orFail: "Tailwind didn't start" });
const waiting = await world.snapshot();
console.log(`Tailwind has started, in ${since(began)}`);

const own = o.compare ? tailwind("compare") : "";
let differ = 0;
for (const page of pages) {
	const html = readFileSync(page), to = join(out, basename(page).replace(/(\.html)?$/, ".css"));
	began = performance.now();
	await using copy = await waiting.branch();
	// A command has at most 2900 bytes, so a longer page goes in in pieces.
	for (const piece of html.toString("base64").match(/.{1,2800}/g) ?? []) await copy.exec("m", `echo ${piece} >> /tmp/page`);
	await copy.exec("m", "touch /tmp/page && base64 -d /tmp/page > /tmp/page.html && mv /tmp/page.html /app/page.html");
	await copy.waitFor(printed(/^Done in/), { for: "600s", orFail: "Tailwind didn't build the page" });
	const { output, code } = await copy.exec("m", "cat /app/out.css");
	if (code) throw new Error(output);
	writeFileSync(to, output);
	let line = `${basename(to)}  ${output.length} characters in ${since(began)}`;
	if (o.compare) {
		writeFileSync(join(own, "page.html"), html);
		began = performance.now();
		execFileSync(process.execPath, [CLI, "-i", "input.css", "-o", "out.css"], { cwd: own, stdio: "ignore" });
		const took = since(began), same = readFileSync(join(own, "out.css"), "utf8") === output;
		if (!same) differ++;
		line += `, and ${same ? "the same" : "OTHER"} CSS from plain Node in ${took}`;
	}
	console.log(line);
}
process.exitCode = differ ? 1 : 0;

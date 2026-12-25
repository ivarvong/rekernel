// SPDX-License-Identifier: MIT
// Makes dist/: a disk with Node, your project and its packages, and a machine on which Node has started.
//
//   node image.ts [project]        --memory 64    MiB of the machine
//                                  --swap 512     MiB of swap on the disk, or 0
//                                  --flags="..."  for Node, such as --flags=--expose-gc
//                                  --jit          compile hot code of the tests: for long computing, and not in a Worker
//                                  --env A=b      a variable for the tests, as often as you like
//                                  --keep .env.test  a file that would be left out: .env*, .dev.vars*, .npmrc, .yarnrc.yml and .netrc are, since they may hold secrets
//                                  --update       take the newest Node that Alpine has, and write node.lock.json again
//                                  --root r.tar   another arm64 root with Node in it, from docker export, in place of Alpine's
//                                  --out dist
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { deflateRawSync, gunzipSync } from "node:zlib";
import { type Paged, boot } from "rekernel";
import { machine, ready } from "./machine.ts";
import { type Index, PIECE, type Packed, paged } from "./pack.ts";

const { values: o, positionals } = parseArgs({ allowPositionals: true, options: { memory: { type: "string", default: "64" }, swap: { type: "string", default: "512" }, flags: { type: "string", default: "" }, jit: { type: "boolean", default: false }, env: { type: "string", multiple: true, default: [] }, keep: { type: "string", multiple: true, default: [] }, update: { type: "boolean", default: false }, root: { type: "string" }, out: { type: "string", default: "dist" } } });
const here = import.meta.dirname; if (!existsSync(resolve(positionals[0] ?? here))) { console.error(`There is no ${positionals[0]}`); process.exit(1); }
const project = realpathSync(resolve(positionals[0] ?? join(here, "project"))), out = resolve(o.out!);
for (const x of o.env!) if (!/^[^=]+=/.test(x)) { console.error(`--env ${x}: it takes NAME=value`); process.exit(1); }
const env = Object.fromEntries(o.env!.map((x) => [x.slice(0, x.indexOf("=")), x.slice(x.indexOf("=") + 1)]));
const hash = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");
/** Something that you can put right, without a stack. */
const stop = (why: string): never => { console.error(why); process.exit(1); };
const say = (s: string): void => console.log(`${(performance.now() / 1000).toFixed(1).padStart(6)} s  ${s}`);

// ---- Node, from Alpine's packages for arm64 ------------------------------------------------------------------------------------------------

const ALPINE = "https://dl-cdn.alpinelinux.org/alpine/v3.23/main/aarch64/", LOCK = join(here, "node.lock.json");
async function get(url: string): Promise<Uint8Array> {
	const r = await fetch(url);
	if (!r.ok) throw new Error(`${url}: ${r.status}${r.status === 404 ? ". Alpine keeps only the newest build of a package: run this again with --update" : ""}`);
	return new Uint8Array(await r.arrayBuffer());
}
/** The entries of a tar archive, each with its header. */
function* entries(tar: Uint8Array): Generator<{ name: string; type: string; whole: Uint8Array; data: Uint8Array }> {
	const text = (a: number, n: number): string => new TextDecoder().decode(tar.subarray(a, a + n)).replace(/\0.*$/s, "");
	for (let at = 0; at + 512 <= tar.length;) {
		if (!tar[at]) { at += 512; continue; }
		const size = parseInt(text(at + 124, 12).trim() || "0", 8), end = at + 512 + Math.ceil(size / 512) * 512;
		yield { name: text(at, 100), type: text(at + 156, 1), whole: tar.subarray(at, end), data: tar.subarray(at + 512, at + 512 + size) };
		at = end;
	}
}
/** A folder as a tar archive, in the order of names and with no owners and dates: the same files give the same disk, and so the same digests, on any computer. */
function tar(dir: string): Uint8Array {
	const out: Uint8Array[] = [], enc = new TextEncoder();
	const put = (name: string, type: string, mode: number, data: Uint8Array, link = ""): void => {
		if (enc.encode(name).length > 100) put("././@LongLink", "L", 0o644, enc.encode(`${name}\0`));
		if (enc.encode(link).length > 100) put("././@LongLink", "K", 0o644, enc.encode(`${link}\0`));
		const h = new Uint8Array(512), set = (s: string, at: number, n: number): void => h.set(enc.encode(s).subarray(0, n), at);
		set(name, 0, 100); set(mode.toString(8).padStart(7, "0"), 100, 7); set("0000000", 108, 7); set("0000000", 116, 7); set(data.length.toString(8).padStart(11, "0"), 124, 11); set((1_800_000_000).toString(8).padStart(11, "0"), 136, 11);
		set(type, 156, 1); set(link, 157, 100); set("ustar\x0000", 257, 8);
		out.push(h, data, new Uint8Array(-data.length & 511));
	};
	const walk = (at: string): void => {
		for (const e of readdirSync(join(dir, at), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
			const name = at ? `${at}/${e.name}` : e.name, f = join(dir, name);
			if (e.isDirectory()) { put(`${name}/`, "5", 0o755, new Uint8Array()); walk(name); }
			else if (e.isSymbolicLink()) put(name, "2", 0o777, new Uint8Array(), readlinkSync(f).replaceAll("\\", "/"));
			else if (e.isFile()) put(name, "0", statSync(f).mode & 0o100 ? 0o755 : 0o644, readFileSync(f));
		}
	};
	walk("");
	return Buffer.concat(out);
}
/** nodejs, busybox and what they need. */
async function resolvePackages(): Promise<Record<string, string>> {
	const index = [...entries(gunzipSync(await get(`${ALPINE}APKINDEX.tar.gz`)))].find((e) => e.name === "APKINDEX")!, all = new Map<string, Record<string, string>>(), gives = new Map<string, string>(), take = new Set<string>();
	for (const p of new TextDecoder().decode(index.data).split("\n\n")) {
		const f = Object.fromEntries(p.split("\n").map((l) => [l[0], l.slice(2)]));
		if (f.P) { all.set(f.P, f); for (const x of [f.P, ...(f.p ?? "").split(" ")]) gives.set(x.split("=")[0]!, gives.get(x.split("=")[0]!) ?? f.P); }
	}
	const add = (want: string): void => {
		const name = gives.get(want.split(/[<>=~]/)[0]!);
		if (!name) throw new Error(`Alpine has nothing that gives ${want}`);
		if (take.has(name)) return;
		take.add(name);
		for (const d of (all.get(name)!.D ?? "").split(" ").filter((x) => x && !x.startsWith("!"))) add(d);
	};
	for (const p of ["nodejs", "busybox", "busybox-binsh"]) add(p);
	const lock: Record<string, string> = {};
	for (const name of [...take].sort()) { const f = `${name}-${all.get(name)!.V}.apk`; lock[f] = hash(await get(ALPINE + f)); }
	return lock;
}
async function nodeRoot(): Promise<Uint8Array> {
	if (o.update || !existsSync(LOCK)) writeFileSync(LOCK, `${JSON.stringify(await resolvePackages(), null, "\t")}\n`);
	const cache = join(here, ".cache"), lock = JSON.parse(readFileSync(LOCK, "utf8")) as Record<string, string>, tar: Uint8Array[] = [];
	mkdirSync(cache, { recursive: true });
	for (const [name, sum] of Object.entries(lock)) {
		const f = join(cache, name);
		if (!existsSync(f) || hash(readFileSync(f)) !== sum) writeFileSync(f, await get(ALPINE + name));
		const b = readFileSync(f);
		if (hash(b) !== sum) throw new Error(`${name} isn't the file that node.lock.json names: its SHA-256 is ${hash(b)}, not ${sum}`);
		// Without the package's own notes, and the scripts that would run when it is installed.
		let skip: Uint8Array[] = [];
		for (const e of entries(gunzipSync(b))) { if (e.type === "x") { skip.push(e.whole); continue; } if (!e.name.startsWith(".")) tar.push(...skip, e.whole); skip = []; }
	}
	return Buffer.concat([...tar, new Uint8Array(1024)]);
}

// ---- the project, with its packages from npm ----------------------------------------------------------------------------------------------

const work = mkdtempSync(join(tmpdir(), "node-ci-")), app = join(work, "app");
process.on("exit", () => rmSync(work, { recursive: true, force: true })); // it has the secrets too, also when this stops early
// Links stay as they are. Followed, one would lead from the copy back into your own folder, where npm and the lines below delete things.
cpSync(project, app, { recursive: true, verbatimSymlinks: true, filter: (f) => !/^(node_modules|\.git)$/.test(basename(f)) });
/** All files and links of the copy, without going through a link. */
const walk = (at = ""): { f: string; link: boolean }[] => readdirSync(join(app, at), { withFileTypes: true }).flatMap((e) => { const f = at ? `${at}/${e.name}` : e.name; return e.name === "node_modules" ? [] : e.isDirectory() ? [{ f, link: false }, ...walk(f)] : [{ f, link: e.isSymbolicLink() }]; });
const outside = walk().filter(({ f, link }) => { if (!link) return false; const to = readlinkSync(join(app, f)); return isAbsolute(to) || !(resolve(dirname(join(app, f)), to) + sep).startsWith(app + sep); }).map((x) => x.f).sort();
for (const f of outside) rmSync(join(app, f));
if (outside.length) say(`left out, since these links lead out of the project: ${outside.join(", ")}`);
let packages = 0, notRun: string[] = [];
if (existsSync(join(app, "package-lock.json"))) {
	// npm checks every package against the lock file's sha512. Install scripts would run on this computer, and not in the machine: so none do.
	execFileSync("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund", "--os=linux", "--cpu=arm64", "--libc=musl"], { cwd: app, stdio: ["ignore", "ignore", "inherit"], shell: process.platform === "win32" });
	const list = Object.entries((JSON.parse(readFileSync(join(app, "package-lock.json"), "utf8")) as { packages: Record<string, { hasInstallScript?: boolean }> }).packages).filter(([k]) => k && existsSync(join(app, k)));
	packages = list.length; notRun = list.filter(([, p]) => p.hasInstallScript).map(([k]) => k.replace(/^.*node_modules\//, ""));
} else if (existsSync(join(app, "package.json")) && Object.keys((JSON.parse(readFileSync(join(app, "package.json"), "utf8")) as { dependencies?: object }).dependencies ?? {}).length) stop(`${project} has dependencies and no package-lock.json. The lock file is what they are checked against: run npm install there first`);
// Not before npm, which may need them. Whoever gets dist/ gets all that is in it.
const secret = walk().map((x) => x.f).filter((f) => /(^|\/)(\.env[^/]*|\.dev\.vars[^/]*|\.npmrc|\.yarnrc\.yml|\.netrc)$/i.test(f)).sort(), left = secret.filter((f) => !o.keep!.includes(f));
for (const f of o.keep!) if (!secret.includes(f)) stop(`--keep ${f}: there is no such file, or it isn't left out anyway`);
for (const f of left) rmSync(join(app, f), { recursive: true, force: true });
if (left.length) say(`left out, since they may hold secrets: ${left.join(", ")}`);
const files = globSync("**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts}", { cwd: app, exclude: (f) => /(^|[/\\])node_modules$/.test(String(f)) }).map((f) => f.replaceAll("\\", "/")).sort();
if (!files.length) stop(`There are no test files (*.test.js and the like) in ${project}`);
mkdirSync(join(work, "ci")); for (const f of ["run.mjs", "empty.mjs"]) cpSync(join(here, f), join(work, "ci", f));
say(`test files: ${files.length}, packages: ${packages}${notRun.length ? `, and install scripts not run: ${notRun.join(", ")}` : ""}`);
const own = tar(work);

// ---- a machine copies all of it to its disk, so nothing here needs root or an ext4 tool ---------------------------------------------------------

const root = o.root ? readFileSync(o.root) : await nodeRoot();
/** Archives end with zeros: the next one starts where those do. */
const body = (tar: Uint8Array): Uint8Array => { let end = 0; for (const e of entries(tar)) end = e.whole.byteOffset - tar.byteOffset + e.whole.length; return tar.subarray(0, end); };
say(`Node's root: ${(root.length / 1e6).toFixed(0)} MB, the project: ${(own.length / 1e6).toFixed(1)} MB`);
const w = await boot({ machines: { m: { root: Buffer.concat([body(root), body(own), new Uint8Array(1024)]), disk: true } }, watch: { calls: false } });
const run = async (c: string): Promise<string> => { const { code, output } = await w.exec("m", c, { for: "600s" }); if (code) throw new Error(`${c}\n${output}`); return output.trim(); };
await run("[ ! -x /bin/busybox ] || /bin/busybox --install -s");
await run('cd / && for d in *; do case $d in data|dev|proc|sys|tmp|run) mkdir -p /data/$d;; *) cp -a $d /data/;; esac; done && mkdir -p /data/root && sync');
const node = await run("node --version");
await run("mount -o remount,ro /data");
say(`Node ${node} is on the disk`);

// ---- in pieces, with a snapshot of the started machine --------------------------------------------------------------------------------------

// In place, with index.json last: `wrangler dev` may be watching the folder.
mkdirSync(out, { recursive: true });
const parts: string[] = []; let part: Uint8Array[] = [], size = 0;
const close = (): void => { const b = Buffer.concat(part); writeFileSync(join(out, `part-${parts.length}.bin`), b); parts.push(hash(b)); part = []; size = 0; };
function pack(p: Paged): Packed {
	const pieces: Packed["pieces"] = [], b = Buffer.alloc(PIECE), zeros = Buffer.alloc(PIECE);
	for (let n = 0; n * PIECE < p.length; n++) {
		b.fill(0); p.read(n * PIECE, b.subarray(0, Math.min(PIECE, p.length - n * PIECE)));
		if (b.equals(zeros)) continue;
		const z = deflateRawSync(b, { level: 6 });
		if (size + z.length > 4e6) close(); // a Durable Object has each in memory once, beside the machine of another object
		pieces.push([n, parts.length, size, z.length]); part.push(z); size += z.length;
	}
	return { length: p.length, id: p.id, pieces };
}
const image = w.disk("m"), disk = pack(image), mib = Number(o.memory);
const s = await ready(machine(paged(image as unknown as Packed, (n) => { const b = new Uint8Array(PIECE); image.read(n * PIECE, b); return b; }), { memory: mib, flags: o.flags, env, jit: o.jit }), Number(o.swap));
await w.dispose();
const { head, memory } = s.parts(), packed = pack(memory[0]!);
close();
const index: Index = { parts, disk, memory: packed, head: Buffer.from(head).toString("base64"), settings: { memory: mib, flags: o.flags!, env, jit: o.jit! }, files, node, packages, notRun };
writeFileSync(join(out, "index.json"), JSON.stringify(index));
for (const f of readdirSync(out)) if (/^part-\d+\.bin$/.test(f) && Number(f.slice(5, -4)) >= parts.length) rmSync(join(out, f));
say(`${out}: ${parts.length} parts, disk ${(disk.pieces.reduce((n, x) => n + x[3], 0) / 1e6).toFixed(0)} MB and started machine ${(packed.pieces.reduce((n, x) => n + x[3], 0) / 1e6).toFixed(0)} MB, compressed`);

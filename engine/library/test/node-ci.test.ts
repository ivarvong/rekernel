// SPDX-License-Identifier: MIT
// examples/node-ci from the installed packages: in Node, in what a browser's worker has, and, if WRANGLER names a folder in which wrangler is installed, in
// local workerd. All three have to come to the same states. The first run downloads 28 MB from Alpine Linux and a package from npm.
//   ESBUILD=<a folder with node_modules/esbuild> node --test test/node-ci.test.ts        needs tsc (see tools/build.ts)
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";

const at = (f: string): string => fileURLToPath(new URL(`../${f}`, import.meta.url)), root = mkdtempSync(join(tmpdir(), "rekernel-ci-")), dir = join(root, "node-ci"), env = { ...process.env, NODE_TEST_CONTEXT: undefined, NODE_OPTIONS: "", CI: "1", WRANGLER_SEND_METRICS: "false" };
after(() => rmSync(root, { recursive: true, force: true }));
if (!process.env.BUILT) execFileSync(process.execPath, [at("tools/build.ts")], { stdio: "inherit" });
writeFileSync(join(root, "package.json"), JSON.stringify({ type: "module" }));
execFileSync("npm", ["install", "--silent", "--no-audit", "--no-fund", "--offline", ...readdirSync(at("out")).filter((f) => f.endsWith(".tgz")).map((f) => at(`out/${f}`))], { cwd: root, stdio: "inherit" });
cpSync(at("examples/node-ci"), dir, { recursive: true, filter: (f) => !/\/(dist|node_modules)$/.test(f) });
const run = (...a: string[]): { code: number | null; out: string } => { const r = spawnSync(process.execPath, a, { cwd: dir, env, encoding: "utf8" }); return { code: r.status, out: r.stdout + r.stderr }; };
const made = run("image.ts");
assert.equal(made.code, 0, made.out);

const FILE = "test/settings.test.js", digests = new Map<string, string>();
const replay = (file: string, seed: string | undefined, ...more: string[]): { code: number | null; out: string } => run("ci.ts", "--replay", file, ...(seed ? ["--seed", seed] : []), ...more);
let failing = "";

test("the project passes, and pauses find its flaky test", () => {
	const once = run("ci.ts");
	assert.equal(once.code, 0, once.out);
	assert.match(once.out, /3 runs, 3 passed, 0 failed/);
	const many = run("ci.ts", "--seeds", "24", FILE);
	assert.equal(many.code, 1, many.out);
	const [, seed, digest] = /--seed (\d+) --expect (\w+)/.exec(many.out)!;
	failing = seed!;
	digests.set(`${FILE} ${seed}`, digest!);
	assert.match(many.out, /saves by itself after a change/);
});
test("a failure can be made again, in other processes, watched or not, and another run is told from it", () => {
	const digest = digests.get(`${FILE} ${failing}`)!;
	for (const more of [[], [], ["--trace", "/tmp/settings"]]) {
		const r = replay(FILE, failing, "--expect", digest, ...more);
		assert.equal(r.code, 1, r.out);
		assert.match(r.out, /The same run, to the last byte/);
		if (more.length) assert.match(r.out, /renameat\(\/tmp\/settings-/);
	}
	const other = replay(FILE, `${failing}0`, "--expect", digest);
	assert.equal(other.code, 2, other.out);
	assert.match(other.out, /ANOTHER run/);
});
test("the same project makes the same dist/", () => {
	const index = (d: string): unknown => { const { disk, memory } = JSON.parse(readFileSync(join(dir, d, "index.json"), "utf8")); return [disk.id, memory.id]; };
	assert.equal(run("image.ts", "--out", "dist2").code, 0);
	assert.deepEqual(index("dist2"), index("dist"));
	rmSync(join(dir, "dist2"), { recursive: true });
});
const wanted = (): [string, string | undefined][] => [["test/duration.test.js", undefined], ["test/types.test.ts", undefined], [FILE, failing]];
const inNode = (file: string, seed: string | undefined): string => { const k = `${file} ${seed}`; if (!digests.has(k)) digests.set(k, /digest (\w+)/.exec(replay(file, seed).out)![1]!); return digests.get(k)!; };

test("the page's worker comes to the same states with only what a browser has", { skip: process.env.ESBUILD ? false : "NOT CHECKED: set ESBUILD to a folder in which esbuild is installed" }, async () => {
	if (!existsSync(join(dir, "node_modules"))) symlinkSync(join(process.env.ESBUILD!, "node_modules"), join(dir, "node_modules"));
	const { code, out } = run("page.ts");
	assert.equal(code, 0, out);
	const { worker, index, parts } = JSON.parse(/<script type="application\/json" id="data">(.*?)<\/script>/s.exec(readFileSync(join(dir, "node-ci.html"), "utf8"))![1]!) as { worker: string; index: unknown; parts: string[] };
	const bare = `import { parentPort } from "node:worker_threads"; const heard = []; globalThis.addEventListener = (_, f) => heard.push(f); globalThis.postMessage = (x) => parentPort.postMessage(x); parentPort.on("message", (data) => { for (const f of heard) f({ data }); });
for (const k of ["process", "Buffer", "global", "setImmediate", "clearImmediate", "require", "module"]) { const was = globalThis[k]; Object.defineProperty(globalThis, k, { get() { if (/^\\s*at .*node:/.test(new Error().stack.split("\\n")[2] ?? "")) return was; throw new Error("no browser has " + k); }, configurable: true }); }\n`;
	writeFileSync(join(root, "bare.mjs"), bare + Buffer.from(worker, "base64").toString("latin1"));
	const w = new Worker(join(root, "bare.mjs")), ask = (m: unknown): Promise<any> => new Promise((ok, no) => { w.once("message", ok); w.once("error", no); w.postMessage(m); });
	try {
		assert.equal((await ask({ load: { index, parts: parts.map((p) => new Uint8Array(Buffer.from(p, "base64"))) } })).files.length, 3);
		for (const [file, seed] of wanted()) assert.equal((await ask({ file, seed })).result?.digest, inNode(file, seed), `${file} ${seed}`);
	} finally { await w.terminate(); }
});
test("Durable Objects come to the same states", { skip: process.env.WRANGLER ? false : "NOT CHECKED: set WRANGLER to a folder in which wrangler is installed" }, async () => {
	const port = 8990 + (process.pid % 100), dev = spawn(process.execPath, [join(process.env.WRANGLER!, "node_modules/wrangler/bin/wrangler.js"), "dev", "--port", String(port), "--ip", "127.0.0.1"], { cwd: dir, env, detached: true });
	let log = "";
	for (const s of [dev.stdout, dev.stderr]) s.on("data", (b) => (log += b));
	const get = async (q: string): Promise<{ status: number; text: string }> => { const r = await fetch(`http://127.0.0.1:${port}/${q}`); return { status: r.status, text: await r.text() }; };
	try {
		for (let i = 0; ; i++) { try { await get("?file=none"); break; } catch (e) { if (i > 150) throw new Error(`no answer\n${log}`, { cause: e }); await new Promise((r) => setTimeout(r, 200)); } }
		const all = await get("");
		assert.equal(all.status, 200, all.text + log.slice(-2000));
		assert.match(all.text, /3 runs, 3 passed/);
		for (const [file, seed] of wanted()) { const r = await get(`?file=${file}${seed ? `&seed=${seed}` : ""}&expect=${inNode(file, seed)}`); assert.equal(r.status, seed ? 500 : 200); assert.match(r.text, /The same run/, r.text); }
		assert.match((await get(`?file=${FILE}&seed=${failing}&expect=0`)).text, /ANOTHER run/);
	} finally { process.kill(-dev.pid!); }
});

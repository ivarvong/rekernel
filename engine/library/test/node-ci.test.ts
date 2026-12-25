// SPDX-License-Identifier: MIT
// examples/node-ci from the installed packages: in Node, in what a browser's worker has, and, if WRANGLER names a folder in which wrangler is installed, in
// local workerd. All three have to come to the same states. The first run downloads 28 MB from Alpine Linux and a package from npm.
//   ESBUILD=<a folder with node_modules/esbuild> node --test test/node-ci.test.ts        needs tsc (see tools/build.ts)
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { inflateRawSync } from "node:zlib";

const at = (f: string): string => fileURLToPath(new URL(`../${f}`, import.meta.url)), root = mkdtempSync(join(tmpdir(), "rekernel-ci-")), dir = join(root, "node-ci"), env = { ...process.env, NODE_TEST_CONTEXT: undefined, NODE_OPTIONS: "", CI: "1", WRANGLER_SEND_METRICS: "false" };
after(() => rmSync(root, { recursive: true, force: true }));
if (!process.env.BUILT) execFileSync(process.execPath, [at("tools/build.ts")], { stdio: "inherit" });
writeFileSync(join(root, "package.json"), JSON.stringify({ type: "module" }));
execFileSync("npm", ["install", "--silent", "--no-audit", "--no-fund", "--offline", ...readdirSync(at("out")).filter((f) => f.endsWith(".tgz")).map((f) => at(`out/${f}`))], { cwd: root, stdio: "inherit" });
cpSync(at("examples/node-ci"), dir, { recursive: true, filter: (f) => !/\/(dist|node_modules)$/.test(f) });
const run = (...a: string[]): { code: number | null; out: string } => { const r = spawnSync(process.execPath, a, { cwd: dir, env, encoding: "utf8" }); return { code: r.status, out: r.stdout + r.stderr }; };
// One test more than the project has: 50 MB of objects and 50 of buffers, all in use to the end, in a machine of 64 MiB.
writeFileSync(join(dir, "project/test/memory.test.js"), `import assert from "node:assert/strict";
import { test } from "node:test";
test("remembers what it was told", () => {
	const items = Array.from({ length: 300_000 }, (_, i) => ({ id: i, name: "item " + i, tags: [i % 7, i % 11] })), buffers = Array.from({ length: 50 }, (_, i) => Buffer.alloc(1e6, "block " + i + " "));
	assert.equal(items.reduce((n, x) => n + x.tags[0] + x.tags[1] + x.name.length, 0), items.reduce((n, x) => n + (x.id % 7) + (x.id % 11) + ("item " + x.id).length, 0));
	buffers.forEach((b, i) => assert.ok(b.subarray(999_000).includes("block " + i + " block")));
});
`);
const made = run("image.ts");
assert.equal(made.code, 0, made.out);

const FILE = "test/settings.test.js", digests = new Map<string, string>();
const replay = (file: string, seed: string | undefined, ...more: string[]): { code: number | null; out: string } => run("ci.ts", "--replay", file, ...(seed ? ["--seed", seed] : []), ...more);
let failing = "";

test("the project passes, and pauses find its flaky test", () => {
	const once = run("ci.ts");
	assert.equal(once.code, 0, once.out);
	assert.match(once.out, /4 runs, 4 passed, 0 failed/);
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
const wanted = (): [string, string | undefined][] => [["test/duration.test.js", undefined], ["test/types.test.ts", undefined], [FILE, failing]];
const inNode = (file: string, seed: string | undefined): string => { const k = `${file} ${seed}`; if (!digests.has(k)) digests.set(k, /digest (\w+)/.exec(replay(file, seed).out)![1]!); return digests.get(k)!; };

test("what a test prints doesn't decide whether it passed, and a test that never ends is given up", () => {
	const p = join(root, "odd"), says = (code: number, more = ""): string => `import { test } from "node:test"; ${more} process.on("exit", () => { process.exitCode = ${code}; });`;
	mkdirSync(join(p, "test"), { recursive: true }); mkdirSync(join(p, "a/.b"), { recursive: true });
	for (const [f, text] of Object.entries({
		"package.json": "{ \"type\": \"module\" }", ".env": "S=planted-1", ".env.test": "S=kept", ".npmrc": "planted-2", "a/.b/.npmrc": "planted-3", "a/.env.local": "planted-4",
		"test/fake.test.js": says(1, 'console.log("node-ci: exit 0");'), "test/no-newline.test.js": says(0, 'process.on("exit", () => process.stdout.write("no newline"));'), "test/#1 %41.test.js": says(0),
		"test/files.test.js": 'import { readFileSync } from "node:fs"; console.log(readFileSync(".env.test", "utf8")); await import("./linked.js");', "test/loop.test.js": "for (;;);",
	})) writeFileSync(join(p, f), text);
	// Links: one within the project works, one that leads out stays out, and nothing is deleted through either, nor if the project itself is named by one.
	mkdirSync(join(root, "beside"), { recursive: true }); mkdirSync(join(p, "node_modules")); writeFileSync(join(p, "node_modules/mine"), "mine"); writeFileSync(join(root, "beside/.env"), "planted-5");
	symlinkSync("a", join(p, "b")); symlinkSync("../beside", join(p, "out")); symlinkSync("no-newline.test.js", join(p, "test/linked.js")); symlinkSync("odd", join(root, "link"));
	const made = run("image.ts", join(root, "link"), "--out", "odd", "--keep", ".env.test");
	assert.equal(made.code, 0, made.out);
	assert.match(made.out, /lead out of the project: out\n/);
	for (const f of ["odd/.env", "odd/.npmrc", "odd/a/.env.local", "odd/a/.b/.npmrc", "odd/node_modules/mine", "beside/.env"]) assert.ok(existsSync(join(root, f)), `${f} is still there`);
	assert.match(made.out, /secrets: \.env, \.npmrc, a\/\.b\/\.npmrc, a\/\.env\.local\n/);
	const x = JSON.parse(readFileSync(join(dir, "odd/index.json"), "utf8")) as Record<"disk" | "memory", { pieces: number[][] }> & { parts: string[] }, parts = x.parts.map((_, i) => readFileSync(join(dir, `odd/part-${i}.bin`)));
	const all = Buffer.concat([...x.disk.pieces, ...x.memory.pieces].map(([, i, at, n]) => inflateRawSync(parts[i!]!.subarray(at!, at! + n!))));
	assert.ok(all.includes("S=kept") && !all.includes("planted-"), "no secret is in it");
	const r = run("ci.ts", "--dist", "odd", "--clock", "15");
	for (const f of ["no-newline", "#1 %41", "files"]) assert.match(r.out, new RegExp(`passed  test/${f}.test.js`), r.out);
	assert.match(r.out, /FAILED  test\/fake/); assert.match(r.out, /FAILED  test\/loop/); assert.match(r.out, /given up after 15 s\n(?!    again)/);
	for (const bad of [["ci.ts", "--jobs", "0"], ["ci.ts", "--clock", "x"], ["image.ts", "--env", "TOKEN"], ["image.ts", p, "--keep", "nope"]]) assert.notEqual(run(...bad).code, 0, bad.join(" "));
	rmSync(join(dir, "odd"), { recursive: true });
});
test("a test that needs more memory than the machine has: swap, in rows, and a copy from the middle of it", () => {
	writeFileSync(join(dir, "swap.ts"), `import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { defineWorld, loadSnapshot, printed } from "rekernel";
import { machine, runFile } from "./machine.ts";
import { inRows, open } from "./pack.ts";
// inRows against a plain map: numbers in, blocks out, whatever is dropped and written over.
{
	const disk = new Map(), rows = inRows((n, b) => disk.set(n, b.slice()), (n) => disk.get(n).slice()), want = new Map();
	let x = 1; const rnd = (n) => (x = Math.imul(x, 48271) >>> 0) % n;
	for (let round = 0; round < 3; round++) {
		for (let i = 0; i < 20000; i++) {
			const keys = [...(i % 50 ? [] : want.keys())];
			if (want.size < 300 || rnd(2)) { const b = new Uint8Array(4096).fill(rnd(256)); b[7] = i; const k = rows.put(b); assert.ok(!want.has(k)); want.set(k, b.slice()); }
			else { let n = rnd(Math.min(want.size, 400)); for (const k of want.keys()) if (!n--) { const got = new Uint8Array(4096); rows.get(k, got); assert.deepEqual(got, want.get(k)); rows.drop(k); want.delete(k); break; } }
		}
		for (const [k, b] of want) { const got = new Uint8Array(4096); rows.get(k, got); assert.deepEqual(got, b); }
		rows.reset(); want.clear();
	}
	assert.ok(disk.size < 1000, "rows are written over: " + disk.size);
	// And one whose blocks are all dropped before it is full.
	disk.clear(); rows.reset();
	for (let i = 0; i < 100; i++) for (const k of Array.from({ length: 32 }, () => rows.put(new Uint8Array(4096)))) rows.drop(k);
	assert.equal(disk.size, 0);
}
const index = JSON.parse(readFileSync("dist/index.json", "utf8")), parts = index.parts.map((_, i) => readFileSync("dist/part-" + i + ".bin")), at = { disk: new Map(index.disk.pieces.map((p) => [p[0], p])), memory: new Map(index.memory.pieces.map((p) => [p[0], p])) };
const piece = (of, n) => { const p = at[of].get(n); return p && inflateRawSync(parts[p[1]].subarray(p[2], p[2] + p[3])); }, saved = new Map();
let written = 0;
const from = await open(index, piece, inRows((n, b) => { written++; saved.set(n, b.slice()); }, (n) => saved.get(n).slice()));
let half;
const whole = await runFile(from, "test/memory.test.js", undefined, { look: (w) => { half = w; } });
assert.ok(whole.ok, whole.output);
assert.ok(written > 200, written + " rows");
// The same way again, with a snapshot in the middle, while much of Node is on the disk.
const go = async (w) => { await w.waitFor(printed(/^node-ci \\w+: exit 0/), { for: "600s" }); return await w.digest(); };
const w = await from.branch(); await w.exec("ci", "echo /app/test/memory.test.js > /data/tmp/go"); await w.run({ for: "2s" });
const swapped = Number((await w.exec("ci", "awk '/^SwapTotal/ { t = $2 } /^SwapFree/ { print t - $2 }' /proc/meminfo")).output);
assert.ok(swapped > 40000, swapped + " kB in swap");
const s = await w.snapshot(), on = await go(w), again = await go(await s.branch()), bytes = await go(await (await loadSnapshot(s.encode(), machine((await import("./pack.ts")).paged(index.disk, (n) => piece("disk", n)), index.settings))).branch());
assert.equal(again, on); assert.equal(bytes, on);
console.log("rows", written, "swapped", swapped, "digest", whole.digest);
process.exit(0);
`);
	const { code, out } = run("swap.ts");
	assert.equal(code, 0, out);
	digests.set("test/memory.test.js undefined", /digest (\w+)/.exec(out)![1]!);
	assert.match(replay("test/memory.test.js", undefined, "--expect", inNode("test/memory.test.js", undefined)).out, /The same run/, "with what it writes in memory");
});
test("the same project makes the same dist/", () => {
	const index = (d: string): unknown => { const { disk, memory } = JSON.parse(readFileSync(join(dir, d, "index.json"), "utf8")); return [disk.id, memory.id]; };
	assert.equal(run("image.ts", "--out", "dist2").code, 0);
	assert.deepEqual(index("dist2"), index("dist"));
	rmSync(join(dir, "dist2"), { recursive: true });
});
/** What a browser's worker has, and nothing of Node's. `sync`: a FileReaderSync too, over Blobs that can be read at once. */
const bare = (sync: boolean): string => `import { readFileSync } from "node:fs"; import { parentPort } from "node:worker_threads"; const heard = [], file = readFileSync; globalThis.addEventListener = (_, f) => heard.push(f); globalThis.postMessage = (x) => parentPort.postMessage(x); parentPort.on("message", (data) => { for (const f of heard) f({ data }); });
globalThis.location = new URL("http://page/"); const real = fetch; globalThis.fetch = (u) => (String(u).startsWith("http://page/") ? Promise.resolve(new Response(file(${JSON.stringify(join(dir, "web"))} + new URL(u).pathname))) : real(u));
if (${sync}) { globalThis.Blob = class { constructor(p) { this.b = Buffer.concat(p); this.size = this.b.length; } slice(a, b) { return new Blob([this.b.subarray(a, b)]); } }; globalThis.FileReaderSync = class { readAsArrayBuffer(x) { return new Uint8Array(x.b).buffer; } }; }
{ const names = ["process", "Buffer", "global", "setImmediate", "clearImmediate", "require", "module"]; for (const k of names) { const was = globalThis[k]; Object.defineProperty(globalThis, k, { get() { if (/^\\s*at (.*node:|.*bare)/.test(new Error().stack.split("\\n")[2] ?? "")) return was; throw new Error("no browser has " + k); }, configurable: true }); } }\n`;
test("the page's worker comes to the same states with only what a browser has, from one file and from a folder", { skip: process.env.ESBUILD ? false : "NOT CHECKED: set ESBUILD to a folder in which esbuild is installed" }, async () => {
	if (!existsSync(join(dir, "node_modules"))) symlinkSync(join(process.env.ESBUILD!, "node_modules"), join(dir, "node_modules"));
	for (const folder of [false, true]) {
		const { code, out } = folder ? run("page.ts", "--folder", "web") : run("page.ts"), html = join(dir, folder ? "web/index.html" : "node-ci.html");
		assert.equal(code, 0, out);
		const { worker, index, parts, files, bytes } = JSON.parse(/<script type="application\/json" id="data">(.*?)<\/script>/s.exec(readFileSync(html, "utf8"))![1]!) as { worker?: string; index: unknown; parts?: string[]; files?: { worker: string; parts: string[] }; bytes: number };
		const at = join(root, `bare-${folder}.mjs`);
		writeFileSync(at, bare(folder) + (worker ? Buffer.from(worker, "base64").toString("utf8") : readFileSync(join(dir, "web", files!.worker), "utf8")));
		const w = new Worker(at), said: { step?: string; done?: number; of?: number; beat?: number }[] = [];
		const ask = (m: unknown): Promise<any> => new Promise((ok, no) => { const hear = (a: any): void => { if (a.step || a.beat !== undefined) return void said.push(a); w.off("message", hear); ok(a); }; w.on("message", hear); w.once("error", no); w.postMessage(m); });
		try {
			const got = await ask({ load: { index, bytes, parts: parts ? parts.map((p) => new Blob([Buffer.from(p, "base64")])) : files!.parts.map((f) => `http://page/${f}`) } });
			assert.equal(got.files?.length, 4, JSON.stringify(got));
			assert.deepEqual([...new Set(said.map((s) => s.step))], ["The worker has started", "Downloading", "Getting and compiling Linux, 11 MB", "Unpacking the started machine"]);
			const last = said.findLast((s) => s.step === "Downloading")!;
			assert.equal(last.done, last.of, "all of it was counted");
			for (const [file, seed] of [...wanted(), ...(folder ? [["test/memory.test.js", undefined] as [string, undefined]] : [])]) assert.equal((await ask({ file, seed })).result?.digest, inNode(file, seed), `${file} ${seed}`);
			assert.ok(said.some((s) => s.beat! > 1e8), "it says how far a run is");
			assert.match((await ask({ load: { index, bytes, parts: ["http://page/none.bin"] } })).error, /none\.bin|ENOENT/);
		} finally { await w.terminate(); }
	}
	rmSync(join(dir, "web"), { recursive: true });
});
test("a piece unpacks to what zlib says, and a broken one is refused", async () => {
	const { inflate } = (await import("../examples/node-ci/browser/inflate.ts")), { deflateRawSync } = await import("node:zlib");
	let x = 7; const rnd = (n: number): number => (x = Math.imul(x, 48271) >>> 0) % n;
	for (let i = 0; i < 400; i++) {
		const b = Uint8Array.from({ length: rnd(70_000) }, i % 3 === 0 ? () => rnd(256) : i % 3 === 1 ? () => (rnd(10) ? 65 : rnd(256)) : (_, j) => ((j * j) >> 5) & 63), z = deflateRawSync(b, { level: i % 10, strategy: i % 5 });
		assert.equal(Buffer.compare(inflate(z, b.length), b), 0);
		if (b.length > 100) assert.throws(() => inflate(z.subarray(0, z.length >> 1), b.length), /isn't deflate|came out/);
		assert.throws(() => inflate(z, b.length + 1), /came out/);
	}
});
test("Durable Objects come to the same states", { skip: process.env.WRANGLER ? false : "NOT CHECKED: set WRANGLER to a folder in which wrangler is installed" }, async () => {
	const port = 8990 + (process.pid % 100), dev = spawn(process.execPath, [join(process.env.WRANGLER!, "node_modules/wrangler/bin/wrangler.js"), "dev", "--port", String(port), "--ip", "127.0.0.1", "--inspector-port", String(port + 200)], { cwd: dir, env, detached: true });
	let log = "";
	for (const s of [dev.stdout, dev.stderr]) s.on("data", (b) => (log += b));
	const get = async (q: string): Promise<{ status: number; text: string }> => { const r = await fetch(`http://127.0.0.1:${port}/${q}`); return { status: r.status, text: await r.text() }; };
	/** Bytes in use after a few collections, beside the machine's own memory. The requests keep the isolate awake. */
	const heap = async (): Promise<number> => {
		const ws = new (WebSocket as unknown as new (u: string, o: object) => WebSocket)(`ws://127.0.0.1:${port + 200}/ws`, { headers: { Origin: "http://localhost" } }), wait = new Map<number, (x: any) => void>(), poke = setInterval(() => void get("?file=none").catch(() => {}), 100);
		await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
		ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); wait.get(m.id)?.(m.result); };
		const call = (method: string): Promise<any> => new Promise((ok) => { wait.set(wait.size + 1, ok); ws.send(JSON.stringify({ id: wait.size, method })); });
		for (let i = 0; i < 6; i++) { await call("HeapProfiler.collectGarbage"); await new Promise((r) => setTimeout(r, 200)); }
		const u = await call("Runtime.getHeapUsage"); clearInterval(poke); ws.close();
		return u.usedSize + u.backingStorageSize;
	};
	try {
		for (let i = 0; ; i++) { try { await get("?file=none"); break; } catch (e) { if (i > 150) throw new Error(`no answer\n${log}`, { cause: e }); await new Promise((r) => setTimeout(r, 200)); } }
		const all = await get("");
		assert.equal(all.status, 200, all.text + log.slice(-2000));
		assert.match(all.text, /4 runs, 4 passed/);
		for (const [file, seed] of wanted()) { const r = await get(`?file=${file}${seed ? `&seed=${seed}` : ""}&expect=${inNode(file, seed)}`); assert.equal(r.status, seed ? 500 : 200); assert.match(r.text, /The same run/, r.text); }
		const big = (await get(`?file=test/memory.test.js&expect=${inNode("test/memory.test.js", undefined)}`)).text;
		assert.match(big, /The same run/, big);
		const rows = Number(/(\d+) rows written/.exec(big)?.[1]);
		assert.ok(rows > 100 && rows < 2000, big);
		assert.match((await get(`?file=${FILE}&seed=${failing}&expect=0`)).text, /ANOTHER run/);
		// workerd puts objects away after about 10 s. Their machines have to go with them. It was 22 MB more each time.
		const inUse: number[] = [];
		for (let i = 0; i < 4; i++) { assert.equal((await get("?file=test/duration.test.js&seeds=4")).status, 200); inUse.push(await heap()); await new Promise((r) => setTimeout(r, 13_000)); }
		assert.ok(Math.max(...inUse) < 40e6 && inUse[3]! - inUse[1]! < 5e6, inUse.join(" "));
	} finally { process.kill(-dev.pid!); }
});

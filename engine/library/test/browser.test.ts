// SPDX-License-Identifier: MIT
// The browser example, as far as Node can tell. The packages are installed, the example's own server serves them, and its worker is loaded from there by
// HTTP into a thread that has lost everything a browser hasn't: no process, no Buffer, no require, no node: modules. The engine is V8, as in Chrome.
// That isn't a browser, and it says nothing about Firefox or Safari.    needs tsc (see tools/build.ts)
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { boot } from "../src/node.ts";

const at = (f: string): string => fileURLToPath(new URL(`../${f}`, import.meta.url)), dir = mkdtempSync(join(tmpdir(), "rekernel-browser-"));
// In a folder of its own, so that tests can run side by side. BUILT=<folder> takes packages that are there already.
const packages = process.env.BUILT ?? mkdtempSync(join(tmpdir(), "rekernel-packages-"));
if (!process.env.BUILT) execFileSync(process.execPath, [at("tools/build.ts"), packages], { stdio: "inherit" });
writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
execFileSync("npm", ["install", "--silent", "--no-audit", "--no-fund", "--offline", ...readdirSync(packages).filter((f) => f.endsWith(".tgz")).map((f) => join(packages, f))], { cwd: dir, stdio: "inherit" });
cpSync(at("examples/browser"), dir, { recursive: true });
const port = 8900 + (process.pid % 90), base = `http://127.0.0.1:${port}`, server = spawn(process.execPath, ["serve.ts", String(port)], { cwd: dir, stdio: ["ignore", "pipe", "inherit"] });
after(() => { server.kill(); });
await new Promise<void>((ok, no) => { server.stdout.once("data", () => ok()); server.once("exit", (c) => no(new Error(`the server ended with ${c}`))); });

/** Everything that the worker imports, by address. */
const sources: Record<string, string> = {};
async function crawl(u: string): Promise<void> {
	if (sources[u] !== undefined) return;
	const r = await fetch(u);
	assert.equal(r.status, 200, u);
	assert.equal(r.headers.get("content-type"), "text/javascript", u);
	sources[u] = await r.text();
	const code = sources[u].replace(/^\s*(\/\/|\*|\/\*).*$/gm, "");
	for (const [, x] of code.matchAll(/\b(?:from |import ?\(?)"([^"]+)"/g)) { assert.match(x!, /^[./]/, `${u} imports ${x}, which no browser knows`); await crawl(new URL(x!, u).href); }
}
await crawl(`${base}/worker.ts`);

const bare = `
import { registerHooks } from "node:module";
import { parentPort, workerData } from "node:worker_threads";
const { sources, entry } = workerData;
registerHooks({
	resolve: (s, c, next) => (sources[s] !== undefined ? { url: s, shortCircuit: true } : c.parentURL && sources[c.parentURL] !== undefined ? { url: new URL(s, c.parentURL).href, shortCircuit: true } : next(s, c)),
	load: (u, c, next) => { if (sources[u] === undefined) return next(u, c); return { format: "module", source: sources[u], shortCircuit: true }; },
});
const heard = [];
globalThis.addEventListener = (_, f) => heard.push(f);
globalThis.postMessage = (x) => parentPort.postMessage(x);
parentPort.on("message", (data) => { for (const f of heard) f({ data }); });
for (const k of ["process", "Buffer", "global", "setImmediate", "clearImmediate", "require", "module"]) {
	// Node's own fetch() asks for some of them. Whoever else does is told no.
	const was = globalThis[k];
	Object.defineProperty(globalThis, k, { get() { if (/^\\s*at .*node:/.test(new Error().stack.split("\\n")[2] ?? "")) return was; throw new Error("no browser has " + k); }, configurable: true });
}
await import(entry);
parentPort.postMessage("ready");
`;
type Said = "ready" | { line: string } | { output: string; events: string[]; same: boolean; digest: string; took: Record<string, number> } | { error: string };
const thread = new Worker(new URL(`data:text/javascript,${encodeURIComponent(bare)}`), { workerData: { sources, entry: `${base}/worker.ts` } });
after(() => thread.terminate());
const answer = (): Promise<Exclude<Said, "ready" | { line: string }> | "ready"> => new Promise((ok, no) => {
	const f = (m: Said): void => { if (typeof m === "object" && "line" in m) return; thread.off("message", f); ok(m as never); };
	thread.on("message", f); thread.once("error", no);
});
const ready = await answer();
const ask = async (command: string, seed = "1", files: Record<string, Uint8Array> = {}): Promise<Extract<Said, { output: string }>> => {
	const a = answer();
	thread.postMessage({ command, seed, files });
	const m = await a;
	assert.ok(typeof m === "object" && "output" in m, JSON.stringify(m));
	return m as never;
};

test("the page has what it asks for, and the server gives nothing else", async () => {
	assert.equal(ready, "ready");
	const page = await (await fetch(base)).text();
	assert.match(page, /new Worker\(new URL\("worker\.ts"/);
	for (const f of ["package.json", "serve.ts/../../etc/passwd", "node_modules/rekernel/package.json", "%2e%2e/%2e%2e/etc/passwd"]) assert.notEqual((await fetch(`${base}/${f}`)).status, 200, f);
	assert.ok(Object.keys(sources).length > 10);
	assert.ok(!Object.keys(sources).some((u) => /explore|node\.js|command/.test(u)), "the browser loads nothing that is for Node");
});
test("a command runs with only what a browser has, a replay ends in the same state, and that state is the one in Node", async () => {
	const command = "uname -a; head -c 4 /dev/urandom | od -An -tx1; sleep 3600; date";
	const one = await ask(command), two = await ask(command, "2");
	console.log(JSON.stringify(one.took));
	assert.ok(one.same && two.same);
	assert.notEqual(one.digest, two.digest);
	assert.match(one.output, /^Linux .* aarch64/);
	assert.ok(one.events.some((e) => e.includes("/dev/urandom")));
	await using w = await boot({ machines: { m: { files: {} } }, seed: "1" });
	await w.exec("m", "true");
	assert.equal((await w.exec("m", command, { for: "24h" })).output, one.output);
	assert.equal(await w.digest(), one.digest);
});
test("a program of the reader's own", async () => {
	const { output, same } = await ask("kv /tmp/log & sleep 1; wget -q -O - --post-data hello http://127.0.0.1:8080/a; echo; wget -q -O - http://127.0.0.1:8080/a", "1", { "/bin/kv": new Uint8Array(readFileSync(at("examples/kv/kv"))) });
	assert.match(output, /hello/);
	assert.ok(same);
});

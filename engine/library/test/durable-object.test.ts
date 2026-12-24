// SPDX-License-Identifier: MIT
// The Durable Object example under `wrangler dev`, from the installed packages. The same machine in Node has to come to the same state.
//   WRANGLER=<a folder with node_modules/wrangler> node --test test/durable-object.test.ts        needs tsc (see tools/build.ts)
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { boot, loadSnapshot, printed } from "../src/node.ts";

const at = (f: string): string => fileURLToPath(new URL(`../${f}`, import.meta.url)), wrangler = process.env.WRANGLER;
if (!wrangler) throw new Error("NOT CHECKED: set WRANGLER to a folder in which wrangler is installed");
const dir = mkdtempSync(join(tmpdir(), "rekernel-do-")), env = { ...process.env, NODE_TEST_CONTEXT: undefined, NODE_OPTIONS: "", CI: "1", WRANGLER_SEND_METRICS: "false" };
// In a folder of its own, so that tests can run side by side. BUILT=<folder> takes packages that are there already.
const packages = process.env.BUILT ?? mkdtempSync(join(tmpdir(), "rekernel-packages-"));
if (!process.env.BUILT) execFileSync(process.execPath, [at("tools/build.ts"), packages], { stdio: "inherit" });
writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
execFileSync("npm", ["install", "--silent", "--no-audit", "--no-fund", "--offline", ...readdirSync(packages).filter((f) => f.endsWith(".tgz")).map((f) => join(packages, f))], { cwd: dir, stdio: "inherit" });
cpSync(at("examples/durable-object"), dir, { recursive: true });
const port = 8790 + (process.pid % 100), dev = spawn(process.execPath, [join(wrangler, "node_modules/wrangler/bin/wrangler.js"), "dev", "--port", String(port), "--ip", "127.0.0.1"], { cwd: dir, env, detached: true });
let log = "";
for (const s of [dev.stdout, dev.stderr]) s.on("data", (b) => (log += b));
after(() => { try { process.kill(-dev.pid!); } catch { /* it has ended */ } });

interface Rolled { seed: string; rolled: string; calls: number; digest: string }
const get = async (seed: string): Promise<Rolled> => { const r = await fetch(`http://127.0.0.1:${port}/?seed=${seed}`); assert.equal(r.status, 200, `${await r.clone().text()}\n${log.slice(-2000)}`); return (await r.json()) as Rolled; };

test("each seed has dice of its own, a seed asked twice gives the same state, and Node comes to that state too", async () => {
	for (let i = 0; ; i++) { try { await fetch(`http://127.0.0.1:${port}/?seed=0`); break; } catch (e) { if (i > 150) throw new Error(`no answer\n${log}`, { cause: e }); await new Promise((r) => setTimeout(r, 200)); } }
	const spec = { machines: { dice: { memory: 48, files: { "/bin/roll": "od -An -N1 -tu1 /dev/urandom | awk '{ print 1 + $1 % 6 }'" }, run: "echo ready" } } };
	const w = await boot(spec);
	await w.waitFor(printed("ready"));
	const ready = await loadSnapshot((await w.snapshot()).encode(), spec), took: number[] = [], rolls = new Set<string>();
	for (const seed of ["1", "2", "3", "4", "5", "6"]) {
		const t = performance.now(), a = await get(seed);
		took.push(performance.now() - t);
		assert.deepEqual(await get(seed), a);
		await using b = await ready.branch({ seed });
		assert.equal((await b.exec("dice", "roll; roll; roll")).output.trim().split("\n").join(" "), a.rolled);
		assert.equal(await b.digest(), a.digest, "the same state in Node and in workerd");
		rolls.add(a.rolled);
	}
	assert.ok(rolls.size > 3);
	console.log(`a request took ${took.map((x) => x.toFixed(0)).join(", ")} ms`);
});

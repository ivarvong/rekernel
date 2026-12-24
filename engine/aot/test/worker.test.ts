// SPDX-License-Identifier: MIT
// The story of story.ts in a Worker, from the installed packages: it has to end in the state in which it ends in Node.
//   WRANGLER=<a folder with node_modules/wrangler> node --test test/worker.test.ts        needs tsc (see library/tools/build.ts)
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { boot } from "../../library/src/node.ts";
import { state, story, tell } from "./help.ts";

const at = (f: string): string => fileURLToPath(new URL(f, import.meta.url)), wrangler = process.env.WRANGLER, library = at("../../library/");
if (!wrangler) throw new Error("NOT CHECKED: set WRANGLER to a folder in which wrangler is installed");
const dir = mkdtempSync(join(tmpdir(), "rekernel-aot-")), env = { ...process.env, NODE_TEST_CONTEXT: undefined, NODE_OPTIONS: "", CI: "1", WRANGLER_SEND_METRICS: "false" };
// In a folder of its own, so that tests can run side by side. BUILT=<folder> takes packages that are there already.
const packages = process.env.BUILT ?? mkdtempSync(join(tmpdir(), "rekernel-packages-"));
if (!process.env.BUILT) execFileSync(process.execPath, [`${library}tools/build.ts`, packages], { stdio: "inherit" });
writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
execFileSync("npm", ["install", "--silent", "--no-audit", "--no-fund", "--offline", ...readdirSync(packages).filter((f) => f.endsWith(".tgz")).map((f) => join(packages, f))], { cwd: dir, stdio: "inherit" });
for (const p of ["t", "jq"]) execFileSync("npx", ["--no-install", "rekernel", "prepare", at(`guest/${p}.wasm`), `${p}.wasm`], { cwd: dir, env, stdio: "inherit" });
writeFileSync(join(dir, "story.ts"), readFileSync(at("story.ts"), "utf8").replace("../../library/src/node.ts", "rekernel"));
cpSync(at("worker.ts"), join(dir, "worker.ts"));
writeFileSync(join(dir, "wrangler.jsonc"), JSON.stringify({ name: "rekernel-aot", main: "worker.ts", compatibility_date: "2026-12-01" }));
const port = 8900 + (process.pid % 90), dev = spawn(process.execPath, [join(wrangler, "node_modules/wrangler/bin/wrangler.js"), "dev", "--port", String(port), "--ip", "127.0.0.1"], { cwd: dir, env, detached: true });
let log = "";
for (const s of [dev.stdout, dev.stderr]) s.on("data", (b) => (log += b));
after(() => { try { process.kill(-dev.pid!); } catch { /* it has ended */ } });

test("the story ends in a Worker as it does in Node", async () => {
	for (let i = 0; ; i++) { try { await fetch(`http://127.0.0.1:${port}/nothing`); break; } catch (e) { if (i > 150) throw new Error(`no answer\n${log}`, { cause: e }); await new Promise((r) => setTimeout(r, 200)); } }
	for (const seed of [7, 8, 9]) {
		const r = await fetch(`http://127.0.0.1:${port}/?seed=${seed}`), got = await r.text();
		assert.equal(r.status, 200, `${got}\n${log.slice(-2000)}`);
		assert.equal(got, await state(await tell(await boot({ ...story(), seed }))));
	}
});

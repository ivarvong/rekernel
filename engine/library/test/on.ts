// SPDX-License-Identifier: MIT
// The library's tests on another kernel: node test/on.ts KERNEL [file ...]
// The tests were written for rekernel's own Linux, and some ask for what only that one has. Which ones, and why, is in known.ts, a line for each. This fails if a
// test fails that isn't there, and also if one that is there passes: the list says what is true today, not what was hoped for.
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadKernel } from "../src/node.ts";
import { ELSEWHERE, KNOWN, NOT_FREEBSD } from "./known.ts";

const [folder, ...only] = process.argv.slice(2), here = fileURLToPath(new URL(".", import.meta.url)), logs = process.env.LOGS;
const kernel = await loadKernel(folder!), known = KNOWN[kernel.os === "linux" && !kernel.whole ? "own" : kernel.os] ?? {};
const files = only.length ? only : readdirSync(here).flatMap((f) => (f.endsWith(".test.ts") && !(f.slice(0, -8) in ELSEWHERE) && !(kernel.os === "freebsd" && f.slice(0, -8) in NOT_FREEBSD) ? [f.slice(0, -8)] : [])), next = files[Symbol.iterator](), wrong: string[] = [];
let passed = 0, listed = 0;
if (logs) mkdirSync(logs, { recursive: true });
await Promise.all(Array.from({ length: Number(process.env.PARALLEL ?? 3) }, async () => {
	for (const file of next) {
		const out = await new Promise<string>((ok) => { let s = ""; const p = spawn(process.execPath, ["--test-reporter=tap", `${here}${file}.test.ts`], { env: { ...process.env, REKERNEL_KERNEL: folder, NODE_TEST_CONTEXT: undefined } }); for (const o of [p.stdout, p.stderr]) o.setEncoding("utf8").on("data", (b) => (s += b)); p.on("close", (c) => ok(`${s}\n# exit ${c}\n`)); });
		if (logs) writeFileSync(`${logs}/${file}.tap`, out);
		// A test inside another one is indented. A group fails if a test in it does, and says nothing more.
		const all = [...out.matchAll(/^ *(not ok|ok) \d+ - (.*?)(?: # (SKIP|TODO).*)?$(?=\n *---\n(?: *[^\n]*\n)*? *type: '(\w+)'|)/gm)].filter((m) => m[4] !== "suite" && m[3] !== "SKIP").map((m) => ({ ok: m[1] === "ok", name: m[2]!.replaceAll("\\#", "#") }));
		const mine = Object.keys(known).filter((k) => k.startsWith(`${file}: `)).map((k) => k.slice(file.length + 2)), bad: string[] = [];
		if (!all.length) bad.push("no test ran");
		for (const t of all) {
			const k = mine.find((k) => t.name === k || (k.endsWith("*") && t.name.startsWith(k.slice(0, -1))));
			if (t.ok && k && !k.endsWith("*")) bad.push(`it passes, and known.ts says that it can't: ${t.name}`); else if (!t.ok && !k) bad.push(`failed: ${t.name}`); else if (t.ok) passed++; else listed++;
		}
		for (const k of mine) if (!all.some((t) => t.name === k || (k.endsWith("*") && t.name.startsWith(k.slice(0, -1))))) bad.push(`known.ts has a test that doesn't exist: ${k}`);
		wrong.push(...bad.map((b) => `${file}: ${b}`));
		console.log(`${bad.length ? "WRONG" : "ok   "} ${file}: ${all.filter((t) => t.ok).length} pass, ${all.filter((t) => !t.ok).length} don't${bad.map((b) => `\n      ${b}`).join("")}`);
	}
}));
console.log(`${kernel.name ?? "rekernel's own Linux"}: ${passed} tests pass, ${listed} ask for what it doesn't have, ${wrong.length} surprises`);
process.exitCode = wrong.length ? 1 : 0;

// SPDX-License-Identifier: MIT
// Do README.md's commands work for somebody who has just cloned this? They run in a fresh copy of what git has, with the kernel and the test programs
// of this folder (KERNEL.md, guest/build.sh). What they print must be what the page says.    page.ts [quick]     quick: without the tests that the page names
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL("..", import.meta.url)), top = fileURLToPath(new URL("../../..", import.meta.url)), dir = mkdtempSync(join(tmpdir(), "rekernel-page-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
for (const f of new Set(execFileSync("git", ["-C", top, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "engine", "docs"], { encoding: "utf8", maxBuffer: 1e8 }).split("\0"))) {
	if (!f) continue;
	mkdirSync(dirname(join(dir, f)), { recursive: true });
	cpSync(join(top, f), join(dir, f), { force: true });
}
const trace = join(dir, "engine/trace/");
for (const d of [".cache", "guest/build"]) cpSync(here + d, trace + d, { recursive: true });

let bad = 0;
const run = (command: string): string => {
	const r = spawnSync("bash", ["-c", command], { cwd: trace, encoding: "utf8", maxBuffer: 1e8 });
	const ok = r.status === 0;
	if (!ok) { bad++; console.log(`FAILED  ${command}: exit ${r.status}\n${(r.stderr || r.stdout).split("\n").slice(0, 12).join("\n")}`); }
	return r.stdout;
};
/** Every line of the page, in this order. The page may leave lines out. */
const same = (command: string, said: string, page: string[]): void => {
	const lines = said.split("\n").map((l) => l.trim());
	let at = 0, missing: string | undefined;
	for (const p of page) { const i = lines.indexOf(p.trim(), at); if (i < 0) { missing = p; break; } at = i + 1; }
	if (missing === undefined) console.log(`ok      ${command}`); else { bad++; console.log(`FAILED  ${command}: it doesn't print\n        ${missing}`); }
};
const page = readFileSync(`${here}README.md`, "utf8"), blocks = [...page.matchAll(/^```(\w+)\n([\s\S]*?)^```/gm)].map((m) => [m[1]!, m[2]!] as const);

const sh = blocks.find(([, b]) => b.startsWith("bash setup.sh")), ts = blocks.find(([l]) => l === "ts"), shown = blocks.filter(([, b]) => b.startsWith("$ node "));
if (!sh || !ts || shown.length < 2) throw new Error("README.md no longer has the blocks that this looks for");
for (const line of sh[1].trim().split("\n")) {
	const command = line.replace(/\s+#.*/, "").replace("./hello", "guest/build/branches").replace('"1 200"', '"7 200"');
	const said = run(command);
	same(command, said, command.startsWith("bash") ? [] : [said.split("\n").find((l) => l.includes("prog+0x")) ?? "prog+0x…"]);
}
for (const [, b] of shown) { const [first, ...rest] = b.trimEnd().split("\n"), command = first!.slice(2); same(command, run(command), rest); }
writeFileSync(`${trace}example.ts`, ts[1]);
same("the example in TypeScript", run("node example.ts"), [...ts[1].matchAll(/\/\/ (busybox\+0x.*)$/gm)].map((m) => m[1]!));
if (!process.argv.includes("quick")) for (const t of ["hidden", "still", "faults"]) { run(`node test/${t}.ts seeds=1`); console.log(`ran     test/${t}.ts`); }
console.log(bad ? `FAILED: ${bad}` : "OK: the page's commands work in a fresh copy");
process.exitCode = bad ? 1 : 0;

// SPDX-License-Identifier: MIT
// How much do the tests notice? Each entry of mutants.json is one mistake in the host, planted in a copy of this folder; the tests then run on the
// copy until one fails. Most were written to get past the tests, and the rest are faults that the host once had. "Not noticed" is a result.
//   mutants.ts [only=<name>,<name>] [jobs=4] [full]     check: only that every entry still fits the source
//   Without `full`: edges.ts and state.ts; for a mistake in workerd/ only, the two tests that run there (WORKERD=<path>). With `full`, all of these, stops and replay.
//   A hint in mutants.json names the row that noticed it last time. It is tried first, and only saves time.
import { fileURLToPath } from "node:url";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { arg, has } from "../bin/mesh.ts";

const root = fileURLToPath(new URL("..", import.meta.url)), all: Record<string, [what: string, edits: [file: string, from: string, to: string][], hint?: [test: string, row: string]]> = JSON.parse(readFileSync(new URL("mutants.json", import.meta.url), "utf8"));
const names = Object.keys(all).filter((n) => !arg("only") || arg("only").split(",").includes(n)), source = new Map<string, string>();
const read = (f: string): string => { let s = source.get(f); if (s === undefined) source.set(f, (s = readFileSync(root + f, "utf8"))); return s; };
const unfit = names.filter((n) => all[n]![1].some(([f, from]) => read(f).split(from).length !== 2));
if (unfit.length || !names.length) { console.log(`FAILED: ${unfit.length ? `the source has moved on from ${unfit.join(", ")}` : "no such mutant"}`); process.exit(1); }
if (has("check")) { console.log(`OK: ${names.length} mutants fit the source`); process.exit(0); }

type Test = [name: string, args: string[], env?: Record<string, string>];
const quick: Test[] = [["edges", ["test/edges.ts", "bail"]], ["state", ["test/state.ts", "bail"]]];
const slow: Test[] = [["stops", ["test/stops.ts", "seeds=1-2"]], ["replay", ["test/replay.ts", "seeds=1-2"]], ["compare", ["workerd/compare.ts", "matrix"], { SEEDS: "1" }], ["world", ["workerd/world.ts", "seeds=1-2"]]];
const tmp = mkdtempSync(`${tmpdir()}/mutants-`);
symlinkSync(`${root}../aot`, `${tmp}/aot`); // src/ imports from there
process.on("exit", () => rmSync(tmp, { recursive: true, force: true }));
const plant = (n: string, edits: [string, string, string][]): string => {
	const dir = `${tmp}/${n}/`;
	for (const d of ["src", "bin", "test", "workerd", "wasm"]) cpSync(root + d, dir + d, { recursive: true });
	cpSync(`${root}guest`, `${dir}guest`, { recursive: true, filter: (f) => !f.startsWith(`${root}guest/build`) });
	symlinkSync(`${root}guest/build`, `${dir}guest/build`);
	mkdirSync(`${dir}.cache`);
	for (const k of ["unkernel-exact.wasm", "kernel.wasm"]) symlinkSync(`${root}.cache/${k}`, `${dir}.cache/${k}`);
	for (const [f, from, to] of edits) writeFileSync(dir + f, readFileSync(dir + f, "utf8").split(from).join(to));
	return dir;
};
/** null: it passed. Otherwise the first complaint. */
const run = (dir: string, [, args, env]: Test): Promise<string | null> => new Promise((ok) => {
	let out = "", late = false;
	const p = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", ...args], { cwd: dir, env: { ...process.env, ...env }, detached: true });
	const t = setTimeout(() => { late = true; try { process.kill(-p.pid!, "SIGKILL"); } catch { /* over */ } }, 400_000);
	for (const s of [p.stdout, p.stderr]) s.on("data", (b) => (out += b));
	p.on("close", (code) => { clearTimeout(t); ok(late ? "never ended" : code === 0 ? null : (/^.*(FAILED|FAIL |NO  |MISSED|DIFFERENT|Error).*$/m.exec(out)?.[0] ?? `exit ${code}`).replace(/\s+/g, " ").slice(0, 200)); });
});
const testsFor = (edits: [string, string, string][], hint?: [string, string]): Test[] => {
	const all = edits.length && edits.every(([f]) => f.startsWith("workerd/")) ? slow.slice(2) : has("full") ? [...quick, ...slow] : quick, first = quick.find(([n]) => n === hint?.[0]);
	return first ? [[first[0], [...first[1], `only=${hint![1]}`]], ...all] : all;
};
const missed: string[] = [], todo = ["(nothing planted)", ...names];
let clean = true;
await Promise.all(Array.from({ length: +arg("jobs", "4") }, async () => {
	for (let n; (n = todo.shift()); ) {
		const [what, edits, hint] = all[n] ?? ["", []], dir = plant(edits.length ? n : "null", edits);
		let by = "", why: string | null = null;
		// A hint can name a row that isn't there any more. That fails without having tested anything, so it doesn't count.
		// With nothing planted, all tests that the others count on have to pass, also those that need workerd.
		for (const t of edits.length ? testsFor(edits, hint) : [...quick, ...(names.some((m) => all[m]![1].every(([f]) => f.startsWith("workerd/"))) ? slow.slice(2) : [])]) if ((why = await run(dir, t)) === "FAILED: no such row") { console.log(`${n}: its hint names no row`); why = null; } else if (why !== null) { by = t[0]; break; }
		if (!edits.length) clean = why === null; else if (why === null) missed.push(n);
		console.log(`${n.padEnd(28)} ${(by || "not noticed").padEnd(12)} ${what}${why ? `\n${" ".repeat(42)}${why}` : ""}`);
		rmSync(dir, { recursive: true, force: true });
	}
}));
console.log(`${names.length - missed.length}/${names.length} noticed${missed.length ? `; not ${missed.sort().join(", ")}` : ""}${clean ? "" : "; FAILED: the tests fail with nothing planted"}`);
process.exit(clean ? 0 : 1);

// SPDX-License-Identifier: MIT
// README.md, and the example on the front page, as a reader meets them: the packages are built and installed into an empty folder, its files are written there, its commands are run, and what
// they print must be what it says. `node test/readme.test.ts write` puts in what they print, where that differs. Needs tsc (see tools/build.ts), and UBUNTU=<the archive that the front page downloads> for two of the examples.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const at = (f: string): string => fileURLToPath(new URL(`../${f}`, import.meta.url)), write = process.argv[2] === "write";
const dir = mkdtempSync(join(tmpdir(), "rekernel-readme-"));
// In a folder of its own, so that tests can run side by side. BUILT=<folder> takes packages that are there already.
const packages = process.env.BUILT ?? mkdtempSync(join(tmpdir(), "rekernel-packages-"));
if (!process.env.BUILT) execFileSync(process.execPath, [at("tools/build.ts"), packages], { stdio: "inherit" });
const env: NodeJS.ProcessEnv = { ...process.env, NODE_TEST_CONTEXT: undefined, REKERNEL_KERNEL: undefined };
writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
execFileSync("npm", ["install", "--silent", "--no-audit", "--no-fund", "--offline", ...readdirSync(packages).filter((f) => f.endsWith(".tgz")).map((f) => join(packages, f))], { cwd: dir, env, stdio: "inherit" });

if (process.env.UBUNTU) copyFileSync(process.env.UBUNTU, join(dir, "ubuntu.tar.gz"));

const plain = (s: string): string => s.replace(/in [\d.]+ s\b( on \d+ threads?)?/g, "in N s").trimEnd();
for (const page of ["README.md", "../../README.md"]) {
	let readme = readFileSync(at(page), "utf8"), out: string[] | null = null;
	for (const [whole, lang, body] of [...readme.matchAll(/```(\w+)\n(.*?)```/gs)]) {
		const file = /^\/\/ (\S+\.ts)\n/.exec(body!)?.[1];
		if (lang === "ts" && file) writeFileSync(join(dir, file), body!);
		if (lang === "sh") {
			const command = body!.trim(), args = command.split(" ");
			if (!/^(node|npx rekernel) /.test(command)) continue;
			if (!process.env.UBUNTU && existsSync(join(dir, args[1]!)) && readFileSync(join(dir, args[1]!), "utf8").includes("ubuntu.tar.gz")) { test(command, { skip: "NOT CHECKED: set UBUNTU to the archive" }, () => {}); continue; }
			const r = spawnSync(args[0]!, args.slice(1), { cwd: dir, env, encoding: "utf8" });
			// On a busy computer it says how far it is.
			const said = r.stderr.replace(/^\d+ of \d+ runs done.*$/gm, "").trim();
			if (said) assert.fail(`${command}: ${said}`);
			// Threads finish in any order.
			const lines = r.stdout.trimEnd().split("\n"), bad = lines.filter((l) => / explore /.test(command) && /^(failed|inconclusive) /.test(l)).sort((a, b) => Number(/seed (\d+)/.exec(a)![1]) - Number(/seed (\d+)/.exec(b)![1]));
			out = [...bad, ...lines.filter((l) => !bad.includes(l))];
		}
		if (lang === "text" && out) {
			const printed = out;
			out = null;
			const says = body!.trimEnd().split("\n").map(plain), prints = printed.map(plain);
			// With "..." for what is left out, each line has to be there. Without, all has to be the same.
			const wrong = says.includes("...") ? says.find((l) => l !== "..." && l && !prints.includes(l)) : says.join("\n") === prints.join("\n") ? undefined : says.join("\n");
			if (write && (wrong || !body!.trim())) readme = readme.replace(whole!, () => `\`\`\`text\n${printed.join("\n")}\n\`\`\``);
			else if (!write) test(printed[0]!, () => assert.equal(wrong, undefined, `${page} says:\n${wrong}\nIt prints:\n${printed.join("\n")}`));
		}
	}
	if (write) writeFileSync(at(page), readme);
}
if (!write) for (const [name, o] of Object.entries({
	"NodeNext": { module: "nodenext", lib: ["es2024", "esnext.disposable"] }, "a bundler": { module: "esnext", moduleResolution: "bundler", lib: ["es2024", "esnext.disposable"] },
	"a Worker": { module: "esnext", moduleResolution: "bundler", customConditions: ["workerd"], lib: ["es2024", "esnext.disposable"] }, "a browser's types": { module: "esnext", moduleResolution: "bundler", lib: ["es2024", "esnext.disposable", "dom"] },
})) test(`the types are found and right with those of ${name}`, () => {
	writeFileSync(join(dir, "types.ts"), `import { type Recipe, type Writes, always, boot, ${name === "a Worker" ? "" : "defineScenario, "}defineWorld, printed, seeWrites, writes } from "rekernel";
import { SnapshotStore } from "rekernel/cloudflare";
const w = await boot(defineWorld({ machines: { a: { run: "true" } } }));
const line: string = (await w.waitFor(printed("x"))).text, any: string = (await w.waitFor((e) => e.type === "power")).machine, ret: number | undefined = (await w.waitFor((e) => e.type === "call")).ret;
const recipe: Recipe = JSON.parse(JSON.stringify(await w.recipe())), log: Writes = writes();
seeWrites(log, w.events[0]!);
export const more = ${name === "a Worker" ? "defineWorld" : "defineScenario"}({ machines: {}, properties: [always("x", { log: writes() }, (e, s) => { seeWrites(s.log, e); return e.type === "output" ? e.text : undefined; })]${name === "a Worker" ? "" : ", async test(world) { const s: string = world.seed; }"} });
// @ts-expect-error an answer that means nothing
always("y", {}, () => false);
// @ts-expect-error what is in it isn't to be read
log.files;
export { SnapshotStore, any, line, recipe, ret };
`);
	writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "es2024", strict: true, noEmit: true, skipLibCheck: false, types: ["node"], typeRoots: [process.env.TYPE_ROOTS ?? at("node_modules/@types")], ...o }, files: ["types.ts"] }));
	const r = spawnSync(process.env.TSC ?? [at("node_modules/.bin/tsc")].find(existsSync) ?? "tsc", ["-p", dir], { encoding: "utf8" });
	assert.equal(r.stdout.trim(), "");
});

// SPDX-License-Identifier: MIT
// The example of the README is example/, word for word, and it prints what its comments say.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const at = (f: string): string => fileURLToPath(new URL(f, import.meta.url)), code = readFileSync(at("../example/example.ts"), "utf8");
test("the README shows the example", () => assert.ok(readFileSync(at("../README.md"), "utf8").includes(`\`\`\`ts\n${code}\`\`\``)));
test("the example runs", () => {
	const dir = mkdtempSync(join(tmpdir(), "rekernel-example-"));
	copyFileSync(at("../example/count.wasm"), join(dir, "count.wasm"));
	writeFileSync(join(dir, "example.ts"), code.replace('"rekernel"', JSON.stringify(new URL("../../library/src/node.ts", import.meta.url).href)));
	assert.equal(execFileSync(process.execPath, ["example.ts"], { cwd: dir, encoding: "utf8" }), "5 words\n\nopenat 3\nwritev 2\nfsync 0\ntrue\n5\n\n");
});

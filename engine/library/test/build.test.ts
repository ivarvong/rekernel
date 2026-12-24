// SPDX-License-Identifier: MIT
// From a kernel that somebody built to the packages (engine/trace/KERNEL.md, tools/build.ts).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const at = (f: string): string => fileURLToPath(new URL(`../${f}`, import.meta.url)), dir = mkdtempSync(join(tmpdir(), "rekernel-build-"));
const path = process.env.REKERNEL_KERNEL ?? at("../trace/.cache/unkernel-observer.wasm"), kernel = readFileSync(path);
const sha = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");
const leb = (n: number): number[] => (n < 128 ? [n] : [(n & 127) | 128, ...leb(n >>> 7)]);
const section = (name: string, data: Uint8Array): Buffer => { const b = Buffer.concat([Buffer.from([...leb(name.length)]), Buffer.from(name), data]); return Buffer.concat([Buffer.from([0, ...leb(b.length)]), b]); };

test("a kernel with other bytes gives packages that say so, and that npm doesn't publish", () => {
	const other = Buffer.concat([kernel, section("other", Buffer.from("x"))]), file = join(dir, "other.wasm"), out = join(dir, "out");
	writeFileSync(file, other);
	const said = execFileSync(process.execPath, [at("tools/build.ts"), out], { env: { ...process.env, REKERNEL_KERNEL: file }, encoding: "utf8" });
	const read = (f: string): string => readFileSync(join(out, "rekernel-kernel", f), "utf8");
	assert.match(said, /isn't the kernel that this version is tested with/);
	assert.match(read("README.md"), new RegExp(`isn't the build that rekernel is tested with.*${sha(other)}`));
	assert.match(read("id.js"), new RegExp(sha(other)));
	assert.equal(JSON.parse(read("package.json")).private, true);
});

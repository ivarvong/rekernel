// SPDX-License-Identifier: MIT
// Names and lines: against llvm-symbolizer, and carried over from a build with debug data to the release build.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { Program, demangle } from "../src/index.ts";
import { at, bytes } from "./help.ts";

for (const name of ["known", "bjq", "todo"]) test(`${name}: 3,000 places, as llvm-symbolizer has them`, (t) => {
	const p = new Program(bytes(`${name}.lines`)), pick: number[] = [];
	for (let i = 0, s = 12345; i < 3000; i++) { s = (s * 1103515245 + 12345) % 2147483648; const f = p.functions[s % p.functions.length]!; s = (s * 1103515245 + 12345) % 2147483648; pick.push(f.at + 4 * (s % Math.max(1, (f.end - f.at) >> 2))); }
	const out = execFileSync(process.env.LLVM_SYMBOLIZER ?? "llvm-symbolizer", ["-e", join(at, `${name}.lines`), "--inlines", "--output-style=GNU", "-a", "-f", "-demangle=false"], { input: pick.map((a) => `0x${a.toString(16)}`).join("\n"), maxBuffer: 1e9, encoding: "utf8" }).split("\n");
	let k = 0, frames = 0, inlined = 0; const wrong: string[] = [];
	for (const a of pick) {
		k++; const theirs: string[] = [], names: string[] = [];
		while (k < out.length && out[k] && !/^0x[0-9a-f]+$/.test(out[k]!)) { names.push(out[k]!); theirs.push(out[k + 1]!.replace(/ \(discriminator.*/, "").replace(/:\?$/, ":0")); k += 2; }
		const mine = p.atAddress(a), said = mine.map((l) => `${l.file ?? "??"}:${l.line ?? 0}`);
		frames += theirs.length; inlined += theirs.length - 1;
		// They print the folder of the compilation in front. And of C's functions we don't say the lines, only the names.
		const same = said.length === theirs.length && said.every((s, i) => theirs[i]!.endsWith(s) || s === "??:0") && (said.at(-1) !== "??:0" || !names.at(-1)!.startsWith("blood$")) && mine.slice(0, -1).every((l, i) => l.fn === names[i]);
		// The linker keeps one of several functions that are the same instructions: all their names are right.
		const folded = mine.length === 1 && theirs.length === 1 && p.find(names[0]!) === p.function(a)!.at;
		if (!same && !folded) wrong.push(`${a.toString(16)}: ${JSON.stringify(mine)}, not ${names.join(" ")} ${theirs.join(" ")}`);
	}
	t.diagnostic(`${frames} functions at 3,000 places, ${inlined} of them inlined; ${wrong.length} differ`);
	assert.ok(inlined > 700); assert.deepEqual(wrong.slice(0, 5), []);
});
for (const name of ["known", "bjq", "todo"]) test(`${name}: from the release build to the lines of the other`, (t) => {
	const p = new Program(bytes(name), { names: bytes(`${name}.names`), lines: bytes(`${name}.lines`) }), f = p.fit()!;
	t.diagnostic(JSON.stringify(f));
	assert.equal(f.paired, f.functions); assert.ok((f.same + f.moved) / f.instructions > 0.97); assert.ok(f.calls > 1000 && f.astray / f.calls < 0.005);
});
test("files that don't belong together are refused", () => {
	assert.throws(() => new Program(bytes("known"), { names: bytes("bjq.names") }), /other code/);
	for (const [a, b] of [["known", "todo"], ["todo", "bjq"]]) assert.throws(() => new Program(bytes(a!), { names: bytes(`${a}.names`), lines: bytes(`${b}.lines`) }), /another program/);
	const x = bytes("known.names"), p = new Program(x), code = p.functions[100]!.at, load = Array.from({ length: x.length }, (_, i) => i).find((o) => p.address(o) === code)!;
	x[load]! ^= 1; assert.throws(() => new Program(bytes("known"), { names: x }), /other code/);
	assert.throws(() => new Program(new TextEncoder().encode("#!/bin/sh\n".repeat(20))), /ELF/);
});
test("names as people write them", () => {
	assert.equal(demangle(`blood$bjq_bjq.eval$${"0".repeat(32)}`), "bjq.eval"); assert.equal(demangle(`__blood_retain_t_Buf_bool_${"a".repeat(32)}`), "__blood_retain Buf_bool"); assert.equal(demangle("memcpy"), "memcpy");
	const p = new Program(bytes("known"), { names: bytes("known.names"), lines: bytes("known.lines") });
	assert.deepEqual(p.named("known.*").map((f) => f.name).sort(), ["boxes", "churn", "deep", "done", "gone", "grow", "keep", "large", "main", "over", "part", "share", "sizes", "small", "step"].map((f) => `known.${f}`)); assert.equal(p.named("known.keep").length, 1);
});

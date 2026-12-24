// SPDX-License-Identifier: MIT
// Programs compiled ahead of time: the same run again, however it is stopped, watched and compiled.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { type Watch, type World, boot, explain, replay } from "../../library/src/node.ts";
import { jq, state, story, t, tell } from "./help.ts";

describe("a run", { concurrency: true }, () => {
	const first = boot({ ...story(), seed: 7 }).then((w) => tell(w)), want = first.then(state);
	const same = async (w: World): Promise<void> => { assert.equal(await state(w), await want); await w.dispose(); };

	test("is what it should be", async () => {
		const w = await first, of = (type: string): number => w.events.filter((e) => e.type === type).length;
		assert.equal(of("power"), 1);
		assert.ok(w.events.some((e) => e.type === "interrupt" && e.program === "/bin/t"), "a compiled program was interrupted");
		assert.ok(w.events.some((e) => e.type === "exit" && e.program === "/bin/t" && e.signal === 11), "one crashed");
		assert.ok(w.events.some((e) => e.type === "output" && e.machine === "client" && /^asked 5 [0-9a-f]{16}$/.test(e.text)), "the two talked");
		assert.ok(w.events.some((e) => e.type === "frame" && e.fate === "lost"));
		assert.ok(w.events.some((e) => e.type === "output" && e.machine === "client" && /^lost at/.test(e.text)), "and one was left without an answer");
	});
	test("ends as it did when runs.json was written", async (c) => {
		const known = JSON.parse(readFileSync(new URL("runs.json", import.meta.url), "utf8")) as { programs: string; ends: Record<string, string> }, programs = createHash("sha256").update(t).update(jq).digest("hex");
		if (process.env.RECORD) return writeFileSync(new URL("runs.json", import.meta.url), `${JSON.stringify({ programs, ends: { 7: await want, 8: await state(await tell(await boot({ ...story(), seed: 8 }))) } }, null, "\t")}\n`);
		if (known.programs !== programs) return c.skip("NOT CHECKED: these programs were built by another clang");
		assert.equal(await want, known.ends[7]);
	});
	test("needs no word on memory, and takes no folder for a program", async () => {
		await using w = await boot({ machines: { m: { compiled: { "/bin/jq": { program: jq } } } } });
		assert.equal((await w.exec("m", "echo '[1,2]' | jq -c 'map(.+1)'")).output, "[2,3]\n");
		await assert.rejects(boot({ machines: { m: { compiled: { "/bin": jq } } } }), /\/bin is a folder in the machine/);
	});
	test("comes again with the same seed, and another with another", async () => {
		await same(await tell(await boot({ ...story(), seed: 7 })));
		assert.notEqual(await state(await tell(await boot({ ...story(), seed: 8 }))), await want);
	});
	test("isn't changed by stopping it anywhere", async () => {
		let x = 1;
		const w = await tell(await boot({ ...story(), seed: 7 }), () => Array.from({ length: 12 }, () => (x = (x * 48271) % 2147483647) / 2147483647));
		assert.deepEqual(w.events.map(explain), (await first).events.map(explain));
		await same(w);
	});
	const watches: Record<string, Watch> = { nothing: { calls: false, keep: 0 }, "calls without data": { data: 0 }, "one program": { programs: ["/bin/jq"] }, "comparisons of the shell": { compare: ["/bin/busybox"] } };
	for (const [what, watch] of Object.entries(watches)) test(`isn't changed by watching ${what}`, async () => same(await tell(await boot({ ...story(), seed: 7, watch }))));
	test("comes again from its recipe", async () => { await want; const r = JSON.parse(JSON.stringify(await (await first).recipe())); await same(await replay(r, story())); });
	for (const flags of ["--liftoff-only", "--no-liftoff", "--no-enable-avx --liftoff-only", "--stress-wasm-code-gc", "--single-threaded"]) test(`is the same with ${flags}`, async () => {
		const { stdout } = await promisify(execFile)(process.execPath, [...flags.split(" "), fileURLToPath(new URL("state.ts", import.meta.url))]);
		assert.equal(stdout.trim(), await want);
	});
	test("the count of the stack runs out before the stack does", async () => { await promisify(execFile)(process.execPath, ["--liftoff-only", fileURLToPath(new URL("frames.ts", import.meta.url)), "200"]); });
});

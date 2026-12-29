// SPDX-License-Identifier: MIT
// Every example, as its first lines say to run it. Each has a run that must fail, and the same with the bug fixed, which must pass.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { BOOT } from "./help.ts";
import type { Report } from "../src/node.ts";

const at = (f: string): string => fileURLToPath(new URL(`../${f}`, import.meta.url));
const run = (args: string[], env: Record<string, string> = {}, cwd?: string): Promise<{ code: number; out: string; err: string }> => new Promise((ok) => execFile(process.execPath, args, { cwd, env: { ...process.env, NODE_TEST_CONTEXT: undefined, ...env }, maxBuffer: 1e8 }, (e, out, err) => ok({ code: e ? Number(e.code) : 0, out, err })));
const explore = async (f: string, seeds: string, env?: Record<string, string>): Promise<Report & { code: number }> => { const r = await run([at("src/cli.ts"), "explore", at(`examples/${f}`), "--seeds", seeds, "--json"], env); assert.ok(r.out, r.err); return { code: r.code, ...JSON.parse(r.out) }; };

describe("examples", { concurrency: 2 }, () => {
	test("run.ts runs a program from the disk or one of the machine, and answers with its output and code", async () => {
		const own = await run([at("examples/run.ts"), at("examples/flaky/flaky.test"), "-test.run", "it's none"]), sh = await run([at("examples/run.ts"), "sh", "-c", "uname -m; exit 7"]);
		assert.deepEqual([own.code, own.out.trim().split("\n").at(-1)], [0, "PASS"], own.err);
		assert.deepEqual([sh.code, sh.out], [7, "aarch64\n"], sh.err);
	});
	test("trace.ts sees gunzip ask for the first bytes of a gzip file", async () => {
		const r = await run([at("examples/trace.ts")]);
		assert.match(r.out, /read\(\/tmp\/input\) = 2 "AB"[^]*0x4241 != 0x8b1f {2}yes[^]* 2 with these bytes/, r.err);
	});
	test("profile.ts says which functions of a program run the most, the same each time", async () => {
		const dir = mkdtempSync(join(tmpdir(), "profile-")), go = (): ReturnType<typeof run> => run([at("examples/profile.ts"), at("test/burn/burn")], {}, dir), a = await go(), b = await go();
		assert.match(a.out, /^ *9\d\.\d %  main\.leaf\n/, a.err);
		assert.match(readFileSync(join(dir, "burn.folded"), "utf8"), /^burn;main\.main\.func1;main\.heavy;main\.leaf \d+$/m);
		assert.equal(b.out, a.out);
		rmSync(dir, { recursive: true });
	});
	test("rules.ts: each rule answers once, and the program hears of it", async () => {
		const r = await run([at("examples/rules.ts")]);
		assert.match(r.out, /Operation not permitted\n\(1\)[^]*No such file or directory\n\(1\)[^]*I\/O error\n\(1\)[^]*\(77\)/, r.err);
	});
	test("counter.ts loses additions now and then, and with a lock never", async () => {
		const r = await explore("counter.ts", "100");
		assert.ok(r.code === 1 && r.failed.length >= 3 && r.failed.length < 50 && r.failed.every((f) => /^counted to \d+ and not to 20$/.test(f.message!)));
		assert.deepEqual([(await explore("counter.ts", "100", { LOCK: "1" })).why, (await explore("counter.ts", "1-3", { LOCK: "1" })).code], [[], 0]);
	});
	test("crash.ts: an early answer in every run, lost writes after most power cuts, and neither with the fix", async () => {
		const early = await explore("crash.ts", "10"), lost = await explore("crash.ts", "20", { ONLY_LOSS: "1" }), safe = await explore("crash.ts", "30", { SAFE: "1" });
		assert.ok(early.failed.length === 10 && early.failed.every((f) => f.property === "a write is flushed before it is confirmed"));
		assert.ok(lost.failed.length >= 10 && lost.failed.every((f) => /^lost /.test(f.message!)));
		assert.deepEqual([safe.why, safe.passed], [[], 30]);
	});
	test("flaky.ts fails for some seeds, and with a lock for none", async () => {
		const r = await explore("flaky.ts", "60"), f = await explore("flaky.ts", "60", { FIXED: "1" });
		assert.ok(r.failed.length >= 1 && r.failed.length < (BOOT ? 60 : 30) && r.failed.every((x) => /loaded \d times/.test(x.message!)), JSON.stringify(r.why));
		assert.deepEqual(f.why, []);
	});
	test("redis.ts: Redis from its image loses confirmed writes by default, and none with appendfsync always", { skip: !process.env.REDIS_ROOT && "NOT CHECKED: set REDIS_ROOT to a root file system with redis-server and redis-cli, from docker export" }, async () => {
		const ROOT = process.env.REDIS_ROOT!, lost = await explore("redis.ts", "8", { ROOT }), safe = await explore("redis.ts", "20", { ROOT, FSYNC: "always" });
		assert.ok(lost.failed.length >= 4 && lost.failed.every((f) => /writes were confirmed, and \d+ are there$/.test(f.message!)));
		assert.deepEqual([safe.why, safe.passed], [[], 20]); // a cut finds an open write in one of eight
	});
	test("tailwind/ builds the same CSS as plain Node", { skip: !process.env.TAILWIND && "NOT CHECKED: set TAILWIND=1. It downloads Node and Tailwind, 40 MB" }, async () => {
		const r = await run([at("examples/tailwind/build.ts"), "--compare"]);
		assert.equal(r.code, 0, r.err + r.out);
		assert.equal(r.out.match(/the same CSS/g)?.length, 3, r.out);
	});
	test("look-back.ts finds the interruption, and most other futures from there count right", async () => {
		const r = await run([at("examples/look-back.ts")]);
		assert.equal(r.code, 0, r.err);
		assert.match(r.out, /interrupted for/);
		const counts = /count to (.*)/.exec(r.out)![1]!.split(", ");
		assert.ok(counts.length === 10 && counts.filter((c) => c === "20").length > 5, r.out);
	});
});

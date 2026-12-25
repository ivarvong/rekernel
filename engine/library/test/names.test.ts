// SPDX-License-Identifier: MIT
// What the names stand for: the ones that are exported, the seed of a run, paths, codes, counts and times.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import * as all from "../src/node.ts";
import { always, defineScenario, explore, sometimes } from "../src/node.ts";
import { boot, nap, tar, whenUp } from "./help.ts";

test("exactly these names are exported", () => assert.deepEqual(Object.keys(all).sort(), [
	"CALLS", "ExecFailed", "HostFailure", "Mismatch", "NotReached", "RUN", "Snapshot", "SnapshotRefused", "Unsupported", "Violated", "World", "always", "boot", "defineScenario", "defineWorld", "explain", "explainWaiting", "explore", "folded",
	"loadKernel", "loadSnapshot", "ns", "printed", "received", "replay", "seeWrites", "sent", "show", "sometimes", "text", "unflushed", "writes", "written",
]));

test("a browser has the same names, but for explore() and what belongs to it", async () => {
	const browser = Object.keys(await import("../src/browser.ts"));
	assert.deepEqual(browser.sort(), Object.keys(all).filter((n) => n !== "explore" && n !== "defineScenario").sort());
});

const m = (run = "echo a; echo b"): all.WorldSpec => ({ machines: { m: { run } } });
test("world.seed is the newest that it was given, in a run of explore() that of the run", async () => {
	const seen: string[] = [];
	await explore(defineScenario({ ...m(), async setup(w) { seen.push(w.seed); }, async test(w) { seen.push(w.seed); } }), { seeds: "7,9" });
	assert.deepEqual(seen, ["setup", "7", "9"]);
	const w = await boot({ ...m(), seed: 5 }), s = await w.snapshot(), one = await s.branch(), two = await one.branch({ seed: 6 });
	assert.deepEqual([w.seed, one.seed, two.seed], ["5", "5", "6"]);
	await two.reseed("x");
	const copy = await two.branch(), again = await all.replay(await copy.recipe(), m());
	assert.deepEqual([two.seed, copy.seed, again.seed, (await copy.recipe()).seed], ["x", "x", "x", "5"]);
	for (const x of [w, one, two, copy, again]) await x.dispose();
});

const dir = mkdtempSync(join(tmpdir(), "rekernel-names-")), src = JSON.stringify(fileURLToPath(new URL("../src/node.ts", import.meta.url)));
writeFileSync(join(dir, "ok.ts"), `import { defineScenario } from ${src}; export default defineScenario({ machines: { m: {} }, async test(w) { await w.run({ for: "1ms" }); } });`);
writeFileSync(join(dir, "run.ts"), `import { explore } from ${src}; const r = await explore(process.argv[2], { seeds: 3 }); console.log(r.result, r.runs, r.workers >= 1 && r.workers <= 3);`);
test("explore() takes a path from the current directory, an absolute one, and a URL as a text", () => {
	for (const x of ["./ok.ts", "ok.ts", join(dir, "ok.ts"), `file://${dir}/ok.ts`]) {
		const r = spawnSync(process.execPath, ["run.ts", x], { cwd: dir, encoding: "utf8" });
		assert.equal(r.stdout.trim(), "passed 3 true", `${x}: ${r.stderr}`);
	}
});
test("with little memory left, explore() begins fewer threads than there are cores, but as many as it is told", async () => {
	const was = process.availableMemory;
	process.availableMemory = () => 1;
	try {
		assert.equal((await explore(join(dir, "ok.ts"), { seeds: 4 })).workers, 1);
		assert.equal((await explore(join(dir, "ok.ts"), { seeds: 4, workers: 2 })).workers, 2);
	} finally { process.availableMemory = was; }
	assert.equal((await explore((await import(join(dir, "ok.ts"))).default, { seeds: 2 })).workers, 1);
});

test("each event is judged and counted once, and a violation has the time of its event", async () => {
	const spec: all.WorldSpec = { machines: { a: { run: `for i in 1 2 3; do ${nap(700)}; echo a$i; done` }, b: { run: "ping -i 0.0003 a >/dev/null" } }, network: { latency: "2ms" }, properties: [
		always("three lines", { n: 0 }, (e, s) => (e.type !== "output" ? undefined : ++s.n < 3 || "a third")), always("frames", {}, (e) => (e.type === "frame" ? true : undefined)), sometimes("a line", {}, (e) => e.type === "output"),
	] };
	const w = await boot(spec);
	const r = await w.run({ until: whenUp("20ms") });
	assert.ok(r.why === "violation" && r.violation.t === r.violation.event.t && r.violation.t < w.t, JSON.stringify([r.why, w.t]));
	assert.deepEqual([w.judged, w.found], [{ "three lines": 3, frames: w.events.filter((e) => e.type === "frame").length }, ["a line"]]);
	await w.dispose();
});

test("a machine can have a kernel of its own, and recipes and snapshots say which system and kernel each has", async () => {
	const k = await all.loadKernel(), other = { ...k, id: "0:other" }, run = "echo hi";
	const one = await boot({ machines: { a: { run }, b: { run } } }), mixed = { machines: { a: { run }, b: { run, kernel: other } } }, two = await boot(mixed);
	for (const w of [one, two]) await w.run({ for: "3ms" });
	assert.deepEqual(two.events, one.events);
	assert.equal((await one.recipe()).kernel, `${k.os} ${k.id}`);
	const recipe = await two.recipe(), bytes = (await two.snapshot()).encode();
	assert.equal(recipe.kernel, `a: ${k.os} ${k.id}, b: ${k.os} 0:other`);
	assert.equal(await (await all.replay(recipe, mixed)).digest(), recipe.digest);
	await all.loadSnapshot(bytes, mixed);
	const plain = { machines: { a: { run }, b: { run } } };
	await assert.rejects(all.replay(recipe, plain), all.Mismatch);
	await assert.rejects(all.loadSnapshot(bytes, plain), all.Mismatch);
	await assert.rejects(boot({ machines: { a: { kernel: { ...k, os: "plan9" as "linux" } } } }), /a: this rekernel runs Linux.* and not "plan9"/);
});

test("a compressed root is told by name", async () => {
	const root = new Uint8Array(gzipSync(tar({ "bin/sh": "x" })));
	for (let i = 0; i < 8; i++) await assert.rejects(boot({ machines: { m: { root: Uint8Array.from([...root, ...new Uint8Array(600).fill(128 + i)]) } } }), /not a tar archive \(is it compressed\? unpack it first\)/);
});

// SPDX-License-Identifier: MIT
// What a red team found by attacking the library.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import { SnapshotStore } from "../src/cloudflare.ts";
import { type CallEvent, Mismatch, type Report, type World, explain, explore, loadSnapshot, defineScenario, sent, text } from "../src/node.ts";
import { BOOT, TRUE, boot, whenUp } from "./help.ts";

const machines = { m: {} }, dir = mkdtempSync(new URL("tmp-", import.meta.url).pathname);
let n = 0;
/** A scenario in a file, so that explore() runs it in threads. */
const file = (test: string): URL => { const f = `${dir}/${n++}.ts`; writeFileSync(f, `import { defineScenario } from "rekernel"; export default defineScenario({ machines: { m: {} }, async test(w) { ${test} } });`); return pathToFileURL(f); };
const both = async (body: string, o: object = {}): Promise<Report[]> => [await explore(file(body), { seeds: 3, workers: 2, ...o }), await explore(defineScenario({ machines, test: new Function("w", `return (async () => { ${body} })()`) as (w: World) => Promise<void> }), { seeds: 3, ...o })];
process.on("exit", () => { process.getBuiltinModule("node:fs").rmSync(dir, { recursive: true, force: true }); });

describe("explore() and tests that are wrong themselves", { concurrency: 3 }, () => {
	test("one that waits for nothing ends, and is inconclusive", async () => {
		for (const r of await both("await new Promise(() => {});", { stallMs: 4000 })) { assert.equal(r.result, "inconclusive"); assert.match(r.why[0]!, /3 runs inconclusive: the world has stood still for 4 s/); }
	});
	test("one that forgets an await is inconclusive, and doesn't end the others", async () => {
		for (const r of await both(`if (w.random(2 ** 40) >= 0) void w.exec("m", "sleep 1");`)) { assert.deepEqual([r.result, r.inconclusive.length], ["inconclusive", 3]); assert.match(r.why[0]!, /await every call/); }
		assert.match((await explore(file(`w.exec("nobody", "true"); await w.run({ for: "1ms" });`), { seeds: 3, workers: 2 })).why[0]!, /didn't await failed: no machine "nobody"/);
	});
	test("one that this computer's clock ended is inconclusive", async () => {
		for (const r of await both(`await w.exec("m", "while :; do :; done", { signal: AbortSignal.timeout(300) });`)) assert.equal(r.result, "inconclusive");
	});
});
describe("moments and numbers", { concurrency: 3 }, () => {
	test("a copy knows every program that ran when it was made, however shortly before that it started", async () => {
		const spec = { machines: { m: { run: `while :; do ${TRUE}; (cat /etc/hosts | wc -l) > /tmp/n; done` } } }, w = await boot(spec);
		await w.run({ until: whenUp("3ms") });
		for (let i = 0; i < 48; i++) {
			await w.run({ for: 40_000 + i * 1_717 });
			const s = await w.snapshot(), copies = [await s.branch(), await (await loadSnapshot(s.encode(), spec)).branch(), await w.rewind(w.t)], n = w.events.length;
			await w.run({ for: BOOT ? "3ms" : "300us" });
			const want = w.events.slice(n).map(explain).join("\n");
			assert.ok(want && !want.includes("?["));
			for (const c of copies.slice(0, 2)) { await c.run({ until: w.t }); assert.equal(c.events.map(explain).join("\n"), want); }
			await copies[2]!.run({ for: BOOT ? "3ms" : "300us" });
			for (const c of copies) { assert.ok(c.events.every((e) => !("program" in e) || e.program !== "?")); assert.deepEqual(Object.keys(c.unseen).filter((k) => /kernel's own/.test(k)), []); await c.dispose(); }
		}
	});
	test("a snapshot with one wrong byte is refused", async () => {
		const w = await boot({ machines }), bytes = (await w.snapshot()).encode(), at = [0, 9, 40, 200, 1000, 5000, bytes.length >> 1, bytes.length - 33, bytes.length - 20, bytes.length - 1];
		for (const i of at) { const b = bytes.slice(); b[i]! ^= 1; await assert.rejects(loadSnapshot(b, { machines }), Mismatch, `byte ${i}`); }
		for (const b of [bytes.subarray(0, -1), bytes.subarray(0, 100), new Uint8Array()]) await assert.rejects(loadSnapshot(b, { machines }), Mismatch);
		assert.equal((await loadSnapshot(bytes, { machines })).t, w.t);
	});
	test("a store keeps the old snapshot if there is no room for the new one", async () => {
		const db = new DatabaseSync(":memory:"), w = await boot({ machines }), one = await w.snapshot();
		let full = false;
		const store = new SnapshotStore({ exec: (q, ...v) => { if (full && q.startsWith("INSERT")) throw new Error("full"); return db.prepare(q).all(...v.map((x) => (x instanceof ArrayBuffer ? new Uint8Array(x) : x))).map((r) => ({ ...r, ...(r.bytes ? { bytes: new Uint8Array(r.bytes as Uint8Array).buffer } : {}) })); } });
		await store.put("s", one);
		await w.run({ for: "1ms" });
		full = true;
		await assert.rejects(store.put("s", await w.snapshot()), /full/);
		assert.deepEqual([store.names(), (await loadSnapshot((await store.get("s"))!, { machines })).digest], [["s"], one.digest]);
		full = false;
		const two = await w.snapshot();
		await store.put("s", two);
		assert.deepEqual([store.names(), (await loadSnapshot((await store.get("s"))!, { machines })).digest], [["s"], two.digest]);
		db.exec("UPDATE rekernel_snapshots SET bytes = x'0102'");
		await assert.rejects(store.get("s"), Mismatch);
	});
	test("a torn write never leaves the file system without its superblock", async () => {
		const w = await boot({ machines: { m: { disk: true, run: "while :; do echo x >> /data/x; sync; done" } } });
		await w.run({ until: whenUp("5ms") });
		const s = await w.snapshot();
		for (let seed = 1; seed <= 30; seed++) {
			await using b = await s.branch({ seed });
			for (let i = 0; i < 4; i++) { await b.powerCut("m", { at: b.t + 300_000 + b.random(3_000_000) }); await b.run({ for: "4ms" }); } // throws if the disk doesn't mount
		}
	});
	test("random() has numbers of all sizes, and refuses what makes no sense", async () => {
		const w = await boot({ machines });
		for (const bad of [0, -1, 1.5, Number.NaN, 2 ** 54]) assert.throws(() => w.random(bad), RangeError);
		const big = Array.from({ length: 64 }, () => w.random(2 ** 53));
		assert.ok(big.every((x) => Number.isSafeInteger(x) && x >= 0) && big.some((x) => x % 2) && big.some((x) => x > 2 ** 52));
	});
	test("`dropped` counts also if no event is kept", async () => {
		const [a, b] = [await boot({ machines }), await boot({ machines, watch: { keep: 0 } })];
		for (const w of [a, b]) await w.exec("m", "ls /");
		assert.deepEqual([b.events.length, b.dropped], [0, a.events.length]);
	});
	test("sent() is what went, not what was offered, and a character may be split", () => {
		const e = { type: "call", name: "writev", file: "[socket:1]", machine: "m", ret: 5, given: [new Uint8Array([97, 0xc3]), new Uint8Array([0xa9, 98, 99, 100])], got: [] } as unknown as CallEvent;
		assert.equal(sent(e)!.text, "a\u00e9bc");
		assert.equal(text(e.given), "a\u00e9bcd");
	});
});

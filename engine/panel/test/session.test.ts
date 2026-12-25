// SPDX-License-Identifier: MIT
import assert from "node:assert/strict";
import { test } from "node:test";
import { CALM } from "../src/protocol.ts";
import { squeeze, unsqueeze } from "../src/session.ts";
import { Page } from "./help.ts";

test("SQLite loses what it confirmed, going back finds the same state, and FULL loses nothing", { timeout: 60_000 }, async () => {
	const p = new Page();
	p.ask({ do: "open", scenario: "sqlite", pace: 0 });
	await p.until(() => p.figure("confirmed") > 40, "40 orders");
	assert.ok(p.atRisk.some((x) => x.file === "/data/shop.db-wal" && x.writes > 40), "the page says what is at risk");
	p.ask({ do: "pause" });
	await p.until(() => p.state === "paused", "a pause");
	const confirmed = p.figure("confirmed"), { mark } = await p.get({ do: "power", machine: "shop" }, "mark");
	p.ask({ do: "play" });
	await p.until(() => p.verdict?.good !== undefined, "the count after the cut");
	assert.equal(p.verdict!.good, false);
	assert.ok(p.figure("lost") >= confirmed - 1, `${p.figure("lost")} of ${confirmed}`);
	const again = await p.get({ do: "again" }, "again");
	assert.ok(again.same, again.why);
	// Back to just before the cut: the same state, to the last bit. Without the cut, nothing gets lost.
	const back = await p.get({ do: "back", t: mark.t }, "back");
	assert.equal(back.t, mark.t); assert.equal(back.is, mark.digest); assert.equal(back.was, mark.digest);
	await p.until(() => p.lines.length > 40, "the lines from before");
	assert.equal(p.marks.length, 0); assert.equal(p.figure("confirmed"), confirmed);
	p.ask({ do: "play" });
	await p.until(() => p.figure("confirmed") > confirmed + 20, "orders after going back");
	assert.ok(p.folded.includes("sqlite3"));
	p.ask({ do: "pause" });
	const shared = await p.get({ do: "share" }, "shared");
	console.log("shared run:", shared.bytes, "bytes; events", p.events);
	await p.session.close();
	const q = new Page();
	await q.get({ do: "openShared", text: shared.text }, "again");
	assert.equal(q.figure("confirmed"), p.figure("confirmed")); assert.equal(q.events, p.events);
	await q.session.close();

	const f = new Page();
	f.ask({ do: "open", scenario: "sqlite", options: { sync: "FULL" }, pace: 0 });
	await f.until(() => f.figure("confirmed") > 40, "40 orders");
	f.ask({ do: "power", machine: "shop" });
	await f.until(() => f.verdict?.good !== undefined, "the count after the cut");
	assert.equal(f.verdict!.good, true, f.verdict!.text);
	await f.session.close();
});

test("Valkey loses writes with everysec, and none with always", { timeout: 60_000 }, async () => {
	for (const [fsync, good] of [["everysec", false], ["always", true]] as const) {
		const p = new Page();
		p.ask({ do: "open", scenario: "valkey", options: { fsync }, pace: 0 });
		await p.until(() => p.figure("confirmed") > 60, "60 writes");
		p.ask({ do: "power", machine: "db" });
		await p.until(() => p.verdict?.good !== undefined, "the count after the cut");
		assert.equal(p.verdict!.good, good, `${fsync}: ${p.verdict!.text}`);
		await p.session.close();
	}
});
test("interruptions make the counter wrong, and flock helps", { timeout: 60_000 }, async () => {
	for (const [lock, good] of [["", false], ["flock", true]] as const) {
		const p = new Page(), rounds = (): number => p.figure("rounds");
		p.ask({ do: "open", scenario: "race", options: { lock }, pace: 0 });
		await p.until(() => rounds() >= 10, "10 rounds");
		assert.equal(p.verdict!.good, true, "without interruptions");
		const c = await p.get({ do: "conditions", conditions: { ...CALM, interrupts: 1000 } }, "conditions");
		assert.equal(c.conditions.interrupts, 1000);
		const t = p.t, profiled = (s: string): number => s.split("\n").reduce((n, l) => n + Number(l.slice(l.lastIndexOf(" "))), 0), was = profiled(p.folded);
		await p.until(() => rounds() >= 70, "70 rounds");
		assert.equal(p.verdict!.good, good, `${lock || "no lock"}: ${p.verdict!.text}`);
		p.ask({ do: "pause" });
		assert.ok((await p.get({ do: "again" }, "again")).same);
		assert.ok(profiled(p.folded) > was, "the profile goes on over a change of conditions");
		const back = await p.get({ do: "back", t: p.marks[0]!.t }, "back");
		assert.equal(back.is, p.all.findLast((m) => m.say === "mark")!.mark.digest);
		assert.ok(back.t <= t); assert.equal(p.all.findLast((m) => m.say === "conditions")!.conditions.interrupts, 0, "the conditions of that time are back too");
		await p.session.close();
	}
});
test("lost answers make INCR count twice, and SADD doesn't", { timeout: 60_000 }, async () => {
	for (const [how, good] of [["incr", false], ["sadd", true]] as const) {
		const p = new Page();
		p.ask({ do: "open", scenario: "retry", options: { how }, pace: 0 });
		await p.until(() => p.figure("sold") >= 3, "3 orders");
		p.ask({ do: "conditions", conditions: { ...CALM, lossBack: 30 } });
		await p.until(() => p.figure("sent again") >= 12, "retries");
		assert.equal(p.verdict!.good, good, `${how}: ${p.verdict!.text}`);
		if (good) {
			p.ask({ do: "conditions", conditions: CALM });
			const sold = p.figure("sold");
			await p.until(() => p.figure("sold") > sold + 3, "orders on a good network");
			p.ask({ do: "cut", cut: true });
			await p.until(() => /no answer/.test(p.lines.at(-1)!.text), "a cut network");
			p.ask({ do: "cut", cut: false });
			const n = p.lines.length;
			await p.until(() => p.lines.slice(n).some((l) => /^sold/.test(l.text)), "an answer again");
		}
		await p.session.close();
	}
});
test("a shell: keys, Ctrl-C, a power cut, and back", { timeout: 60_000 }, async () => {
	const p = new Page(), type = (keys: string): void => p.ask({ do: "type", machine: "m", keys });
	p.ask({ do: "open", scenario: "shell" });
	await p.until(() => p.screen.includes("# "), "a prompt");
	type("echo $((6 * 7)) > /data/a; cat /data/a\n");
	await p.until(() => /\n42\r\n/.test(p.screen), "42");
	assert.ok(!p.rows.some((r) => /panel|ptmx/.test(r.text)), "what the page does in the machine isn't in the trace");
	type("cat\n"); // keys that come before it has started stay with the shell's own way of reading, on any Linux
	await p.until(() => p.t > 0 && /# (\x1b\[6n)?cat\r\n/.test(p.screen) && p.rows.some((r) => /started by.*: cat$/.test(r.text) && !/data/.test(r.text)), "cat's start");
	type("hello\n");
	await p.until(() => /hello\r\nhello/.test(p.screen), "cat");
	type("\x03");
	await p.until(() => /\^C\r\n[^\n]*# /.test(p.screen), "the prompt again");
	type("echo $?\n");
	await p.until(() => /130\r\n/.test(p.screen), "Ctrl-C");
	type("sqlite3 :memory: 'select 1+2'; valkey-server --version\n");
	await p.until(() => /3 │\r\n[^]*Valkey server v=9/.test(p.screen), "the programs");
	const { mark } = await p.get({ do: "power", machine: "m" }, "mark");
	type("cat /data/a; echo over\n");
	await p.until(() => /\nover\r\n/.test(p.screen), "the shell after the cut");
	assert.ok(!/\n42/.test(p.screen), "42 was never flushed");
	const back = await p.get({ do: "back", t: mark.t }, "back");
	assert.equal(back.is, mark.digest);
	await p.until(() => p.screen.includes("Valkey server"), "the screen of that time");
	type("sync; echo safe\n");
	await p.until(() => /\nsafe/.test(p.screen), "sync");
	p.ask({ do: "power", machine: "m" });
	type("cat /data/a; echo over\n");
	await p.until(() => /\nover\r\n/.test(p.screen), "the shell after the cut");
	assert.ok(/\n42/.test(p.screen), "42 was flushed");
	await p.session.close();
});
test("a step, a disk that fails, and a text that is no run", { timeout: 60_000 }, async () => {
	const p = new Page();
	p.ask({ do: "open", scenario: "sqlite", options: { sync: "FULL" }, pace: 0 });
	await p.until(() => p.figure("confirmed") > 5, "5 orders");
	p.ask({ do: "pause" });
	await p.until(() => p.state === "paused", "a pause");
	const n = p.events;
	await p.get({ do: "step" }, "news");
	assert.ok(p.events > n && p.events < n + 5, `${n} ${p.events}`);
	p.ask({ do: "play" });
	p.ask({ do: "conditions", conditions: { ...CALM, diskErrors: 40, slowDisk: 20 } });
	await p.until(() => p.all.some((m) => m.say === "news" && !!m.marks.fault?.length), "a disk error"); // not the rows: of many, only the newest are shown
	await p.until(() => p.lines.some((l) => /I\/O error/.test(l.text)), "what SQLite says of it");
	await p.session.close();
	const q = new Page();
	q.ask({ do: "openShared", text: "bm9uc2Vuc2U" });
	await q.until(() => q.state === "failed", "a refusal");
	await q.session.close();
});

test("a cut before the program has started again, and orders that SQLite refused", { timeout: 60_000 }, async () => {
	const p = new Page();
	p.ask({ do: "open", scenario: "sqlite", pace: 0 });
	await p.until(() => p.figure("confirmed") > 20, "20 orders");
	p.ask({ do: "power", machine: "shop" }); p.ask({ do: "power", machine: "shop" });
	await p.until(() => p.verdict?.good !== undefined, "a judgement after two cuts");
	assert.equal(p.verdict!.good, false); assert.ok(p.figure("lost") > 15);
	await p.session.close();
	// The page's count against the database, asked in another way.
	let refused = 0, judged = 0;
	for (const seed of ["1", "2", "3", "4", "5", "6"]) {
		const q = new Page();
		q.ask({ do: "open", scenario: "sqlite", options: { sync: "FULL" }, pace: 0, seed });
		await q.until(() => q.figure("confirmed") > 5, "5 orders");
		q.ask({ do: "conditions", conditions: { ...CALM, diskErrors: 3 } });
		await q.until(() => q.figure("confirmed") > 25 || q.lines.some((l) => /error/.test(l.text)), "an error or 25 orders");
		q.ask({ do: "conditions", conditions: CALM });
		await q.until(() => q.lines.filter((l) => /^confirmed/.test(l.text)).length > 30 || q.t > 5e9, "a few more");
		q.ask({ do: "power", machine: "shop" });
		await q.until(() => q.state === "failed" || /^found/.test(q.lines.at(-1)?.text ?? "") || q.verdict?.good !== undefined, "the start after the cut");
		const at = q.lines.findIndex((l) => l.t >= q.marks.at(-1)!.t && /^found/.test(l.text));
		if (at > 0 && q.verdict?.good !== undefined) {
			const had = q.lines.slice(0, at).flatMap((l) => /^confirmed (\d+)/.exec(l.text)?.[1] ?? []).map(Number), there = q.lines[at]!.text.split(":")[1]!.trim().split(" ").map((r) => r.split("-").map(Number)), gone = had.filter((n) => !there.some(([a, b]) => n >= a! && n <= b!)).length;
			judged++; if (Math.max(...had) !== had.length) refused++;
			assert.equal(q.figure("lost"), gone, `seed ${seed}: ${q.lines[at]!.text}`);
		}
		await q.session.close();
	}
	console.log(`judged ${judged} of 6, ${refused} with an order that was refused`);
	assert.ok(judged >= 3);
});
test("a shared run that this page didn't make is refused, and marks come from what was done", { timeout: 60_000 }, async () => {
	const p = new Page();
	p.ask({ do: "open", scenario: "sqlite", pace: 0 });
	await p.until(() => p.figure("confirmed") > 5, "5 orders");
	p.ask({ do: "conditions", conditions: { ...CALM, interrupts: 50, diskErrors: 1 } });
	p.ask({ do: "type", machine: "shop", keys: "ls\r" }); p.ask({ do: "power", machine: "shop" });
	await p.until(() => p.marks.length === 2 && p.verdict?.good !== undefined, "two marks");
	p.ask({ do: "pause" });
	const { text } = await p.get({ do: "share" }, "shared"), good = JSON.parse(await unsqueeze(text)), open = async (x: object): Promise<Page> => { const q = new Page(); q.ask({ do: "openShared", text: await squeeze(JSON.stringify(x)) }); await q.until(() => q.state === "paused" || q.state === "failed", "an answer"); return q; };
	const same = await open(good);
	assert.deepEqual(same.marks.map((m) => [m.t, m.label]), p.marks.map((m) => [m.t, m.label])); assert.equal(same.state, "paused");
	assert.deepEqual(same.all.findLast((m) => m.say === "conditions")!.conditions, { ...CALM, interrupts: 50, diskErrors: 1 });
	await same.session.close();
	const steps = good.recipe.steps, last = { at: good.recipe.t, insns: 0 }, with_ = (s: object): object => ({ ...good, recipe: { ...good.recipe, steps: [...steps, { ...last, ...s }] } });
	for (const [what, x] of Object.entries({
		"a time without end": { ...good, recipe: { ...good.recipe, t: 9e17 } }, "no steps": { ...good, recipe: { ...good.recipe, steps: undefined } }, "another command": with_({ do: "input", machine: "shop", when: last.at, data: `9 ${btoa(": panel; rm -rf /data")}\n` }),
		"a power cut after the end": with_({ do: "power", machine: "shop", when: null, mode: "torn", at: last.at + 1e9 }),
		"another power cut": with_({ do: "power", machine: "shop", when: null, mode: "drop" }), "another machine": with_({ do: "power", machine: "x", when: null, mode: "torn" }), "other faults": with_({ do: "branch", faults: { shop: { disk: { error: 0.5 } } } }), "a seed": with_({ do: "reseed", seed: "2" }),
	})) { const q = await open(x); assert.equal(q.state, "failed", what); assert.match((q.all.at(-1) as { why?: string }).why ?? "", /can open/, what); await q.session.close(); }
	await assert.rejects(unsqueeze(await squeeze(" ".repeat(20e6))));
	await p.session.close();
});
test("back to beside a mark, a machine that shut down, and the shell's screen of that time", { timeout: 60_000 }, async () => {
	const p = new Page(), type = (keys: string): void => p.ask({ do: "type", machine: "m", keys });
	p.ask({ do: "open", scenario: "shell" });
	await p.until(() => p.screen.includes("# "), "a prompt");
	type("echo one\r"); await p.until(() => /\none\r\n/.test(p.screen), "one");
	const { mark } = await p.get({ do: "power", machine: "m" }, "mark");
	type("echo two\r"); await p.until(() => /\ntwo\r\n/.test(p.screen), "two");
	await p.get({ do: "conditions", conditions: { ...CALM, interrupts: 10 } }, "conditions");
	const change = p.marks.at(-1)!;
	for (const [t, power, interrupts] of [[change.t + 1, 1, 0], [change.t, 1, 0], [mark.t + 1, 1, 0], [mark.t, 0, 0]] as const) {
		const back = await p.get({ do: "back", t }, "back"), c = p.all.findLast((m) => m.say === "conditions")!;
		await p.until(() => p.state === "paused", "a pause");
		assert.equal(c.conditions.interrupts, interrupts, `${t}`);
		assert.equal(back.marks.length, back.t < mark.t || t === mark.t ? 0 : power, `${t}`);
		if (t === change.t) { assert.ok(p.screen.includes("two") && !p.screen.includes("one"), p.screen); assert.equal(back.is, change.digest); }
	}
	assert.ok(p.screen.includes("one"));
	type("poweroff -f\r"); await p.until(() => p.state === "ended", "the end");
	p.ask({ do: "power", machine: "m" });
	await p.until(() => p.state === "running", "a start");
	type("echo three\r"); await p.until(() => /\nthree\r\n/.test(p.screen), "three");
	await p.session.close();
});

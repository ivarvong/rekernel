// SPDX-License-Identifier: MIT
// Snapshots of machines whose programs are compiled ahead of time.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { boot, loadSnapshot, SnapshotRefused } from "../../library/src/node.ts";
import { machine, state, story } from "./help.ts";

describe("snapshots", { concurrency: true }, () => {
	test("a copy goes on as the original does, wherever the programs stand", async () => {
		const w = await boot({ ...story(), seed: 5 });
		await w.run({ for: "15ms" });
		void (await w.exec("server", "(jq -n '[range(40000) | sin] | add' > /tmp/sum; t count 30000000 > /tmp/count) & true"));
		let standing = 0;
		for (const more of ["1ms", "3ms", "9ms", "12345678ns", "20ms", "31ms"] as const) {
			await w.run({ for: more });
			const s = await w.snapshot(), loaded = await loadSnapshot(s.encode(), story()), [a, b, c] = await Promise.all([s.branch(), loaded.branch(), s.branch({ seed: "other" })]);
			standing += w.waiting.some((x) => x.program === "/bin/t") ? 1 : 0;
			await Promise.all([a, b, c].map((x) => x.run({ until: s.t + 40e6 })));
			assert.equal(await state(a), await state(b));
			assert.notEqual(await state(a), await state(c));
			await w.run({ until: s.t + 40e6 });
			assert.equal(await state(w), await state(a));
			for (const x of [a, b, c]) await x.dispose();
		}
		assert.ok(standing >= 3, `compiled programs were waiting at ${standing} of 6`);
		assert.match((await w.exec("server", "sleep 1; cat /tmp/sum /tmp/count")).output, /^-?\d+\.\d+\ncounted in/);
	});
	test("in the middle of computing, and of a posix_spawn's child", async () => {
		const w = await boot({ ...machine(), seed: 1 });
		await w.exec("m", "t count 60000000 > /tmp/a & t clock 30 > /tmp/b & (for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do t spawn; sleep 0.002; done) > /tmp/c 2>&1 & true");
		for (let i = 0; i < 12; i++) {
			await w.run({ for: 1_234_567 + i * 100_003 });
			const b = await (await w.snapshot()).branch();
			await b.run({ until: w.t + 5e6 });
			await w.run({ until: w.t + 5e6 });
			assert.equal(await state(b), await state(w), `copy ${i}`);
			await b.dispose();
		}
		assert.match((await w.exec("m", "sleep 2; cat /tmp/a /tmp/b; tail -n 1 /tmp/c")).output, /^counted in [\d.]+ ms\nclocked\n/);
	});
	test("between a posix_spawn and the start of its child", async () => {
		const command = "(sleep 0.02; t spawn) > /tmp/a 2>&1 & true", first = await boot({ ...machine(), seed: 1 });
		await first.exec("m", command);
		await first.run({ for: "60ms" });
		const born = first.events.filter((e) => e.type === "call" && e.name === "clone" && e.program === "/bin/t").map((e) => e.t), w = await boot({ ...machine(), seed: 1 });
		assert.ok(born.length > 2);
		await w.exec("m", command);
		let between = 0;
		for (const t of born) for (let i = 0; i < 4; i++) {
			await w.run({ until: Math.max(w.t, t + i * 60) });
			const s = await w.snapshot(), native = (s.core.nodes.m as unknown as { host: { native: { roles: unknown[]; tasks: { role: object | null; start: object | null }[] } } }).host.native;
			if (native.roles.length && !native.tasks.some((x) => x.role)) between++;
			await using b = await s.branch();
			assert.match((await b.exec("m", "sleep 0.1; cat /tmp/a")).output, /^spawnp 0 aarch64 0\n(.*\n){3}fork: Function not implemented\n$/);
		}
		assert.ok(between, "one copy was made between the two");
	});
	test("are refused when a program has taken in too much, and are to be had again when it has ended", async () => {
		const w = await boot({ ...machine(64, { memory: 256 }), seed: 1 });
		await w.exec("m", "t eat 5 80 < /dev/urandom > /tmp/a & sleep 4");
		await assert.rejects(w.snapshot(), (e) => e instanceof SnapshotRefused && /compiled ahead of time.*64 MiB/.test(e.message));
		assert.match((await w.exec("m", "sleep 6; cat /tmp/a")).output, /^ate [0-9a-f]{16}\n$/);
		await w.snapshot();
	});
	test("what programs that have ended took in doesn't count", async () => {
		const w = await boot({ ...machine(64, { memory: 256 }), seed: 1 });
		await w.exec("m", "sleep 100 | t eat 0 & for i in 1 2 3; do t eat 0 30 < /dev/urandom; done");
		await w.snapshot();
	});
	test("zeros that the kernel wrote are in the copy", async () => {
		const w = await boot({ ...machine(), seed: 1 });
		await w.exec("m", "t wipe 1 < /dev/zero > /tmp/a & sleep 0.1");
		const b = await (await w.snapshot()).branch();
		assert.equal((await b.exec("m", "cat /tmp/a")).output, "wiped 65536, 0 left\n");
	});
	test("a copy that would go on otherwise is noticed", async () => {
		const w = await boot({ ...machine(), seed: 1 });
		await w.exec("m", "(echo one; sleep 1) | t eat 1 & true");
		await w.run({ for: "10ms" });
		const s = await w.snapshot(), log = s.core.nodes.m as unknown as { host: { native: { tasks: { pid: number; since: number; log: { nr: number; w: { b: Uint8Array }[] }[] }[] } } };
		const early = log.host.native.tasks[0]!.log, was = early.shift()!;
		await assert.rejects(s.branch(), /it did something else/);
		early.unshift(was);
		const told = log.host.native.tasks.flatMap((x) => x.log).filter((x) => x.nr === 63 && x.w.length).at(-1)!;
		told.w[0]!.b[1]! ^= 1; // what it read
		await assert.rejects(s.branch(), /its memory isn't what it was/);
		told.w[0]!.b[1]! ^= 1;
		const task = log.host.native.tasks.find((x) => x.log.includes(told))!;
		task.log.splice(task.log.indexOf(told), 1);
		await assert.rejects(s.branch(), /it did something else/);
	});
});

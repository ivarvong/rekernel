// SPDX-License-Identifier: MIT
// Programs compiled ahead of time are processes like any other: they can be seen, interrupted and ended, and they crash as others do.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { type EventOf, boot, replay, text } from "../../library/src/node.ts";
import { NotPreparable, prepare, programOf } from "../src/prepare.ts";
import { args, jq, machine, t } from "./help.ts";

const run = async (script: string, o = {}): Promise<{ code: number; output: string }> => { const w = await boot({ ...machine(), ...o }), r = await w.exec("m", script); await w.dispose(); return r; };

describe("a program", { concurrency: true }, () => {
	test("is seen as any other: its start, its calls with their data, its end", async () => {
		const w = await boot({ ...machine(), seed: 1 });
		await w.exec("m", `echo '{"a":[1,2,39]}' > /tmp/x; jq -c '.a|add' /tmp/x`);
		const mine = w.events.filter((e) => "program" in e && e.program === "/bin/jq"), start = mine.find((e) => e.type === "start")!, read = mine.find((e) => e.type === "call" && e.name === "read" && e.file === "/tmp/x")!, wrote = mine.find((e) => e.type === "call" && e.name === "writev")!;
		assert.ok(start.type === "start" && read.type === "call" && wrote.type === "call");
		assert.deepEqual(start.argv, ["jq", "-c", ".a|add", "/tmp/x"]);
		assert.ok(start.env!.includes("HOSTNAME=m"));
		assert.equal(text(read.got), `{"a":[1,2,39]}\n`);
		assert.equal(text(wrote.given), "42\n");
		assert.equal(wrote.ret, 3);
		assert.ok(mine.some((e) => e.type === "exit" && e.code === 0));
		await assert.rejects(boot({ ...machine(), watch: { compare: ["/bin/jq"] } }), /compiled ahead of time/);
	});
	test("the events are what happened, also while others run beside it", async () => {
		const w = await boot({ ...machine(64, { faults: { interrupt: { every: "300us", upTo: "100us" } } }), seed: 1 }), names = new Set<string>();
		await w.exec("m", "echo hello > /tmp/in; (t lines 20 /tmp/a & t lines 20 /tmp/b & t ledger 200 /tmp/c fast > /tmp/d & jq -n '[range(30000)] | add' > /tmp/e & (i=0; while [ $i -lt 60 ]; do echo $i >> /tmp/f; cat /tmp/in >> /tmp/g; i=$((i + 1)); done) & wait; echo done > /tmp/done) & true");
		for (let i = 0; i < 40; i++) { await w.run({ for: "1ms" }); for (const x of w.waiting) names.add(x.name); }
		assert.equal((await w.exec("m", "while ! [ -s /tmp/done ]; do sleep 0.01; done; wc -l < /tmp/a")).output, "20\n");
		const is = new Map<string, string>(), calls = w.events.filter((e): e is EventOf<"call"> => e.type === "call");
		for (const e of calls) { names.add(e.name); if (/^writev?$/.test(e.name) && /^\/tmp\/[a-g]$/.test(e.file ?? "")) is.set(e.file!, (is.get(e.file!) ?? "") + text(e.given)); if (e.name === "read" && e.program === "/bin/busybox" && e.file === "/tmp/in" && e.ret) assert.equal(text(e.got), "hello\n"); }
		for (const f of "abcdefg") assert.equal(is.get(`/tmp/${f}`), (await w.exec("m", `cat /tmp/${f}`)).output, `what was written to /tmp/${f}`);
		assert.deepEqual([...names].filter((n) => n.startsWith("call_")), []);
	});
	test("integers of any size reach the kernel", async () => assert.equal((await run("args", { machines: { m: { compiled: { "/bin/args": args } } } })).output, readFileSync(new URL("guest/args.txt", import.meta.url), "utf8")));
	test("what would go wrong later is refused at once", async () => assert.equal((await run("t refused")).output, "madvise: Invalid argument, 7\nshmat: Function not implemented\n"));
	test("a call that waits is in `waiting`", async () => {
		const w = await boot({ ...machine(), seed: 1 });
		await w.exec("m", "sleep 9 | t eat 0 & sleep 0.1");
		assert.deepEqual(w.waiting.filter((x) => x.program === "/bin/t").map((x) => [x.name, x.file?.slice(0, 5)]), [["read", "[pipe"]]);
	});
	test("time goes on while it computes, and it can be ended then", async () => {
		const w = await boot({ ...machine(), seed: 1 }), before = w.t;
		assert.deepEqual(await w.exec("m", "timeout 0.2 t spin; echo $?"), { code: 0, output: "spinning\nTerminated\n143\n" });
		assert.ok(w.t - before > 200e6 && w.t - before < 210e6);
		const ms = (n: number): Promise<number> => w.exec("m", `t count ${n}`).then((r) => parseFloat(r.output.slice(11))), [a, b] = [await ms(1e6), await ms(2e6)];
		assert.ok(a > 1 && Math.abs(b / a - 2) < 0.01, `${a} and ${b} ms`);
		await w.exec("m", "t spin & true");
		assert.equal((await w.run({ for: "50ms" })).why, "time");
	});
	test("two that compute share the CPU, and a shell still answers", async () => {
		const { output } = await run("t count 20000000 > /tmp/a & t count 20000000 > /tmp/b & sleep 0.05; echo here; wait; sleep 1; cat /tmp/a /tmp/b"), [here, a, b] = output.split("\n"), ms = (s = ""): number => parseFloat(s.slice(11));
		assert.equal(here, "here");
		assert.ok(ms(a) > 180 && ms(b) > 180, output);
	});
	test("crashes with the signals of a crash", async () => {
		assert.equal((await run("t fault far")).code, 139);
		assert.equal((await run("t deep 100000000")).code, 139);
		assert.equal((await run("t wide 100000000")).code, 139);
		for (const how of ["wild", "argv", "pid", "many"]) assert.equal((await run(`t fault ${how}`)).code, 139, how);
		assert.ok(parseInt((await run("a=$(date +%s); t fault wild; echo $(($(date +%s) - a))")).output.split("\n").at(-2)!) < 2, "a wild memset takes no years");
		assert.equal((await run("t fault abort")).code, 134);
		assert.equal((await run("t fault trap")).code, 132);
		assert.equal((await run("t fault efault")).output, "-1 Bad address\n");
		assert.equal((await run("t caught")).output, "ignored one\n");
		assert.equal((await run("t caught")).code, 138);
	});
	test("runs out of memory at the same point each time", async () => {
		const a = await run("t memory");
		assert.match(a.output, /^\d+ MiB, then Out of memory\n$/);
		assert.deepEqual(await run("t memory"), a);
		assert.ok(parseInt(a.output) < 64 && parseInt((await run("t memory", machine(200))).output) > 150);
	});
	test("starts others with posix_spawn, popen and system, and can't fork", async () => assert.equal((await run("t spawn")).output, "spawnp 0 aarch64 0\nmissing: No such file or directory\npopen: popen-42 5\nsystem: 3\nfork: Function not implemented\n"));
	test("names and arguments are bytes", async () => { const { output, code } = await run("t bytes | od -An -tx1"); assert.deepEqual([output.trim(), code], ["ff fe 7c c3 a9 0a", 0]); assert.equal((await run("t bytes")).code, 2); });
	test("mappings and the heap keep out of each other's way", async () => assert.equal((await run("t map")).output, "20000 blocks, and the mapping is the same\nthe same place, 0 left, apart\n"));
	test("setjmp and longjmp work", async () => assert.equal((await run("t jump 20000")).output, "jumped 140000\n"));
	test("an interruption comes when it is due, also in the middle of computing, and says of whom", async () => {
		const w = await boot({ ...machine(64, { faults: { interrupt: { every: "20us", upTo: "1us" } } }), seed: 1 });
		await w.exec("m", "t spin & (while :; do sleep 0.0003; done) & sleep 0.001");
		const from = w.t;
		await w.run({ for: "10ms" });
		const all = w.events.filter((e): e is EventOf<"interrupt"> => e.type === "interrupt" && e.t > from), n = all.length, of = all.filter((e) => e.program === "/bin/t").length;
		assert.ok(n > 300 && n < 700, `${n} in 10 ms`);
		assert.ok(of > n / 4 && of < n, `${of} of ${n} hit the one that computes`);
	});
	test("a long copy takes its time", async () => { const ms = parseFloat((await run("t copy 16")).output.slice(10)); assert.ok(ms > 16 && ms < 24, `${ms} ms for 256 MiB`); });
	test("many of them leave nothing behind", async () => {
		const w = await boot({ ...machine(), seed: 1, watch: { calls: false } });
		await w.exec("m", "i=0; while [ $i -lt 300 ]; do t exit 0; i=$((i + 1)); done");
		assert.equal((await w.exec("m", "t exit 5")).code, 5);
		setFlagsFromString("--expose-gc");
		await new Promise((r) => setTimeout(r, 50));
		(runInNewContext("gc") as () => void)();
		const MB = process.memoryUsage().external / 1e6; // of 300, each with 8 MiB of stack
		assert.ok(MB < 1200, `${MB} MB are still held`);
	});
});

describe("NaN", { concurrency: true }, () => {
	test("has the same bits however often and however it was compiled", async () => {
		const { output } = await run("t nan 300000");
		assert.match(output, /other than at first: 0\n/);
		assert.equal((await run("t nan 300000")).output, output);
	});
});

describe("what can't run is refused, with a reason", () => {
	test("modules", async () => {
		const wat = (...b: number[]): Uint8Array => Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...b);
		await assert.rejects(prepare(Uint8Array.of(1, 2, 3)), NotPreparable);
		await assert.rejects(prepare(wat()), /no system calls/);
		await assert.rejects(prepare(wat(1, 4, 1, 0x60, 0, 0, 2, 7, 1, 1, 0x61, 1, 0x62, 0, 0)), /needs the function "a b"/);
		const small = (param: number): Uint8Array => { // one that does nothing
			const name = (n: string): number[] => [n.length, ...Buffer.from(n)], section = (id: number, ...b: number[]): number[] => [id, b.length, ...b];
			return wat(...section(1, 2, 0x60, 7, ...Array<number>(7).fill(0x7e), 1, 0x7e, 0x60, 1, param, 0), ...section(2, 1, ...name("kw"), ...name("syscall"), 0, 0), ...section(3, 1, 1), ...section(5, 1, 4, 1), ...section(6, 1, 0x7e, 0, 0x42, 8, 0x0b),
				...section(7, 3, ...name("memory"), 2, 0, ...name("_start_c"), 0, 1, ...name("__heap_base"), 3, 0), ...section(10, 1, 2, 0, 0x0b));
		};
		assert.ok(WebAssembly.validate((await prepare(small(0x7e))) as BufferSource));
		await assert.rejects(prepare(small(0x7f)), /its exports aren't what they should be/);
		await assert.rejects(prepare(t.subarray(0, 5000)), /cut short/);
		await assert.rejects(boot({ machines: { m: { files: { "/bin/t": t } } } }), /put it into `compiled`/);
		await assert.rejects(boot({ machines: { m: { compiled: { "/bin/t": new WebAssembly.Module(t as BufferSource) } } } }), /isn't made for a machine/);
		await assert.rejects(boot({ machines: { m: { compiled: { "bin/t": t } } } }), /starts with "\/"/);
		await assert.rejects(boot(machine(8)), /needs 9 MiB before it does anything/);
		const p = await prepare(t);
		p[p.length >> 1]! ^= 1;
		await assert.rejects(prepare(p), /changed since then/);
		await assert.rejects(boot({ machines: { m: { compiled: { "/bin/t": { program: t, memory: 64 }, "/bin/u": t } } } }), /two sizes of memory/);
	});
	test("preparing it twice is preparing it once, and its bytes are always the same", async () => {
		const a = await prepare(t), b = await prepare(a);
		assert.deepEqual(a, b);
		assert.deepEqual(await prepare(t), a);
		assert.equal(programOf(await WebAssembly.compile(a))!.id.length, 40);
	});
	test("a recipe or a snapshot of another program is refused", async () => {
		const w = await boot({ ...machine(), seed: 1 });
		await w.run({ for: "5ms" });
		const r = await w.recipe();
		await assert.rejects(replay(r, machine(65)), /other machines/);
		await assert.rejects(replay(r, { machines: { m: { compiled: { "/bin/t": jq, "/bin/jq": jq } } } }), /other machines/);
	});
});

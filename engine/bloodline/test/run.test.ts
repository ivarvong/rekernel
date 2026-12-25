// SPDX-License-Identifier: MIT
// The rest: that the run doesn't change, that the processor profile is right, the calls of functions, moments and windows, and what is written for other tools.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type World, replay } from "../../library/src/node.ts";
import { type Run, allocated, bloodline, cpu, cpuPprof, curve, folded, functions, heapPprof, held, page, perfetto } from "../src/index.ts";
import { data } from "../src/view.ts";
import { PARTS, files, known, requests, server } from "./help.ts";

const end = async (w: World): Promise<string> => { const d = JSON.stringify(await w.digests()); return d; };

test("the run is the same with nobody there, with the layer, and looked at in every way, from the start and from the middle", async () => {
	const calls = ["bench.*", "bsqlite.*", "std.Vec.*"];
	const run = async (how: string): Promise<{ digest: string; events: string }> => {
		const { blood, world } = await server((b) => (how === "nobody" ? {} : how === "start" ? { layer: b.layerFor({ cpu: 7, heap: true, calls }) } : { layer: b.layer }));
		await world.exec("m", requests(3));
		if (how === "middle") blood.on(world).attach({ cpu: 1, heap: true, calls });
		await world.exec("m", requests(8));
		if (how === "middle") blood.on(world).detach();
		await world.exec("m", requests(2));
		const r = { digest: await end(world), events: JSON.stringify(world.events, (_, v) => (typeof v === "bigint" ? `${v}n` : v instanceof Uint8Array ? Buffer.from(v).toString("base64") : v)) };
		await world.dispose();
		return r;
	};
	const [first, ...others] = [await run("nobody"), await run("layer"), await run("start"), await run("middle")];
	assert.ok(first!.events.length > 1e5);
	for (const o of others) assert.ok(o.digest === first!.digest && o.events === first!.events);
});
test("and with threads that are stopped anywhere", async () => {
	for (const seed of [1, 2, 3, 4, 5, 6]) {
		const go = async (look: boolean): Promise<string> => { const { blood, world, next } = await known({ seed, every: "25us", watch: (b) => (look ? { layer: b.layer } : {}) }); if (look) blood.on(world).attach({ cpu: 3, heap: true, calls: ["known.*", "std.rt.*"] }); for (const p of PARTS.slice(0, -1)) await next(p); const d = await end(world); await world.dispose(); return d; };
		assert.equal(await go(true), await go(false), `seed ${seed}`);
	}
});

test("samples are those that rekernel's own profiler takes: the same instructions, the same callers", async () => {
	const every = 97, one = await server((b) => ({ layer: b.layerFor({ cpu: every }) })), two = await server(() => ({ profile: every }));
	for (const s of [one, two]) await s.world.exec("m", requests(6));
	const r = one.blood.on(one.world).runs[0]!, p = r.stacks.program, m = new Map<string, number>(), n = new Map<string, number>();
	for (const [k, c] of cpu(r)) { const at: number[] = []; for (let i = k; i; i = r.stacks.parent[i]!) at.push(r.stacks.at[i]!); m.set(at.join(), (m.get(at.join()) ?? 0) + c); }
	for (const s of two.world.profile().samples) if (s.program === "/bin/todo") { const k = s.stack.toReversed().map((f) => (f.file.startsWith("[") ? -1 : p.address(f.offset))).join(); n.set(k, (n.get(k) ?? 0) + s.count); }
	assert.ok(m.size > 1000);
	// Not deepEqual: when it fails, it works out how two lists of thousands differ, and runs out of memory.
	assert.equal(m.size, n.size); assert.equal([...m].filter(([k, c]) => n.get(k) !== c).length, 0);
});
test("each instruction is counted once: with a sample of every one, there are as many as the program ran", async () => {
	const { blood, world, next } = await known(), line = blood.on(world).attach({ cpu: 1, calls: ["known.*"] });
	for (const p of PARTS.slice(0, 2)) await next(p);
	const r = line.runs[0]!; assert.equal(r.samples.length, r.instructions);
	// Between the entry of a function and its return: as many samples with it on the stack as it had instructions.
	const s = r.spans.find((s) => s.fn === "known.churn")!, within = r.samples.filter((x) => x.t >= s.t && x.t < s.end);
	assert.equal(within.length, s.instructions); assert.ok(within.every((x) => [...r.stacks.walk(x.stack)].some((l) => l.fn === "known.churn")));
	for (let i = 1; i < r.samples.length; i++) assert.ok(r.samples[i]!.t > r.samples[i - 1]!.t);
	const f = functions(r, cpu(r)); assert.equal(f.reduce((n, x) => n + x.self, 0), r.samples.length); assert.ok(f.find((x) => x.fn === "known.main")!.total >= within.length);
});
test("the instructions of a call are its own thread's, whoever has the processor in between", async () => {
	const { blood, world, next } = await known({ every: "9us" }); for (const p of PARTS.slice(0, 5)) await next(p);
	const line = blood.on(world).attach({ cpu: 1, calls: ["known.part"] }); await next(PARTS[5]!); await next(PARTS[6]!); line.detach(); const r = line.runs[0]!; assert.equal(r.spans.length, 8);
	let between = 0; for (const s of r.spans) { assert.equal(r.samples.filter((x) => x.tid === s.tid && x.t >= s.t && x.t < s.end).length, s.instructions); if (s.end - s.t > s.instructions) between++; }
	assert.ok(between > 0 && new Set(r.spans.map((s) => s.tid)).size > 1);
});
test("a stack that is deeper than what is kept of it says so, and only such a one", async () => {
	const { blood, world, next } = await known(); for (const p of PARTS.slice(0, 4)) await next(p);
	const line = blood.on(world).attach({ cpu: 7, calls: ["known.deep"] }); await next(PARTS[4]!); await next(PARTS[5]!); line.detach(); const r = line.runs[0]!; let cut = 0, whole = 0, wrong = 0;
	const at = r.spans.flatMap((s) => [[s.t, 1], [s.end, -1]] as const).sort((a, b) => a[0] - b[0]); let open = 0, i = 0;
	for (const x of r.samples) { while (i < at.length && at[i]![0] <= x.t) open += at[i++]![1]; const l = [...r.stacks.walk(x.stack)].at(-1)!.fn === "[left out]"; if (l) cut++; else whole++; if (open > 130 ? !l : open < 120 && l) wrong++; }
	assert.ok(cut > 10_000 && whole > 10_000); assert.equal(wrong, 0);
});
test("calls of functions, with what they were given and gave back", async () => {
	for (const every of [undefined, "15us"] as const) {
		const { blood, world, next } = await known({ every }), line = blood.on(world).attach({ calls: ["known.*"] });
		for (const p of PARTS.slice(0, -1)) await next(p);
		const s = line.runs[0]!.spans, of = (fn: string): typeof s => s.filter((x) => x.fn === `known.${fn}`);
		assert.deepEqual(["keep", "churn", "boxes", "large", "grow", "part", "gone"].map((f) => of(f).length), [1, 1, 5, 1, 1, 8, 1]);
		assert.equal(of("churn")[0]!.result, 62252n); assert.deepEqual(of("part").map((x) => x.args[0]).sort(), [0n, 1n, 2n, 3n, 4n, 5n, 6n, 7n]);
		assert.ok(s.every((x) => x.end > x.t && x.instructions > 0 && x.instructions <= x.end - x.t)); // an instruction is a nanosecond, and others may have run in between
		await world.dispose();
	}
	assert.throws(() => blood1().layerFor({ calls: ["known.nothing"] })({ world: { on: () => {} } as never, machine: "m", observer: {} as never }), /no program has a function "known.nothing"/);
});
const blood1 = (): ReturnType<typeof bloodline> => bloodline({ "/bin/known": files("known") });

test("a function whose first instruction has to begin again is called once", async () => {
	const { blood, world, next } = await known({ every: "3us" }); for (const p of PARTS.slice(0, 2)) await next(p);
	const line = blood.on(world).attach({ cpu: 1, calls: ["std.rt.*", "known.deep"] }); for (const p of PARTS.slice(2, 7)) await next(p); line.detach();
	const r = line.runs[0]!, starts = new Map([...r.stacks.program.named("std.rt.*"), ...r.stacks.program.named("known.deep")].map((f) => [f.at, f.name])), ran = new Map<string, number>(), begun = new Map<string, number>(), one = (m: typeof ran, k: string): void => { m.set(k, (m.get(k) ?? 0) + 1); };
	for (const s of r.samples) { const f = starts.get(r.stacks.at[s.stack]!); if (f) one(ran, f); }
	for (const s of r.spans) one(begun, s.fn);
	// deep() calls itself 20,000 times, and its first instruction writes to the stack: each time that this comes to a page which isn't there yet, the kernel gets it, and the instruction begins again.
	assert.equal(begun.get("known.deep"), 20_001);
	const other = [...ran].filter(([k, n]) => begun.get(k) !== n); assert.ok(ran.size > 20 && r.spans.length > 20_000); assert.deepEqual(other, []);
});
test("a part of a run, made again from its record: what the whole look saw there", async () => {
	const { blood, world } = await server(), line = blood.on(world).attach({ cpu: 1, heap: true, calls: ["bench.*"] });
	await world.exec("m", requests(6)); line.detach();
	const all = line.runs[0]!, s = all.spans.filter((s) => s.fn.endsWith(".create_todo"))[3]!, recipe = JSON.parse(JSON.stringify(await world.recipe()));
	const b2 = bloodline({ "/bin/todo": files("todo") }), w2 = await replay(recipe, { machines: { m: { files: { "/bin/todo": files("todo").file, "/w/.keep": "" }, run: "cd /w && exec todo" } } }, { watch: { layer: b2.layerFor({ cpu: 1, heap: true }, { from: s.t, until: s.end }) } });
	const part = b2.on(w2).runs[0]!, text = (r: Run, l: Run["samples"]): string => l.map((x) => { let k = ""; for (let i = x.stack; i; i = r.stacks.parent[i]!) k += `${r.stacks.at[i]} `; return `${x.t} ${k}`; }).join("\n");
	assert.equal(await end(w2), await end(world));
	const from = s.t, to = s.end - 1;
	assert.ok(part.samples.length > 10_000);
	assert.equal(text(part, part.samples), text(all, all.samples.filter((x) => x.t >= from && x.t <= to)));
	const sizes = (r: Run): string => r.heap!.blocks.size.map((z, i) => [r.heap!.blocks.born[i], z] as const).filter(([t]) => t! >= from && t! <= to).join(" ");
	assert.ok(sizes(part).length > 100); assert.equal(sizes(part), sizes(all));
});
test("a part that begins and ends where the program only computes has all of it, and nothing else", async () => {
	const { blood, world, next } = await known(); for (const p of PARTS.slice(0, 5)) await next(p);
	const t = world.t; await next(PARTS[5]!); const all = (await blood.again(world, { cpu: 7, heap: true })).line.runs[0]!;
	for (let i = 0; i < 12; i++) {
		const from = t + Math.floor(((world.t - t) * i) / 12), until = from + [70, 2_000, 60_000][i % 3]!, r = (await blood.again(world, { cpu: 7, heap: true }, { from, until })).line.runs[0]!;
		assert.deepEqual([r.samples.length, r.samples[0]?.t, r.samples.at(-1)?.t], ((l) => [l.length, l[0]?.t, l.at(-1)?.t])(all.samples.filter((x) => x.t >= from && x.t < until)), `${from} to ${until}`);
		assert.equal(r.heap!.blocks.size.length, all.heap!.blocks.born.filter((x) => x >= from && x < until).length);
	}
});
test("a function that ends with a jump to another returns when that one does", async () => {
	const { blood, world } = await server((b) => ({ layer: b.layerFor({ calls: ["bsqlite.*", "http.*", "sql.*"] }) })); await world.exec("m", requests(3));
	const line = blood.on(world), t = world.t; await world.exec("m", "sleep 0.01"); const s = line.runs[0]!.spans.filter((x) => x.t < t); assert.ok(s.length > 5000);
	const never = new Set(s.filter((x) => x.result === undefined).map((x) => x.fn)); assert.deepEqual([...never], []); assert.ok(s.every((x) => x.depth < 60));
});
test("calls of the C library's malloc and free can be followed beside the heap", async () => {
	const { blood, world, next } = await known(), line = blood.on(world).attach({ heap: true, calls: ["malloc", "free", "malloc"] }); for (const p of PARTS.slice(0, 5)) await next(p);
	const h = line.runs[0]!.heap!, n = (fn: string): number => line.runs[0]!.spans.filter((x) => x.fn === fn).length; assert.ok(h.agrees() && h.unplaced() === 0 && h.before === 0 && n("malloc") > 100 && n("free") > 0);
});
test("a block that wasn't found isn't held, in the page as in held()", async () => {
	const { blood, world, next } = await known(), line = blood.on(world).attach({ heap: true }); await next(PARTS[0]!); const r = line.runs[0]!; r.heap!.blocks.address.fill(0, 10, 60);
	const b = (data(line, { title: "" }) as any).runs[0].blocks, still = b.size.reduce((n: number, z: number, i: number) => n + (b.died[i] < 0 ? z : 0), 0); assert.equal(still, held(r).reduce((n, a) => n + a.bytes, 0)); assert.ok(still > 0);
});
test("two copies of a program at once: each has its own blocks and its own calls", async () => {
	const { blood, world, next } = await known({ every: "50us" }), line = blood.on(world).attach({ heap: true, calls: ["known.*"] });
	// The second starts while the first waits, and does all its parts. Then the first goes on.
	await world.exec("m", "mkfifo /tmp/g; known <>/tmp/g 2>/tmp/second & while ! grep -q 'ready keep' /tmp/second; do sleep 0.001; done"); for (const p of PARTS.slice(0, 7)) await next(p);
	await world.exec("m", "while ! grep -q '15$' /tmp/second; do echo > /tmp/g; sleep 0.001; done");
	const [a, b] = line.runs; assert.equal(line.runs.length, 2);
	for (const r of [a!, b!]) { assert.ok(r.heap!.agrees()); assert.equal(r.heap!.unplaced(), 0); assert.deepEqual(["keep", "churn", "large", "grow", "part"].map((f) => r.spans.filter((x) => x.fn === `known.${f}`).length), [1, 1, 1, 1, 8]); }
	assert.equal(b!.heap!.blocks.size.length > a!.heap!.blocks.size.length, true);
});
test("a program that starts again, and one that ends, are runs of their own", async () => {
	const { blood, world } = await server(), line = blood.on(world).attach({ heap: true, cpu: 100 });
	await world.exec("m", requests(2)); await world.exec("m", "kill $(pidof todo); sleep 0.1; cd /w; todo >/dev/null 2>&1 & sleep 1"); await world.exec("m", requests(2));
	const [a, b] = line.runs; assert.equal(line.runs.length, 2);
	assert.ok(a!.to < b!.from && b!.to === Infinity && a!.pid !== b!.pid); assert.equal(a!.heap!.agrees() && b!.heap!.agrees(), true); assert.ok(b!.heap!.told.allocs > 500);
	assert.throws(() => line.memory(a!, 4096, 1), /ended/);
});

test("folded stacks, pprof files and traces hold what was seen", async (t) => {
	const { blood, world } = await server((b) => ({ layer: b.layerFor({ cpu: 100, heap: true, calls: ["bench.*"] }) }));
	await world.exec("m", requests(4)); const line = blood.on(world).detach(), r = line.runs[0]!, h = r.heap!.blocks;
	const sum = (s: string): number => s.trimEnd().split("\n").reduce((n, l) => { assert.match(l, /^todo(;[^;]+)+ \d+$/); return n + Number(l.slice(l.lastIndexOf(" ") + 1)); }, 0), bytes = h.size.reduce((n, x) => n + x, 0);
	assert.equal(sum(folded(r, cpu(r))), r.samples.length); assert.equal(sum(folded(r, allocated(r).map((a) => [a.stack, a.bytes] as const))), bytes);
	const trace = JSON.parse(perfetto(line)).traceEvents as { ph: string; cat?: string; name: string; dur?: number }[];
	assert.equal(trace.filter((e) => e.cat === "function").length, r.spans.length); assert.equal(trace.filter((e) => e.cat === "system call").length, line.events.filter((e) => e.type === "call" && e.pid === r.pid).length); 
	// The bytes held: as drawn, never wrong for as long as 100 ns.
	const drawn = trace.filter((e) => e.ph === "C") as unknown as { ts: number; args: { bytes: number } }[], c = curve(r); let k = 0, wrong = 0; assert.ok(drawn.length > 100);
	for (const [i, x] of c.entries()) { while (k + 1 < drawn.length && drawn[k + 1]!.ts * 1000 <= x.t + 0.5) k++; if ((c[i + 1]?.t ?? Infinity) - x.t >= 100 && drawn[k]!.args.bytes !== x.bytes) wrong++; }
	assert.equal(wrong, 0);
	const dir = mkdtempSync(join(tmpdir(), "bloodline-"));
	try {
		writeFileSync(join(dir, "cpu.pb"), cpuPprof(r, 100)); writeFileSync(join(dir, "heap.pb"), heapPprof(r));
		const go = (...a: string[]): string => execFileSync(process.env.GO ?? "go", ["tool", "pprof", "-symbolize=none", ...a], { cwd: dir, encoding: "utf8", maxBuffer: 1e9, stdio: ["ignore", "pipe", "ignore"] });
		let top; try { top = go("-raw", "cpu.pb"); } catch (e) { if (process.env.GO) throw e; t.diagnostic("no `go tool pprof` here, so the pprof files weren't read by another program"); return; }
		assert.match(top, /samples\/count instructions\/count/);
		assert.match(go("-top", "-unit=B", "-sample_index=alloc_space", "heap.pb"), new RegExp(`of ${bytes}B total`)); assert.match(go("-top", "-sample_index=samples", "cpu.pb"), new RegExp(`of ${r.samples.length} total`)); assert.match(go("-traces", "-lines", "heap.pb"), /create_todo|bsqlite/);
		// Who called whom, and not the other way round: memcpy() has the instructions itself, main() by way of others.
		const row = (fn: string): number[] => go("-top", "-sample_index=samples", "-nodefraction=0", "-nodecount=100000", "cpu.pb").split("\n").map((l) => l.trim().split(/\s+/)).filter((l) => l.slice(5).join(" ") === fn).map((l) => [Number(l[0]), Number(l[3])])[0]!;
		for (const fn of ["memcpy", "bench.everyday.todobackend.main"]) { const f = functions(r, cpu(r)).find((f) => f.fn === fn)!; assert.deepEqual(row(fn), [f.self, f.total], fn); }
	} finally { rmSync(dir, { recursive: true }); }
});
test("what a program prints or names can't become a part of the page", async () => {
	const p = files("todo"), blood = bloodline({ "/bin/</script><script>x()": p }), { boot } = await import("../../library/src/node.ts");
	const world = await boot({ machines: { m: { files: { "/bin/todo": p.file } } }, watch: { layer: blood.layerFor({ cpu: 100 }) } });
	const line = blood.on(world); line.events.push({ type: "output", t: 0, machine: "m", text: "</script><script>alert(1)</script>\u2028" } as never); line.runs.push({ ...({ path: "</script><b>" } as Run), pid: 1, machine: "m", from: 0, to: 1, stacks: { parent: [0], frames: () => [] } as never, heap: undefined, samples: [], spans: [], slices: [], instructions: 0, root: 0 });
	const html = page(line, { title: "</title><script>" });
	assert.equal(html.match(/<script/g)!.length, 2); assert.equal(html.match(/<\/script>/g)!.length, 2); assert.ok(!html.includes("<b>\"")); assert.ok(html.includes("\\u003c/script>\\u003cscript>alert(1)"));
});

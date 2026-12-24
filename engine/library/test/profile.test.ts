// SPDX-License-Identifier: MIT
// Where programs spend their instructions. The first program is written here, one instruction at a time, so what must come out is known without any tool.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { boot, burn, burnPie, busy, busybox, drive, one, state, tar } from "./help.ts";
import { type Profile, type World, folded, loadKernel, replay } from "../src/node.ts";
import { Elf } from "../../trace/src/symbols.ts";

/** An arm64 program of a few functions, with a symbol table. A number is an instruction, a text a jump: "bl leaf". */
function program(code: Record<string, (number | string)[]>): Uint8Array {
	const at = new Map<string, number>(), words: number[] = [], names = Object.keys(code), base = 0x400000, start = 120, enc = new TextEncoder();
	for (const [name, list] of Object.entries(code)) { at.set(name, words.length); for (const x of list) if (typeof x === "string" && x.endsWith(":")) at.set(x.slice(0, -1), words.length); else words.push(0); }
	let i = 0;
	for (const list of Object.values(code)) for (const x of list) {
		if (typeof x === "number") { words[i++] = x; continue; }
		if (x.endsWith(":")) continue;
		const [op, to] = x.split(" ") as [string, string], d = at.get(to)! - i;
		words[i++] = (op === "bl" ? 0x94000000 | (d & 0x3ffffff) : op === "b.ne" ? 0x54000001 | (d & 0x7ffff) << 5 : op === "cbz" ? 0xb4000000 | (d & 0x7ffff) << 5 : /* adr x10 */ 0x1000000a | (d & 0x7ffff) << 5) >>> 0;
	}
	const text = start + 4 * words.length, strings = enc.encode(`\0${names.join("\0")}\0`), syms = text + (-text & 7), str = syms + 24 * (names.length + 1), sections = str + strings.length + (-(str + strings.length) & 7), b = new Uint8Array(sections + 3 * 64), dv = new DataView(b.buffer);
	const u = (o: number, ...v: number[]): void => v.forEach((x, k) => dv.setBigUint64(o + 8 * k, BigInt(x), true));
	b.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]); dv.setUint16(16, 2, true); dv.setUint16(18, 183, true); dv.setUint32(20, 1, true);
	u(24, base + start, 64, sections); [64, 56, 1, 64, 3, 0].forEach((x, k) => dv.setUint16(52 + 2 * k, x, true));
	dv.setUint32(64, 1, true); dv.setUint32(68, 5, true); u(72, 0, base, base, b.length, b.length, 0x10000);
	words.forEach((w, k) => dv.setUint32(start + 4 * k, w, true));
	names.forEach((n, k) => { const o = syms + 24 * (k + 1); dv.setUint32(o, names.slice(0, k).reduce((x, y) => x + enc.encode(y).length + 1, 1), true); b[o + 4] = 0x12; dv.setUint16(o + 6, 1, true); u(o + 8, base + start + 4 * at.get(n)!); });
	b.set(strings, str);
	dv.setUint32(sections + 64 + 4, 2, true); u(sections + 64 + 16, 0, syms, str - syms); dv.setUint32(sections + 64 + 40, 2, true); dv.setUint32(sections + 128 + 4, 3, true); u(sections + 128 + 16, 0, str, strings.length);
	return b;
}
const x0 = (n: number): number => (0xd2800000 | n << 5) >>> 0, push = 0xa9bf7bfd, pop = 0xa8c17bfd, ret = 0xd65f03c0;
const tiny = program({
	_start: ["bl light", "bl heavy", "bl again", x0(200), "bl deep", x0(0), 0xd2800ba8 /* movz x8, #93: exit */, 0xd4000001],
	leaf: ["loop:", 0xf1000400 /* subs x0, x0, #1 */, "b.ne loop", ret],
	light: [push, x0(1000), "bl leaf", pop, ret],
	// It writes to a page that isn't there yet, so that instruction begins twice.
	heavy: [push, 0xd14023ff /* sub sp, sp, #32768 */, 0xf90003ff /* str xzr, [sp] */, 0x914023ff /* add sp, sp, #32768 */, x0(3000), "bl leaf", pop, ret],
	// As longjmp does: far() leaves for good, and its caller goes on. At its last instruction nothing says any more who called it.
	again: [push, 0x910003e9 /* mov x9, sp */, "adr back", "bl far", 0xd503201f /* nop, never run */, "back:", x0(500), "bl leaf", pop, ret],
	far: [push, 0x9100013f /* mov sp, x9 */, 0xaa0a03fe /* mov x30, x10 */, 0xd61f03c0 /* br x30 */],
	deep: [push, "cbz end", 0xd1000400 /* sub x0, x0, #1 */, "bl deep", "end:", pop, ret],
});
/** Makes a process two calls deep, with fork(), then with vfork(), which glibc tells where the stack is and musl doesn't. The child of the first goes back through the calls. Before all that, a longjmp: gone() is over then, but its call is still in the list. */
const forks = program({
	_start: ["bl outer", x0(0), 0xd2800ba8, 0xd4000001],
	outer: [push, "bl forker", pop, ret],
	forker: [push, 0x910003e9 /* mov x9, sp */, "adr on", "bl gone", 0xd503201f, "on:", x0(17) /* SIGCHLD */, 0xd2800001 /* movz x1, #0 */, "bl clone", "cbz fork", x0(0x4111) /* SIGCHLD, CLONE_VM, CLONE_VFORK */, 0x910003e1 /* mov x1, sp */, "bl clone", "cbz glibc", x0(0x4111), 0xd2800001, "bl clone", "cbz musl", pop, ret,
		"fork:", x0(1000), "bl größe", pop, ret, "glibc:", x0(3000), "bl inner", x0(0), 0xd2800ba8, 0xd4000001, "musl:", x0(500), "bl größe", x0(0), 0xd2800ba8, 0xd4000001],
	inner: [push, "bl größe", pop, ret],
	clone: [0xd2801b88 /* movz x8, #220 */, 0xd4000001, ret],
	größe: ["loop:", 0xf1000400, "b.ne loop", ret],
	gone: [push, 0x9100013f, 0xaa0a03fe, 0xd61f03c0],
});
const lines = (p: Profile, of: string): Record<string, number> => Object.fromEntries(folded(p).split("\n").filter((l) => l.startsWith(`${of};`)).map((l) => [l.slice(of.length + 1, l.lastIndexOf(" ")), Number(l.slice(l.lastIndexOf(" ") + 1))]));
const spec = (o: object = {}): Parameters<typeof boot>[0] => ({ machines: { m: { files: { "/bin/tiny": tiny, "/bin/burn": burn } } }, ...o });
const total = (p: Profile): number => p.samples.reduce((n, s) => n + s.count, 0);

describe("profile", { concurrency: 2 }, () => {
	test("every instruction counts once, where it ran, with the calls that led there", async () => {
		await using w = await boot(spec({ watch: { profile: 1 } }));
		await w.exec("m", "tiny");
		const { deep = 0, ...of } = Object.entries(lines(w.profile(), "tiny")).reduce<Record<string, number>>((o, [k, n]) => { const at = k.endsWith(";deep") ? "deep" : k; o[at] = (o[at] ?? 0) + n; return o; }, {});
		assert.deepEqual(of, { _start: 8, "_start;light": 5, "_start;light;leaf": 2001, "_start;heavy": 8, "_start;heavy;leaf": 6001, "_start;again": 8, "_start;again;far": 3, "_start;far": 1, "_start;again;leaf": 1001 });
		assert.equal(deep, 201 * 6 - 2);
		// The kernel keeps the 128 outermost calls of a thread.
		const deepest = w.profile().samples.filter((s) => s.program === "/bin/tiny" && s.stack.some((f) => f.file === "[left out]"));
		assert.ok(deepest.length > 0 && deepest.every((s) => s.stack.length === 130 && s.stack[0]!.name === "_start" && s.stack[128]!.file === "[left out]" && s.stack[129]!.name === "deep"));
		assert.deepEqual(w.profile().samples.find((s) => s.stack.at(-1)!.name === "far")!.stack.map((f) => [f.file, f.offset]), [["/bin/tiny", 120 + 4 * 2], ["/bin/tiny", 120 + 4 * 27], ["/bin/tiny", 120 + 4 * 33]], "where each of them is, or calls");
		await using v = await boot(spec({ watch: { profile: 1 } }));
		await v.exec("m", "tiny");
		await v.snapshot();
		assert.equal(folded(v.profile()), folded(w.profile()));
	});
	test("one sample in so many instructions, also of a loop that is as long, and it says what a Go program does on its stacks", async () => {
		await using w = await boot(spec({ watch: { profile: 2000, programs: ["/bin/burn"] } }));
		await w.exec("m", "tiny; burn");
		const p = w.profile(), of = lines(p, "burn"), light = of["main.main.func1;main.light;main.leaf"]!, heavy = of["main.main.func1;main.heavy;main.leaf"]!;
		// The loop has 4 instructions or so, and that is all that its length needs: the shares are what counts.
		assert.ok(light > 400 && Math.abs(heavy / light - 3) < 0.03, `${light} and ${heavy}`);
		assert.equal(total({ ...p, samples: p.samples.filter((s) => s.program !== "/bin/burn") }), 0, "programs that weren't asked for");
		assert.ok(!Object.keys(of).some((k) => /runtime\.goexit(;|$)|\[no file\]/.test(k)));
		assert.ok(Object.keys(of).some((k) => /^runtime\.rt0_go;/.test(k)) && !Object.keys(of).some((k) => /;runtime\.(mstart|rt0_go)(;|$)/.test(k)), "nothing is beyond the end of a stack");
		await using v = await boot(spec({ watch: { profile: 2 } })); // the loop of leaf()
		await v.exec("m", "tiny");
		const at = v.profile().samples.filter((s) => s.stack.map((f) => f.name).join() === "_start,heavy,leaf").map((s) => s.count);
		assert.ok(at.length === 3 && at[0]! + at[1]! + at[2]! === 3001 || at.length === 2 && at.every((n) => n > 1200), `one of the two instructions hides: ${at}`);
	});
	test("a run is the same with it and without, and its profile the same each time, whatever was done in between", async () => {
		for (const make of [one, busy]) {
			const drove = async (watch: object, cut: boolean): Promise<World> => { const w = await boot({ ...make(), seed: 5, watch }); return drive(w, cut ? () => [0.2, 0.7] : undefined); };
			const [plain, a, b] = await Promise.all([drove({}, false), drove({ profile: 700 }, false), drove({ profile: 700 }, true)]);
			assert.equal(await state(a), await state(plain)); assert.equal(await state(b), await state(plain));
			assert.ok(total(a.profile()) > 1000);
			assert.equal(folded(b.profile()), folded(a.profile()));
			const again = await replay(await plain.recipe(), make(), { watch: { profile: 700 } });
			assert.deepEqual(again.profile(), a.profile());
			for (const w of [plain, a, b, again]) await w.dispose();
		}
	});
	test("a branch gives the samples that the original gives from there on", async () => {
		const s = { ...one(), watch: { profile: 100 } }, w = await boot(s);
		await w.run({ for: "3ms" });
		const moment = await w.snapshot(), before = w.profile(), late = await (await boot({ ...one(), watch: {} }).then(async (x) => { await x.run({ for: "3ms" }); return x.snapshot(); })).branch({ watch: { profile: 100 } }), b = await moment.branch();
		for (const x of [w, b, late]) await x.run({ for: "2ms" });
		const sum = (p: Profile[]): Record<string, number> => p.flatMap((q) => q.samples).reduce<Record<string, number>>((o, x) => { const k = JSON.stringify([x.program, x.stack]); o[k] = (o[k] ?? 0) + x.count; return o; }, {});
		assert.ok(total(b.profile()) > 100);
		assert.deepEqual(sum([before, b.profile()]), sum([w.profile()]));
		assert.equal(folded(late.profile()), folded(b.profile()));
		const back = await w.rewind("5ms");
		const all = sum([back.profile()]);
		assert.ok(Object.entries(sum([before])).every(([k, n]) => all[k]! >= n), "a rewound world's profile is of all of the run");
		for (const x of [w, b, late, back]) await x.dispose();
	});
	test("the samples of a program are the same whoever else is looked at", async () => {
		const of = async (programs?: string[]): Promise<string[]> => { await using w = await boot(spec({ watch: { profile: 1000, programs } })); await w.exec("m", "for i in 1 2 3 4; do burn & tiny; done; wait"); return folded(w.profile()).split("\n").filter((l) => l.startsWith("burn;")); };
		const [all, only] = await Promise.all([of(), of(["/bin/burn"])]);
		assert.ok(all.length > 50);
		assert.deepEqual(only, all);
	});
	test("a program that starts another, and names from a library, its file, or none", async () => {
		const files = { "bin/sh": busybox(), "bin/tiny": tiny };
		await using w = await boot({ machines: { a: { root: tar(files) }, b: {} }, watch: { profile: 1 } });
		await w.exec("a", "exec tiny");
		const text = folded(w.profile());
		assert.match(text, /^a;tiny;_start;heavy;leaf 6001$/m);
		assert.doesNotMatch(text, /^a;tiny;.*\[(sh|busybox)\]/m, "the last instruction before exec was the shell's");
		assert.match(text, /^a;(sh|busybox);\[(sh|busybox)\]/m);
	});
	test("the child of a fork or a vfork has the calls around it, and names are UTF-8", async () => {
		await using w = await boot({ machines: { m: { files: { "/bin/forks": forks } } }, watch: { profile: 1 } });
		await w.exec("m", "forks; sleep 0.1");
		assert.deepEqual(lines(w.profile(), "forks"), {
			_start: 7, "_start;outer": 6, "_start;outer;forker": 18 + 5 + 6 + 6 /* the parent, then each child */, "_start;outer;forker;gone": 3, "_start;outer;gone": 1, "_start;outer;forker;clone": 9 + 3,
			"_start;outer;forker;größe": 2001 + 1001, "_start;outer;forker;inner": 4, "_start;outer;forker;inner;größe": 6001,
		});
	});
	test("mistakes are said", async () => {
		for (const profile of [0, 1.5, -1, NaN, "1000", true]) await assert.rejects(boot(spec({ watch: { profile } })), /watch\.profile: one sample in so many instructions/);
		await using w = await boot(spec());
		assert.throws(() => w.profile(), /nobody has looked/);
		const { sampler: _, ...kernel } = await loadKernel();
		await assert.rejects(boot(spec({ kernel, watch: { profile: 1000 } })), /without a `sampler`/);
		await using v = await boot(spec({ watch: { profile: 1000 } }));
		const going = v.run({ for: "1ms" });
		assert.throws(() => v.profile(), /running/);
		await going;
	});
	test("a stripped Go program with C code before its own has the right names, and a name ends where its section does", () => {
		const dv = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.length), n = (b: Uint8Array, o: number): number => Number(dv(b).getBigUint64(o, true)), put = (b: Uint8Array, o: number, x: number): void => dv(b).setBigUint64(o, BigInt(x), true);
		const section = (b: Uint8Array, name: string): number => { const sh = n(b, 40), names = n(b, sh + 64 * dv(b).getUint16(62, true) + 24); for (let p = sh; ; p += 64) { const o = names + dv(b).getUint32(p, true); if (new TextDecoder().decode(b.subarray(o, o + name.length + 1)) === `${name}\0`) return p; } };
		const all = (e: Elf): string => { let s = ""; for (let o = from; o < from + size; o += 256) s += `${e.func(o)?.name} ${e.go(o)}\n`; return s; };
		const text = section(burn, ".text"), table = n(burn, section(burn, ".gopclntab") + 24), start = n(burn, text + 16), from = n(burn, text + 24), size = n(burn, text + 32), right = all(Elf.of(burn)!);
		assert.match(right, /^main\.leaf|\nmain\./);
		// The linker of C puts its own start-up code first, so .text begins before Go does.
		const mixed = new Uint8Array(burn);
		put(mixed, text + 16, start - 320); put(mixed, text + 24, from - 320); put(mixed, text + 32, size + 320);
		assert.ok(all(Elf.of(mixed)!) === right, "from runtime.moduledata");
		const module = mixed.slice(), old = mixed.slice();
		for (let p = Math.ceil((from + size) / 8) * 8, at = n(burn, section(burn, ".gopclntab") + 16); p + 8 <= burn.length; p += 8) if (n(burn, p) === at) for (const b of [module, old]) put(b, p, 0);
		put(old, table + 24, start);
		assert.ok(all(Elf.of(old)!) === right, "from the table, where older versions of Go say it");
		assert.ok(all(Elf.of(module)!) !== right, "this test sees a wrong start");
		// The linker of C leaves the addresses of a position-independent program to the relocations: here only they are left, and then not even they.
		const pie = new Uint8Array(burnPie), sh = section(pie, ".text"), code = n(pie, sh + 24), names = (e: Elf): string => { let s = ""; for (let o = code; o < code + n(burnPie, sh + 32); o += 256) s += `${e.func(o)?.name} ${e.go(o)}\n`; return s; }, was = names(Elf.of(pie)!), of = n(pie, section(pie, ".gopclntab") + 16), data = section(pie, ".go.module"), rela = section(pie, ".rela");
		put(pie, sh + 16, n(pie, sh + 16) - 320); put(pie, sh + 24, code - 320); put(pie, sh + 32, n(pie, sh + 32) + 320);
		pie.fill(0, n(pie, data + 24), n(pie, data + 24) + n(pie, data + 32));
		assert.ok(names(Elf.of(pie)!) === was, "from the relocations");
		for (let p = n(pie, rela + 24), end = p + n(pie, rela + 32); p < end; p += 24) if (n(pie, p + 16) === of) put(pie, p + 16, 0);
		assert.ok(names(Elf.of(pie)!) !== was);
		const sections = n(tiny, 40), last = Elf.of(tiny)!.func(sections - 1)!, more = new Uint8Array(tiny.length + 64), syms = n(tiny, sections + 64 + 24), count = n(tiny, sections + 64 + 32) / 24;
		assert.equal(last.name, "deep");
		more.set(tiny); dv(more).setUint16(60, 4, true); put(more, tiny.length + 16, 0x400000 + last.offset); put(more, tiny.length + 24, last.offset); put(more, tiny.length + 32, 28);
		dv(more).setUint16(syms + 24 * (count - 1) + 6, 3, true);
		assert.deepEqual([Elf.of(more)!.func(last.offset + 24)?.name, Elf.of(more)!.func(last.offset + 28)], ["deep", undefined]);
	});
	test("a file with broken tables has no names, and isn't the end of a run", () => {
		let r = 7;
		const below = (n: number): number => (r = (r * 1103515245 + 12345) % 2147483648) % n;
		assert.deepEqual([Elf.of(new Uint8Array(200)), Elf.of(tiny)!.func(120)?.name, Elf.of(burn)!.isGo], [undefined, "_start", true]);
		for (let i = 0; i < 300; i++) for (const whole of [tiny, burn.subarray(0, 4096)]) {
			const b = new Uint8Array(whole.subarray(0, i % 3 ? whole.length : 64 + below(whole.length - 64))); // slice() of a Buffer isn't a copy
			for (let k = 0; k < 4; k++) b[below(2) ? below(120) : below(b.length)] = below(256);
			const e = Elf.of(b);
			for (let k = 0; k < 9; k++) { const o = below(b.length); e?.func(o); e?.go(o); }
		}
	});
	test("the command writes one", async () => {
		const at = (f: string): string => fileURLToPath(new URL(`../${f}`, import.meta.url)), dir = mkdtempSync(join(tmpdir(), "profile-")), file = join(dir, "x.folded");
		const out = await new Promise<string>((ok) => execFile(process.execPath, [at("src/cli.ts"), "show", at("examples/counter.ts"), "30", "--last", "1", "--profile", file], { env: { ...process.env, NODE_TEST_CONTEXT: undefined } }, (_, o, e) => ok(o + e)));
		assert.match(out, /The profile: .*x\.folded/);
		assert.match(readFileSync(file, "utf8"), /^busybox;(\[busybox\];)*\[busybox\] \d+\n/);
		rmSync(dir, { recursive: true });
	});
});

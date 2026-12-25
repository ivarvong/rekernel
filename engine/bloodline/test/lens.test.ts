// SPDX-License-Identifier: MIT
// The lens alone: which instructions write, where to and how much, held against what the ARM manual says of each form, and which of these writes it tells of.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

type Told = [area: number, ea: number, size: number];
const X = 4096, BASE = 0x10000000;
function lens() {
	const memory = new WebAssembly.Memory({ initial: 1 }), told: Told[] = [], x = new BigUint64Array(memory.buffer, X, 32), none = (): void => {};
	const m = new WebAssembly.Module(readFileSync(new URL("../wasm/lens.wasm", import.meta.url)));
	const ex = new WebAssembly.Instance(m, { env: { memory }, next: { enter: () => 0, insn: none, leave: none }, host: { enter: none, left: none, sample: none, undo: none, edge: none, at: none, wrote: (a: number, ea: number, size: number) => { told.push([a, ea, size]); } } }).exports as any;
	ex.looks(0, 0, 1); ex.task(1); ex.enter(BigInt(X), 0n, 0n);
	const run = (word: number): Told[] => { told.length = 0; ex.insn(0x1000n, word | 0); ex.insn(0x1004n, 0xd503201f | 0); return [...told]; }; // the second is a NOP: a write is told before the next instruction
	return { ex, x, run, own: new Uint8Array(ex.own.buffer) };
}
/** Encoded by GNU as 2.42. [word, text, offset from x0, bytes, if it isn't exact: the lens may say more] */
const STORES: [number, string, number, number, true?][] = [
	[0xa9010801, "stp x1, x2, [x0, #16]", 16, 16], [0xa9bf0801, "stp x1, x2, [x0, #-16]!", -16, 16], [0xa8820801, "stp x1, x2, [x0], #32", 0, 16], [0x293f0801, "stp w1, w2, [x0, #-8]", -8, 8],
	[0xad010801, "stp q1, q2, [x0, #32]", 32, 32], [0x6d008801, "stp d1, d2, [x0, #8]", 8, 16], [0xa8030801, "stnp x1, x2, [x0, #48]", 48, 16],
	[0xf9000c01, "str x1, [x0, #24]", 24, 8], [0xf81f8c01, "str x1, [x0, #-8]!", -8, 8], [0xf8008401, "str x1, [x0], #8", 0, 8], [0xf81e8001, "stur x1, [x0, #-24]", -24, 8], [0x3c9f9001, "stur q1, [x0, #-7]", -7, 16],
	[0xb9000c01, "str w1, [x0, #12]", 12, 4], [0x39000c01, "strb w1, [x0, #3]", 3, 1], [0x79000c01, "strh w1, [x0, #6]", 6, 2], [0x3d801001, "str q1, [x0, #64]", 64, 16], [0xfd001401, "str d1, [x0, #40]", 40, 8],
	[0xf8236801, "str x1, [x0, x3]", 16, 8], [0xf8237801, "str x1, [x0, x3, lsl #3]", 128, 8], [0xf8235801, "str x1, [x0, w3, uxtw #3]", 128, 8], [0xf824c801, "str x1, [x0, w4, sxtw]", -16, 8], [0x3ca37801, "str q1, [x0, x3, lsl #4]", 256, 16],
	[0x390017e1, "strb w1, [sp, #5]", 1005, 1], [0xf900241f, "str xzr, [x0, #72]", 72, 8], [0xc89ffc01, "stlr x1, [x0]", 0, 8, true], [0x089ffc01, "stlrb w1, [x0]", 0, 1, true], [0xc8057c01, "stxr w5, x1, [x0]", 0, 8, true], [0xc8258801, "stlxp w5, x1, x2, [x0]", 0, 16, true],
	[0xc8a17c02, "cas x1, x2, [x0]", 0, 8, true], [0x48227c04, "casp x2, x3, x4, x5, [x0]", 0, 16, true], [0xf8210002, "ldadd x1, x2, [x0]", 0, 8], [0xf8218002, "swp x1, x2, [x0]", 0, 8], [0xd91f0001, "stlur x1, [x0, #-16]", -16, 8, true],
	[0x4c00a001, "st1 {v1.16b-v2.16b}, [x0]", 0, 32, true], [0x4d008401, "st1 {v1.d}[1], [x0]", 0, 8, true], [0x4c9f7001, "st1 {v1.16b}, [x0], #16", 0, 16, true], [0xd50b7426, "dc zva, x6", 64, 64], [0xf8008801, "sttr x1, [x0, #8]", 8, 8],
];
const OTHERS: [number, string][] = [
	[0xa9410801, "ldp x1, x2, [x0, #16]"], [0xf9400c01, "ldr x1, [x0, #24]"], [0xf85e8001, "ldur x1, [x0, #-24]"], [0xb9800801, "ldrsw x1, [x0, #8]"], [0x3dc01001, "ldr q1, [x0, #64]"], [0xc8dffc01, "ldar x1, [x0]"], [0xc85f7c01, "ldxr x1, [x0]"],
	[0x4c407001, "ld1 {v1.16b}, [x0]"], [0xf8636801, "ldr x1, [x0, x3]"], [0xf9800400, "prfm pldl1keep, [x0, #8]"], [0x8b020020, "add x0, x1, x2"],
];
const regs = (x: BigUint64Array): void => { x[0] = BigInt(BASE); x[1] = 7n; x[2] = 9n; x[3] = 16n; x[4] = 0xfffffff0n; x[6] = BigInt(BASE + 100); x[31] = BigInt(BASE + 1000); };

test("each form of a store: where, and how much", () => {
	const l = lens(); regs(l.x); l.own.fill(1, 16, 16 + 512); l.ex.tls(BASE - 1024, 4096);
	for (const [w, text, offset, bytes, more] of STORES) {
		const t = l.run(w); assert.equal(t.length, 1, text); const [area, ea, size] = t[0]!;
		assert.equal(area, 1, text); if (more) assert.ok(ea <= BASE + offset && ea + size >= BASE + offset + bytes, `${text}: ${ea - BASE}, ${size}`); else assert.deepEqual([ea - BASE, size], [offset, bytes], text);
	}
	for (const [w, text] of OTHERS) assert.deepEqual(l.run(w), [], text);
	assert.deepEqual(l.run(0xd51bd041).map((t) => t[0]), [5], "msr tpidr_el0, x1");
});
test("of the thread block it tells of the words that are watched, and of all writes that touch one, wherever they begin", () => {
	const l = lens(), forms: [number, number][] = [[0x39000001, 1], [0x79000001, 2], [0xb9000001, 4], [0xf9000001, 8], [0xa9000801, 16], [0x3d800001, 16]]; // strb, strh, str w, str x, stp x, str q: all [x0]
	regs(l.x); l.ex.tls(BASE, 128); let yes = 0;
	for (const k of [0, 3, 15]) {
		l.own.fill(0, 0, 200); l.own[16 + k] = 1;
		for (const [w, size] of forms) for (let at = -24; at < 160; at++) {
			l.x[0] = BigInt(BASE + at); const touches = at < 8 * k + 8 && at + size > 8 * k, t = l.run(w);
			assert.equal(t.length, +touches, `${size} bytes at ${at}, word ${k}`); yes += +touches;
		}
	}
	assert.ok(yes > 100);
});
test("of the others: the whole table, and of slabs what is in their headers", () => {
	const l = lens(), S = 16384; regs(l.x); l.ex.ext(BASE + 65536, 256); l.ex.slabs(BASE + 4 * S, 2 * S); l.ex.tls(0, 0); l.ex.ext(BASE, 256); l.ex.root(BASE + 9 * S, 16);
	for (let at = -20; at < 280; at++) { l.x[0] = BigInt(BASE + at); assert.deepEqual(l.run(0xa9000801).map((t) => t[0]), at < 256 && at + 16 > 0 ? [2] : [], `table ${at}`); }
	for (const s of [4, 5]) for (let at = 0; at < S - 16; at += at < 500 ? 1 : 101) { l.x[0] = BigInt(BASE + s * S + at); const t = l.run(0xa9000801).map((t) => t[0]); if (at < 384 && at + 16 > 24) assert.deepEqual(t, [3], `slab ${at}`); else assert.deepEqual(t, [], `slab ${at}`); }
	for (const at of [6 * S, 3 * S + 40]) { l.x[0] = BigInt(BASE + at); assert.deepEqual(l.run(0xa9000801), []); }
	for (let at = -20; at < 20; at++) { l.x[0] = BigInt(BASE + 9 * S + at); assert.equal(l.run(0xf9000001).length, +(at < 16 && at + 8 > 0), `root ${at}`); }
});

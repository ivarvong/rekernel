// SPDX-License-Identifier: MIT
// Moments that the programs come to too seldom, made by hand: a memory with two threads' lists in it, and what heap.ts makes of the writes to it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CHUNK, CLASS, HEADER, Heap, L1, SIZES, SLAB, SLAB_HI, SLAB_LO, type Thread } from "../src/heap.ts";

const at = { rt: 0x100, allocs: 0x10, bytes: 0x18, root: 0x900000 }, HEAD_0 = at.rt + 8;
class Memory {
	words = new Map<number, number>();
	read = Object.assign((a: number): number => this.words.get(a) ?? 0, { u32: (a: number): number => { const v = this.words.get(a - (a % 8)) ?? 0; return a % 8 ? Math.floor(v / 2 ** 32) : v % 2 ** 32; } });
	heap = new Heap(this.read, at);
	thread(tid: number): Thread { return { tid, tls: tid * 0x10000, cells: undefined, asked: undefined, owed: [], redo: 0 }; }
	/** An instruction of the thread's writes a word of its block. */
	write(th: Thread, offset: number, v: number, stack = 0, told = true): void { this.words.set(th.tls + offset, v); if (told) this.heap.tls(th, th.tls + offset, 8, 1, () => stack); }
	/** The free block's first word: where the next one is, mixed with its own address. */
	link(b: number, next: number): void { this.words.set(b, Number(BigInt(next) ^ BigInt(Math.floor(b / 4096)))); }
}
test("two threads are each stopped between the list and the counter, and the first goes on first", () => {
	const m = new Memory(), a = m.thread(1), b = m.thread(2), A = 0x500000, B = 0x600000;
	for (const [th, x] of [[a, A], [b, B]] as const) { m.link(x, x + 64); m.link(x + 64, 0); m.words.set(th.tls + HEAD_0, x); m.heap.begin(th); }
	m.write(a, HEAD_0, A + 64); m.write(b, HEAD_0, B + 64);
	m.write(a, at.bytes, SIZES[0]!, 11); m.write(b, at.bytes, SIZES[0]!, 22);
	assert.deepEqual(m.heap.blocks.address, [A, B]); assert.deepEqual(m.heap.blocks.stack, [11, 22]); assert.deepEqual(m.heap.blocks.tid, [1, 2]);
});
test("a block of the C library's that lies between two chunks isn't a slab, whatever is in it", () => {
	const m = new Memory(), th = m.thread(1), chunk = 5 * CHUNK, L2 = 0x800000; m.heap.begin(th);
	m.words.set(at.root + SLAB_LO, chunk); m.words.set(at.root + SLAB_HI, chunk + 3 * CHUNK); m.words.set(at.root + L1, L2); m.words.set(L2, 2 ** 5 + 2 ** 7); // the 5th and the 7th MiB are chunks, the 6th isn't
	const go = (s: number): number => { // a slab of class 0 begins, and gives its first block
		m.words.set(s + 24, HEADER); m.heap.slab(th, s + 24, 8, 1); m.words.set(s + CLASS, 1); m.heap.slab(th, s + CLASS, 8, 1); m.words.set(s + 24, HEADER + 32); m.heap.slab(th, s + 24, 8, 1);
		const was = th.cells!.bytes, n = m.heap.blocks.address.length; m.write(th, at.bytes, was + 32); return m.heap.blocks.address[n]!;
	};
	assert.equal(go(chunk + CHUNK + SLAB), 0); th.owed.length = 0;
	assert.equal(go(chunk + SLAB), chunk + SLAB + HEADER); assert.equal(go(chunk + 2 * CHUNK + SLAB), chunk + 2 * CHUNK + SLAB + HEADER);
});
test("an allocation that nobody told of shows", () => {
	const m = new Memory(), th = m.thread(1); m.heap.begin(th);
	const one = (n: number, told: boolean): boolean => { m.write(th, at.allocs, n, 0, told); m.write(th, at.bytes, 32 * n, 0, told); m.heap.tally(th); return m.heap.agrees(); };
	assert.equal(one(1, true), true); assert.equal(one(2, false), false); assert.deepEqual(m.heap.told, { allocs: 2, bytes: 64 }); assert.deepEqual(m.heap.seen, { allocs: 1, bytes: 32 });
	// And one whose size nobody told of, though its number was.
	const m2 = new Memory(), u = m2.thread(1); m2.heap.begin(u); m2.write(u, at.allocs, 1); m2.write(u, at.bytes, 32); m2.heap.tally(u); assert.ok(m2.heap.agrees()); m2.write(u, at.bytes, 40, 0, false); m2.heap.tally(u); assert.equal(m2.heap.agrees(), false);
});
test("a block from before the look that goes back to the C library is counted", () => {
	const m = new Memory(), th = m.thread(1); m.heap.begin(th); m.heap.ask(th, "free", [0x700000], 0x9000, 0x400, 1, () => 0); assert.equal(m.heap.before, 1);
});
test("a thread with the number of one that has ended is another thread, and one whose block is gone has lost nothing", () => {
	const m = new Memory(), a = m.thread(1); m.heap.begin(a); m.write(a, at.allocs, 1); m.write(a, at.bytes, 32); m.heap.tally(a); assert.ok(m.heap.same(a));
	m.words.set(a.tls + at.allocs, 0); m.words.set(a.tls + at.bytes, 0); assert.ok(!m.heap.same(a)); // line.ts then begins anew
	const b = m.thread(1); m.heap.begin(b); m.write(b, at.allocs, 1); m.write(b, at.bytes, 64); m.heap.tally(b); assert.deepEqual(m.heap.told, { allocs: 2, bytes: 96 }); assert.ok(m.heap.agrees()); assert.equal(m.heap.blocks.size.length, 2);
});

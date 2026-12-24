// SPDX-License-Identifier: MIT
// What a power cut leaves of a disk, and which parts of a file system it never tears.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Disk } from "../../machine/src/disk.ts";
import { blankDisk, superblocks } from "../src/guest.ts";

const filled = (n: number, x: number): Uint8Array => new Uint8Array(n).fill(x);
/** Which of the sectors from `from` on hold `x`. */
const has = (d: Disk, from: number, n: number, x: number): string => { const b = new Uint8Array(n * 512); d.read(from, b); return Array.from({ length: n }, (_, i) => +(b[i * 512] === x)).join(""); };

test("the superblocks of our own disk, and the mark of a mount in an image that has one", async () => {
	const blank = await blankDisk(), [first, journal, ...more] = superblocks(blank);
	assert.deepEqual([first, more], [[1024, 2048], []]);
	assert.deepEqual([...blank.subarray(journal![0], journal![0] + 4)], [0xc0, 0x3b, 0x39, 0x98], "a journal begins there");
	const other = blank.slice(), dv = new DataView(other.buffer);
	dv.setUint32(1024 + 0x60, dv.getUint32(1024 + 0x60, true) | 0x100, true);
	dv.setBigUint64(1024 + 0x168, 77n, true);
	assert.deepEqual(superblocks(other), [first, journal, [77 * 4096, 77 * 4096 + 1024]]);
	assert.deepEqual([superblocks(filled(4096, 7)), superblocks(filled(100, 0))], [[], []]);
});
test("a cut tears any sector but those of a superblock, and loses nothing that was flushed", () => {
	const seen = new Set<string>(), around = new Set<string>();
	for (let seed = 0; seed < 300; seed++) {
		const d = new Disk({ base: filled(16384, 0), whole: [[1024, 2048]] });
		d.write(4096, filled(4096, 9));
		d.flush();
		d.write(0, filled(4096, 1));
		const after = d.powerLoss(seed);
		seen.add(has(after, 1024, 2, 1));
		around.add(has(after, 0, 2, 1)); around.add(has(after, 2048, 2, 1));
		assert.equal(has(after, 4096, 8, 9), "11111111");
	}
	assert.deepEqual([[...seen].sort(), [...around].sort()], [["00", "11"], ["00", "01", "10", "11"]]);
});
test("the disk's cache holds what it holds, to the byte, whatever it has let go before", () => {
	const d = new Disk({ base: filled(1 << 16, 0), cacheBytes: 2048 });
	for (let i = 0; i < 40; i++) d.write(512 * i, filled(512, 1));
	assert.equal(d.cache.length, 4);
	assert.equal(has(d.powerLoss(1, "drop"), 0, 41, 1), "1".repeat(36) + "0".repeat(5));
	assert.equal(has(d.powerLoss(1, "keep"), 0, 41, 1), "1".repeat(40) + "0");
});
test("a disk has the whole sectors of its image", () => assert.deepEqual([0, 511, 512, 5 * 512 + 9].map((n) => new Disk({ base: filled(n, 0) }).size), [0, 0, 512, 2560]));

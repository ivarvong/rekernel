// SPDX-License-Identifier: MIT
// Disks and snapshots that are read as they are needed, memory that is used again, and compiled code: none of it may change a run.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Disk } from "../../machine/src/disk.ts";
import { Prng, contentId } from "../../machine/src/util.ts";
import { type BranchOptions, Mismatch, type Paged, type World, loadKernel, loadSnapshot } from "../src/node.ts";
import { boot, state } from "./help.ts";

/** Bytes that count how they are read. */
function counted(b: Uint8Array, id: string): Paged & { read: Paged["read"]; most: number; bytes: number } {
	const p = { length: b.length, id, most: 0, bytes: 0, read(o: number, into: Uint8Array) { assert.ok(o >= 0 && o + into.length <= b.length, `${into.length} at ${o} of ${b.length}`); p.most = Math.max(p.most, into.length); p.bytes += into.length; into.set(b.subarray(o, o + into.length)); } };
	return p;
}
const all = (p: Paged): Uint8Array => { const b = new Uint8Array(p.length); p.read(0, b); return b; };
const work = "cat /data/a /data/b | md5sum; echo more >> /data/a; dd if=/dev/urandom of=/data/c bs=5000 count=7 2>/dev/null; sync; echo 3 > /proc/sys/vm/drop_caches; md5sum /data/*";

// An image with something on it, which the machine made itself.
const made = await boot({ machines: { m: { disk: true } } });
await made.exec("m", "head -c 300000 /dev/urandom > /data/a; echo b > /data/b; sync; mount -o remount,ro /data");
const image = all(made.disk("m")), { hash } = await loadKernel(), id = contentId(image, hash).split(":")[1]!;

test("a disk that is read as needed gives the run that its bytes give", async () => {
	const p = counted(image, id), run = async (disk: Uint8Array | Paged): Promise<[string, World]> => { const w = await boot({ machines: { m: { disk } }, seed: 3 }); const { output } = await w.exec("m", work); return [output, w]; };
	const [a, one] = await run(image), [b, two] = await run(p);
	assert.equal(b, a);
	assert.equal(await state(two), await state(one));
	assert.ok(p.bytes > 300_000 && p.bytes < image.length / 10, `it read ${p.bytes} of ${image.length} bytes`);
	const other = await boot({ machines: { m: { disk: counted(image, "another") } }, seed: 3 });
	await other.exec("m", work);
	assert.notEqual(await other.digest(), await one.digest(), "an image with another id is another image");
	await assert.rejects(boot({ machines: { m: { disk: { length: 1 } as never } } }), /\{ length, id, read \}/);
});
test("a snapshot in parts goes on as the snapshot does, and what isn't right is refused", async () => {
	const spec = { machines: { m: { disk: image } } }, w = await boot({ ...spec, seed: 4 });
	await w.exec("m", "echo x > /tmp/x");
	const s = await w.snapshot(), { head, memory } = s.parts(), bytes = memory.map(all), again = async (parts: Parameters<typeof loadSnapshot>[0]): Promise<string> => { await using b = await (await loadSnapshot(parts, spec)).branch({ seed: 5 }); await b.exec("m", work); return await state(b); };
	const lazy = { head, memory: bytes.map((b) => counted(b, "memory")) }, want = await again(s.encode());
	assert.equal(await again(lazy), want);
	assert.ok(lazy.memory[0]!.most <= 1 << 20, "at most 1 MiB in one go");
	assert.deepEqual((await loadSnapshot(lazy, spec)).encode(), s.encode(), "and it can be put together again");
	assert.ok(head.length < 1e6, `the head has ${head.length} bytes`);
	const bad = bytes[0]!.slice(); bad[bad.length >> 1]! ^= 1;
	await assert.rejects(loadSnapshot({ head, memory: [counted(bad, "memory")] }, spec), Mismatch);
	await assert.rejects(loadSnapshot({ head, memory: [] }, spec), Mismatch);
	await assert.rejects(loadSnapshot(head, spec), Mismatch);
	await assert.rejects(loadSnapshot({ head: s.encode(), memory: lazy.memory }, spec), Mismatch);
});
test("what a Paged reads isn't checked against its id, but a run that read something else has another digest", async () => {
	const run = async (disk: Paged): Promise<string> => { await using w = await boot({ machines: { m: { disk } }, seed: 3 }); await w.exec("m", work); return await w.digest(); };
	const right = await run(counted(image, id)), at = (needle: string): number => Buffer.from(image.buffer, image.byteOffset, image.length).indexOf(needle), wrong = (o: number): Paged => { const b = image.slice(); b[o]! ^= 1; return counted(b, id); };
	assert.equal(await run(counted(image, id)), right);
	assert.notEqual(await run(wrong(at("b\n"))), right, "a file that the run reads");
	assert.equal(await run(wrong(image.length - 1)), right, "nobody read that byte, so nobody can know");
	// One object of machines and another reader with the same id: the new one is asked, and not the first, which may be closed by now.
	const spec = { machines: { m: { disk: counted(image, id) as Paged } }, seed: 3 }, old = spec.machines.m.disk as ReturnType<typeof counted>, one = await boot(spec);
	await one.exec("m", work);
	const before = old.bytes, now = counted(image, id);
	spec.machines.m.disk = now;
	const two = await boot(spec);
	await two.exec("m", work);
	assert.equal(await two.digest(), await one.digest());
	assert.ok(now.bytes === before && old.bytes === before, "read from the second one");
});
test("a reader that fails ends the run with its error", async () => {
	let bad = false;
	const p = counted(image, id), disk: Paged = { ...p, length: p.length, id, read(o, into) { if (bad) throw new Error("the store is gone"); p.read(o, into); } }, w = await boot({ machines: { m: { disk } } });
	bad = true;
	await assert.rejects(w.exec("m", "md5sum /data/a"), (e: Error) => /the store is gone/.test(`${e.message} ${(e.cause as Error | undefined)?.message}`));
	await assert.rejects(boot({ machines: { m: { disk } } }), /the store is gone/);
	const spec = { machines: { m: {} } }, s = await (await boot(spec)).snapshot(), { head, memory } = s.parts();
	let reads = 0;
	const late = await loadSnapshot({ head, memory: [{ ...memory[0]!, read: (o, into) => { if (bad && reads++ > 3) throw new Error("the store is gone"); memory[0]!.read(o, into); } }] }, spec).then((x) => x.branch(), (e: unknown) => e);
	assert.ok(late instanceof Error && /the store is gone|isn't the one/.test(`${late.message} ${(late.cause as Error | undefined)?.message}`), String(late));
});
test("2,000 reads and writes of all sizes and places: a Paged base and one in memory give the same", () => {
	for (const length of [0, 1, 4095, 4096, 100_000, 262_144 + 77]) {
		const r = new Prng(`paged ${length}`, "test"), n = (most: number): number => Math.abs(r.u32()) % most, base = Uint8Array.from({ length }, () => n(256)), size = 512 * 1024;
		const a = new Disk({ base, size, id: "x" }), b = new Disk({ base: counted(base, "x"), size, id: "x" });
		for (let i = 0; i < 350; i++) {
			const o = n(size / 512) * 512, l = Math.min(size - o, (1 + n(i % 7 ? 16 : 300)) * 512);
			if (n(3) === 0) { const d = Uint8Array.from({ length: l }, () => n(256)); a.write(o, d); b.write(o, d); continue; }
			const x = new Uint8Array(l).fill(1), y = new Uint8Array(l).fill(2);
			a.read(o, x); b.read(o, y);
			assert.ok(Buffer.compare(x, y) === 0, `${l} bytes at ${o}, base of ${length}`);
		}
		assert.equal(a.digest(), b.digest());
	}
});
/** Leaves as much of itself in the memory as it can, in files that are gone and in programs that are over. */
const dirty = "for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do cat /.rekernel/busybox; done > /tmp/x; rm /tmp/x; for i in 1 2 3 4 5 6 7 8; do (echo $i) & done; wait";
test("a branch in the memory of another world has nothing of it, and that one is over", async () => {
	const spec = { machines: { m: {} } }, w = await boot(spec), s = await w.snapshot(), look = "head -c 4 /dev/urandom | od; ls /proc | wc -l";
	const run = async (o: BranchOptions = {}): Promise<[World, string]> => { const b = await s.branch({ seed: 6, ...o }); await b.exec("m", look); const d = await b.digest(); await b.exec("m", dirty); return [b, d]; };
	let [b, first] = await run();
	for (let i = 0; i < 3; i++) { const [next, now] = await run({ into: b }); assert.equal(now, first); await assert.rejects(b.exec("m", "true")); await assert.rejects(s.branch({ into: b }), /over already/); b = next; }
	// Work under way in the old one, asked for and not waited for: none of it may write into the new one.
	for (const steps of [0, 1, 40, 400]) {
		const old = await s.branch({ seed: 7 }), call = old.exec("m", `${dirty}; ${dirty}`).then(() => "done", () => "given up");
		for (let i = 0; i < steps; i++) await new Promise((r) => setImmediate(r));
		const [next, now] = await run({ into: old });
		assert.equal(now, first, `after ${steps} turns`);
		await call;
		await next.dispose();
	}
	const other = await boot({ machines: { m: { memory: 80 } } });
	await assert.rejects(s.branch({ into: other }), /has other machines/);
	await other.exec("m", "true");
	await assert.rejects(s.branch({ into: {} as never }), /into is a world/);
	await assert.rejects(s.branch({ into: b, seed: {} as never }), /seed/);
	await b.exec("m", "true"); // what was refused took nothing
	const itself = await w.branch({ into: w });
	await itself.exec("m", "true");
	await assert.rejects(w.exec("m", "true"));
});
test("the same with two machines of different sizes, watched, across a power cut, a rewind, and a snapshot from parts", async () => {
	const spec = { machines: { a: { memory: 64, disk: image }, b: { memory: 96 } }, watch: { compare: ["/bin/busybox"] } }, w = await boot({ ...spec, seed: 8 });
	await w.exec("b", "nc -l -p 9 -e cat > /dev/null 2>&1 &");
	const kept = await w.snapshot(), { head, memory } = kept.parts();
	const run = async (into?: World, parts = false): Promise<[World, string]> => {
		const s = parts ? await loadSnapshot({ head, memory: memory.map((m) => counted(all(m), m.id)) }, spec) : kept, x = await s.branch({ seed: 2, ...(into ? { into } : {}) });
		await x.exec("a", "echo hello | nc -w 1 b 9; md5sum /data/a; echo y >> /data/a; sync");
		return [x, await state(x)];
	};
	let [x, first] = await run();
	for (const parts of [false, true, true]) {
		await x.exec("a", dirty); await x.exec("b", dirty);
		await x.powerCut("a"); await x.exec("a", dirty);
		if (parts) await x.rewind(x.t - 1e6);
		const [next, now] = await run(x, parts);
		assert.equal(now, first);
		x = next;
	}
});
test("compiled code does what interpreted code does, in the same virtual time", async () => {
	const run = async (jit?: boolean): Promise<World> => { const w = await boot({ machines: { m: { ...(jit === undefined ? {} : { jit }), faults: { interrupt: { every: "1ms", upTo: "2ms" } } } }, seed: 7 }); await w.exec("m", "i=0; while [ $i -lt 6000 ]; do i=$((i + 1)); done; echo $i | md5sum"); return w; };
	const one = await run(), two = await run(true), off = await run(false), said = (w: World): unknown => w.events;
	assert.deepEqual(said(two), said(one));
	assert.equal(two.t, one.t);
	assert.equal((await two.digests()).m!.icount, (await one.digests()).m!.icount);
	assert.equal(await off.digest(), await one.digest());
	await assert.rejects(boot({ machines: { m: { jit: 1 as never } } }), /jit is true or false/);
	const s = await two.snapshot();
	await assert.rejects(loadSnapshot(s.encode(), { machines: { m: { faults: { interrupt: { every: "1ms", upTo: "2ms" } } } } }), Mismatch);
});

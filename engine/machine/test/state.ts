// SPDX-License-Identifier: MIT
// What a run that repeats doesn't show: that snapshots hold everything, that digests notice everything, that a power cut has
// something to lose, that watching a guest doesn't change it, and that a failing host isn't taken for a failing guest.
//   state.ts [only=<part of a row's name>]
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { arg } from "../bin/mesh.ts";
import { cpio } from "../guest/mkcpio.ts";
import { decodeSnapshot, decodeWorld, encodeSnapshot, encodeWorld } from "../src/codec.ts";
import { Disk } from "../src/disk.ts";
import { type Image, Machine, type Snapshot, Trace, snapshotDigest } from "../src/machine.ts";
import { loadImage } from "../src/node.ts";
import { EventQueue, Hash64, Prng } from "../src/util.ts";
import { World, type WorldSnapshot } from "../src/world.ts";
import { type Part, base, build, data, finish, guest, hash, net, options, refuses, row, shell } from "./rows.ts";

const imagesOf = (o: { nodes: { name: string; image: Image }[] }): Record<string, Image> => Object.fromEntries(o.nodes.map((n) => [n.name, n.image]));

await row("a branch keeps the snapshot's link settings and cuts", async () => {
	const parts: Part[] = [];
	let lost = 0;
	for (const seed of [1, 2]) {
		const o = options(seed), w = await World.boot(o);
		await w.run({ until: 150e6 });
		w.partition(["m0"], ["m1"], true);
		await w.run({ until: 200e6 });
		const s = await w.snapshot(), go = async (x: object): Promise<string> => {
			const fates: string[] = [], r = await World.restore(s, { nodes: o.nodes, seed: "branch-a", ...x, onFrame: (f) => void fates.push(`${f.from}>${f.to} ${f.fate} ${f.arrives - f.t}`) });
			await r.run({ until: s.t + 200e6 });
			lost += fates.filter((f) => f.includes("lost")).length;
			const h = (await r.digest()).hash;
			await r.dispose();
			return JSON.stringify([h, fates.some((f) => f.includes("lost")), fates.some((f) => f.startsWith("m0>m1 cut")), fates]);
		};
		const plain = await go({}), again = await go({ link: o.link });
		parts.push([`seed ${seed}: with and without link`, plain === again], [`seed ${seed}: frames lost and cut`, /^\["\w+",true,true/.test(plain)]);
		await w.dispose();
	}
	return { parts, note: `${lost} frames lost` };
});

/** The mesh with a second disk, to which each machine writes all the time without ever flushing it. */
const writer = String(readFileSync(new URL("../guest/test-init", import.meta.url))).replace("case $run in", "(while :; do dd if=/dev/urandom of=/dev/wdb bs=4k count=8 seek=$((RANDOM % 512)) oflag=direct conv=notrunc 2>/dev/null; sleep 0.002; done) &\ncase $run in");
const dirtyBase = (() => { const d = mkdtempSync(`${tmpdir()}/state-`), f = `${d}/w.cpio`; writeFileSync(f, cpio([{ path: "init", data: Buffer.from(writer), mode: 0o755 }] as any)); try { return loadImage({ initrdExtra: [`${build}test.cpio`, f] }); } finally { rmSync(d, { recursive: true }); } })();
const blank = new Uint8Array(4096);
const unflushedOf = (x: { disks: Disk[] }): number => x.disks.reduce((n, d) => n + d.cache.length, 0);
/** A world in the middle of everything, and its snapshot: frames in flight and on their way, writes unflushed. (Requests under way there are none: parking waits for them.). */
async function busy(): Promise<{ o: ReturnType<typeof options>; w: World; s: WorldSnapshot; held: Record<string, number> }> {
	const o = options(3, { delayPpm: 300_000 });
	for (const n of o.nodes) n.image = { ...n.image, initrd: dirtyBase.initrd, disks: [...n.image.disks!, { base: blank, size: 4 << 20 }] };
	const w = await World.boot(o);
	await w.run({ until: 100e6 });
	w.partition(["m0"], ["m1"], true);
	for (let i = 0; i < 400; i++) {
		await w.run({ until: w.t + 1e6, stop: (x) => [...x.nodes.values()].some((m) => m.queue.h.some((e) => e.kind === "net")) });
		// Parking guests rarely send, so one more frame, as if m2 had just sent it.
		const f = new Uint8Array(64);
		f.set([255, 255, 255, 255, 255, 255, 2, 0, 0, 0, 0, 3, 8, 6, 0, 1, 8, 0, 6, 4, 0, 1, 2, 0, 0, 0, 0, 3, 10, 0, 0, 3, 0, 0, 0, 0, 0, 0, 10, 0, 0, 2]);
		w.nodes.get("m2")!.opts.net!.send(f, w.t);
		const s = await w.snapshot(), hosts = Object.values(s.nodes).map((n) => (n as Snapshot).host), ev = (k: string): number => hosts.reduce((n, h) => n + h.queue.h.filter((e) => e.kind === k).length, 0);
		const held = { inflight: s.inflight.length, frames: ev("net"), unflushed: hosts.reduce((n, h) => n + unflushedOf(h), 0), cuts: s.cuts.length };
		if (Object.values(held).every((n) => n > 0)) return { o, w, s, held };
	}
	throw new Error("found no moment with everything in it");
}

await row("a restored world is the one that was captured", async () => {
	const { o, w, s, held } = await busy(), parts: Part[] = [], a = await w.digest(), r = await World.restore(s, { ...o, seed: undefined }), b = await r.digest();
	const s2 = decodeWorld(encodeWorld(s), imagesOf(o)), r2 = await World.restore(s2, { nodes: o.nodes }), c = await r2.digest();
	parts.push(["the world between the machines", a.wire !== undefined && a.wire === b.wire], ["the same from bytes", b.hash === c.hash]);
	for (const [k, m] of r.nodes) {
		const x = s.nodes[k] as Snapshot, at = new Map([...x.pages].map((p, i) => [p, i]));
		let same = true;
		for (let p = 0; p * 4096 < m.u8.length && same; p++) {
			const i = at.get(p), page = m.u8.subarray(p * 4096, (p + 1) * 4096);
			// But for the words in which the host tells the kernel when to stop next.
			same = i === undefined ? page.every((v) => v === 0) : page.reduce((n, v, q) => n + +(v !== (x.data as Uint8Array)[i * 4096 + q]), 0) <= 8;
		}
		parts.push([`${k}'s memory`, same], [`${k}'s devices`, a.nodes[k]!.dev === b.nodes[k]!.dev], [`${k}'s clock`, a.nodes[k]!.vtime === b.nodes[k]!.vtime && a.nodes[k]!.icount === b.nodes[k]!.icount]);
	}
	for (const x of [w, r, r2]) await x.dispose();
	// Its network card is off, so frames stay unread on the host's side.
	const deaf = await Machine.boot({ image: shell, seed: 1, net });
	await deaf.run({ console: /# $/ });
	deaf.consoleMark();
	deaf.input("ip link set eth0 down; echo of''f\n");
	await deaf.run({ console: /off/ });
	for (const i of [1, 2, 3]) deaf.receive(new Uint8Array(60).fill(i), deaf.vtime + i * 1000);
	await deaf.run({ until: deaf.vtime + 50_000 });
	const s3 = await deaf.snapshot(), r3 = await Machine.restore(s3, { image: shell, net });
	parts.push(["three unread frames", s3.host.rx.length === 3 && r3.digest().dev === deaf.digest().dev]);
	deaf.dispose(); r3.dispose();
	return { parts, note: JSON.stringify(held).replace(/["{}]/g, "") };
});

await row("forks don't touch the snapshot, or each other", async () => {
	const { o, w, s } = await busy(), bytes = hash(encodeWorld(s));
	const go = async (x: WorldSnapshot, seed?: string): Promise<string> => {
		const f = await World.restore(x, { nodes: o.nodes, seed });
		await f.run({ until: s.t + 60e6 }); await f.crash("m1"); f.heal(); await f.run({ until: s.t + 200e6 });
		const d = JSON.stringify(await f.digest());
		await f.dispose();
		return d;
	};
	const one = await go(s), a = await go(s, "a"), two = await go(s), b = await go(s, "a"), file = await go(decodeWorld(encodeWorld(s), imagesOf(o)));
	await w.run({ until: s.t + 60e6 });
	await w.dispose();
	return { parts: [["again", one === two], ["branch again", a === b], ["from bytes", one === file], ["the branch differs", one !== a], ["the snapshot's bytes", hash(encodeWorld(s)) === bytes], ["its digests", Object.values(s.nodes).every((n) => snapshotDigest(n as Snapshot) === n.digest)]] };
});

await row("branches called the same, of different runs, have luck of their own", async () => {
	const luck = new Map<number, string[]>();
	for (const seed of [1, 2, 3]) {
		const o = options(seed, { lossPpm: 300_000 }), w = await World.boot(o);
		await w.run({ until: 200e6 });
		const fates: string[] = [], r = await World.restore(await w.snapshot(), { ...o, seed: "a", onFrame: (f) => { if (f.from === "m0" && f.to === "m1") fates.push(`${f.fate} ${f.arrives - f.t}`); } });
		await r.run({ until: 900e6 });
		luck.set(seed, fates);
		await w.dispose(); await r.dispose();
	}
	const n = Math.min(...[...luck.values()].map((f) => f.length));
	return { parts: [["frames to compare", n >= 2], ["3 runs", new Set([...luck.values()].map((f) => f.slice(0, n).join())).size === 3]], note: `over ${n} frames` };
});

const other = data.slice();
other[other.length >> 1]! ^= 1;
await row("a snapshot's digest notices a change to any part of it", async () => {
	const { o, w, s } = await busy(), images = imagesOf(o), parts: Part[] = [], bytes = encodeWorld(s), copy = (): any => decodeWorld(bytes, images);
	await w.dispose();
	const k = Object.keys(s.nodes).find((n) => (s.nodes[n] as Snapshot).host.disks[1]!.cache.length)!, m = (x: any): any => x.nodes[k], h = (x: any): any => m(x).host, d = (x: any): any => h(x).disks[1], e = (x: any): any => h(x).disks[0];
	const machine: Record<string, (x: any) => void> = {
		"guest memory": (x) => (m(x).data[5000] ^= 1), "a page's place": (x) => m(x).pages[9]--, version: (x) => (m(x).version = 1), skew: (x) => h(x).skew++, "clock reads": (x) => h(x).reads++, "kw_cpu's address": (x) => (h(x).cpu += 64), telemetry: (x) => h(x).telRead++,
		"an event's time": (x) => h(x).queue.h[0].t++, "the queue's counter": (x) => h(x).queue.seq++, "entropy's stream": (x) => h(x).prng.entropy[0]++, "the disk's stream": (x) => h(x).prng.disk0[2]++, seed: (x) => (h(x).seed += "x"), name: (x) => (h(x).name += "x"),
		faults: (x) => (h(x).faults.preempt.everyNs /= 2), "ns per read": (x) => h(x).time.nsPerRead++, epoch: (x) => (h(x).time.epochNs += 1e9), "requests done": (x) => h(x).done.push(4096),
		"an unread frame": (x) => h(x).rx.push(new Uint8Array(60)), "disk: a block": (x) => { const [b, v] = [...d(x).view][0], c = v.slice(); c[5] ^= 1; d(x).view.set(b, c); }, "disk: a durable block": (x) => { const [b, v] = [...e(x).durable][0], c = v.slice(); c[5] ^= 1; e(x).durable.set(b, c); },
		"disk: an unflushed write": (x) => d(x).cache.pop(), "disk: its number": (x) => (d(x).cache[0] = { ...d(x).cache[0], seq: 1e6 }), "disk: the counter": (x) => d(x).seq++, "disk: read-only": (x) => (d(x).readOnly = true), "disk: size": (x) => (d(x).size += 4096), "disk: cache size": (x) => (d(x).cacheBytes = 1 << 20),
		"disk: the image": (x) => (d(x).id = "another"),
	};
	for (const [what, f] of Object.entries(machine)) { const x = copy(); f(x); parts.push([what, snapshotDigest(m(x)) !== m(x).digest]); }
	{ const a = copy(), b = copy(), f = new Uint8Array(8); h(a).rx = [f]; h(a).input = []; h(b).rx = []; h(b).input = [f]; parts.push(["frame or input", snapshotDigest(m(a)) !== snapshotDigest(m(b))]); }
	const world: Record<string, (x: any) => void> = {
		"a cut healed": (x) => (x.cuts = []), "a frame in flight": (x) => (x.inflight[0].bytes[41] ^= 1), "its arrival": (x) => x.inflight[0].at++, "one frame fewer": (x) => x.inflight.pop(), "a link's settings": (x) => (x.link.lossPpm = 0), "a link's stream": (x) => (x.streams["m1>m2"] ?? x.links["m1>m2"])[0]++,
		time: (x) => x.t++, "frames so far": (x) => x.frames++, "world seed": (x) => (x.seed += "x"), "trace so far": (x) => (x.trace = "0"), "where a machine stands": (x) => x.at.m1++, "two machines swapped": (x) => ([x.nodes.m1, x.nodes.m2] = [x.nodes.m2, x.nodes.m1]),
	};
	for (const [what, f] of Object.entries(world)) parts.push([`world: ${what}`, await refuses(() => { const x = copy(); f(x); if (x.nodes.m0) decodeWorld(encodeWorld(x), images); })]);
	return { parts };
});

await row("a running world's digest notices any byte, any event, any machine", async () => {
	const o = options(1), w = await World.boot(o), parts: Part[] = [], was = (await w.digest()).hash;
	await w.run({ until: 60e6 });
	const h = (await w.digest()).hash;
	parts.push(["time", h !== was]);
	for (const [k, m] of w.nodes) {
		for (const at of [0.01, 0.3, 0.6, 0.999]) { const p = Math.floor(m.u8.length * at); m.u8[p]! ^= 128; parts.push([`${k}: byte ${p}`, (await w.digest()).hash !== h]); m.u8[p]! ^= 128; }
		const d = m.disks[0]!, b = new Uint8Array(4096).fill(1);
		m.disks[0] = d.clone(); m.disks[0]!.write(8 << 20, b);
		const written = (await w.digest()).hash;
		m.disks[0]!.flush();
		parts.push([`${k}: a write`, written !== h], [`${k}: a flush`, (await w.digest()).hash !== written]);
		m.disks[0] = d;
	}
	parts.push(["as before", (await w.digest()).hash === h]);
	const e = [1, 2, 3, 4, 5, 6], t = (x: number[]): string => { const r = new Trace(); r.push(...(x as [number, number, number, number, number, number])); return r.h.hex(); };
	for (const i of e.keys()) parts.push([`event field ${i}`, t(e) !== t(e.map((v, j) => (i === j ? v + 1 : v)))]);
	await w.dispose();
	return { parts };
});

await row("a snapshot is refused on another disk image, taken on the same bytes", async () => {
	const image = guest("mesh", { disks: [{ base: data, size: 256 << 20 }] }), m = await Machine.boot({ image, seed: 1, net });
	await m.run({ until: 60e6 });
	const b = encodeSnapshot(await m.snapshot()), on = (x: Uint8Array): Image => ({ ...image, disks: [{ base: x, size: 256 << 20 }] }), boots = async (x: Uint8Array): Promise<string> => { const r = await Machine.boot({ image: on(x), seed: 1 }), d = r.digest().dev; r.dispose(); return d; };
	m.dispose();
	const at = await boots(data);
	return { parts: [["another image", await refuses(() => decodeSnapshot(b, on(other)))], ["a copy of the image", !(await refuses(() => decodeSnapshot(b, on(data.slice()))))], ["a machine's digest tells them apart", at !== (await boots(other)) && at === (await boots(data.slice()))]] };
});

await row("a restore refuses other machines, and links and cuts name machines", async () => {
	const o = options(1), w = await World.boot(o);
	await w.run({ until: 60e6 });
	const s = await w.snapshot(), [a, b, c] = o.nodes as [any, any, any];
	const parts: Part[] = [["another order", await refuses(() => World.restore(s, { ...o, nodes: [b, a, c] }))], ["one missing", await refuses(() => World.restore(s, { ...o, nodes: [a, b] }))], ["a cut", await refuses(() => w.partition(["n0"], ["m1"]))], ["a link", await refuses(() => World.boot({ ...o, links: { "m0->m1": {} } }))]];
	await w.dispose();
	return { parts };
});

await row("the caller may reuse its buffers, Node's Buffer among them", async () => {
	const parts: Part[] = [], image = guest("mesh", { disks: [{ base: data, size: 256 << 20 }] });
	for (const call of ["input", "receive"] as const) for (const kind of ["Uint8Array", "Buffer"]) {
		const d: string[] = [];
		for (const reuse of [false, true]) {
			const m = await Machine.boot({ image, seed: 1, net });
			await m.run({ until: 60e6 });
			const b = kind === "Buffer" ? Buffer.from("hello\n") : new TextEncoder().encode("hello\n");
			if (call === "input") m.input(b, m.vtime + 1e6); else m.receive(b, m.vtime + 1e6);
			if (reuse) b.fill(65);
			await m.run({ until: 70e6 });
			d.push(JSON.stringify(m.digest()));
			if (reuse && kind === "Buffer" && call === "receive") { const x = Buffer.concat([Buffer.from("x"), encodeSnapshot(await m.snapshot())]).subarray(1); parts.push(["a snapshot from a Buffer", !(await refuses(() => decodeSnapshot(x, image)))]); }
			m.dispose();
		}
		parts.push([`${call}(${kind})`, d[0] === d[1]]);
	}
	return { parts };
});

if (arg("child") === "early") { // may never return
	const o = options(1), m = await Machine.boot({ image: o.nodes[0]!.image, seed: 1 }), s = await m.snapshot(), w = await World.boot(o);
	await w.run({ until: 60e6 });
	await w.crash("m1");
	const x = await w.snapshot(), r = await World.restore(x, { nodes: o.nodes });
	await r.run({ until: x.t + 100e6 });
	console.log(s.pages.length > 100 && [...r.state.values()].every((n) => !n.exit) ? "fine" : "not fine");
	process.exit(0);
}
await row("a snapshot of a machine that has only just been switched on", async () => {
	const r = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", process.argv[1]!, "child=early", "only=nothing"], { timeout: 20_000, encoding: "utf8" });
	return { parts: [["at boot and right after a crash", r.stdout.trim() === "fine"]], note: r.error ? "never returned" : "" };
});

await row("a host that runs out of memory is no result, and a guest's panic is one", async () => {
	const parts: Part[] = [], G = globalThis as any, Real = Uint8Array, all = 12;
	let left = Infinity, count = 0;
	const failing: any = new Proxy(Real, { construct(t, a, nt): any { if (typeof a[0] === "number") { count++; if (--left === 0) throw new RangeError("Array buffer allocation failed"); } return Reflect.construct(t, a, nt === failing ? t : nt); } });
	const go = async (at: number): Promise<string> => {
		const o = options(1), w = await World.boot(o);
		count = 0; left = at;
		try { G.Uint8Array = failing; return await w.run({ until: 300e6 }); } catch (e) { return (e as Error).name; } finally { G.Uint8Array = Real; left = Infinity; await w.dispose(); }
	};
	await go(Infinity);
	const total = count;
	for (let i = 0; i < all; i++) { const r = await go(1 + Math.floor(((i + 0.5) / all) * total)); parts.push([`failure ${i} ended as ${r}`, r === "HostFailure"]); }
	const m = await Machine.boot({ image: shell, seed: 1 });
	await m.run({ console: /# $/ });
	m.input("echo c > /proc/sysrq-trigger\n");
	parts.push(["a panic is the guest's", (await m.run({ until: 60e9 })) === "exit" && m.exit!.kind === "panic"]);
	return { parts, note: `of ${total} allocations` };
});

/** On m1 after 100 ms: a ns after each completion of a write or flush that nothing else is close to, and what is unflushed there. */
async function moments(o: ReturnType<typeof options>, until: number): Promise<{ at: number; unflushed: number }[]> {
	const w = await World.boot(o), out: { at: number; unflushed: number }[] = [];
	await w.run({ until });
	const t = w.nodes.get("m1")!.trace, ev = Array.from({ length: t.n }, (_, i) => t.at(i)).filter((e) => e.kind === "blkDone" && e.b < 1e6);
	ev.forEach((e, i) => { if (e.t > 100e6 && (ev[i + 1]?.t ?? Infinity) > e.t + 5000) out.push({ at: e.t + 1, unflushed: e.b }); });
	await w.dispose();
	return out;
}
await row("a power cut lands at its ns, inside a window, and finds what is unflushed", async () => {
	const o = options(1, { latencyNs: 5_000_000 }), all = await moments(o, 600e6), dirty = all.filter((x) => x.unflushed).slice(0, 8), clean = all.filter((x) => !x.unflushed).slice(0, 4), parts: Part[] = [["there are both", dirty.length >= 4 && clean.length >= 2]];
	const go = async (at: number, pieces: boolean, reverse = false): Promise<[World["crashes"], string]> => {
		const w = await World.boot(o);
		w.reverse = reverse;
		await w.crashAt("m1", at);
		if (pieces) for (let t = 0; t < at + 50e6; t += 13_333_333) await w.run({ until: Math.min(t, at + 50e6) });
		await w.run({ until: at + 50e6 });
		const r: [World["crashes"], string] = [w.crashes, JSON.stringify(await w.digest())];
		await w.dispose();
		return r;
	};
	for (const x of [...dirty, ...clean]) { const [c] = await go(x.at, false); parts.push([`at ${x.at}: ${JSON.stringify(c)}, expected ${x.unflushed}`, c.length === 1 && c[0]!.at === x.at && c[0]!.unflushed === x.unflushed]); }
	const at = dirty[0]!.at, a = await go(at, false);
	parts.push(["again", a[1] === (await go(at, false))[1]], ["however run() is called", a[1] === (await go(at, true))[1]], ["other order", a[1] === (await go(at, false, true))[1]]);
	return { parts, note: `${dirty.length} cuts with ${dirty.map((x) => x.unflushed).join(" ")} unflushed writes, ${clean.length} with none` };
});

await row("what survives a power cut is the seed's choice", async () => {
	const o = options(1), first = (await moments(o, 400e6)).filter((x) => x.unflushed > 1 && x.at > 110e6)[0]!, w = await World.boot(o), kept = new Map<string, string>();
	await w.run({ until: first.at - 5e6 });
	const s = await w.snapshot(), go = async (seed: string, mode?: "drop" | "keep"): Promise<string> => {
		const r = await World.restore(s, { nodes: o.nodes, seed: undefined }), m = r.nodes.get("m1")!;
		await r.run({ until: s.t + 200e6, stop: () => m.disks[0]!.cache.length > 1 });
		const d = m.disks[0]!.powerLoss(seed, mode).digest();
		await r.dispose();
		return d;
	};
	for (const x of ["1", "2", "3", "4", "5", "6", "7", "8"]) kept.set(x, await go(x));
	await w.dispose();
	return { parts: [["8 seeds", new Set(kept.values()).size >= 3], ["the same seed again", (await go("3")) === kept.get("3")], ["dropped and kept differ", (await go("", "drop")) !== (await go("", "keep"))]], note: `${new Set(kept.values()).size} different disks from 8 seeds` };
});

await row("sampling the guest doesn't change its run", async () => {
	const parts: Part[] = [];
	for (const seed of [1, 2, 3]) for (const faults of [undefined, { preempt: { everyNs: 500_000 }, disk: { jitterNs: 300_000 } }]) {
		const runs: string[] = [];
		for (const samplePeriod of [0, 100_000, 7919]) {
			const m = await Machine.boot({ image: guest("mesh", { disks: [{ base: data, size: 256 << 20 }] }), seed, faults, telemetry: samplePeriod ? { samplePeriod, onRecords() {} } : undefined });
			await m.run({ console: /done.*\n/, until: 20e9 });
			const h = new Hash64();
			for (let i = 0; i < m.trace.n; i++) { const e = m.trace.at(i); if (e.kind !== "tel") h.str(e.kind).num(e.t).num(e.icount).num(e.reads).num(e.a).num(e.b); }
			runs.push(JSON.stringify([m.icount, m.vtime, m.console, h.hex(), /done/.test(m.console)]));
			m.dispose();
		}
		parts.push([`seed ${seed}${faults ? " with faults" : ""}: every 100,000`, runs[0] === runs[1] && runs[0]!.endsWith("true]")], [`seed ${seed}${faults ? " with faults" : ""}: every 7,919`, runs[0] === runs[2]]);
	}
	return { parts, note: "events, clock, instructions and console" };
});

await row("a write cache is bounded", async () => {
	const d = new Disk({ base: new Uint8Array(0), size: 64 << 20, cacheBytes: 8 << 20 } as any), r = new Prng(1);
	let most = 0;
	for (let i = 0; i < 3000; i++) { d.write(r.below(16384) * 4096, new Uint8Array(4096 * (1 + r.below(16))).fill(i & 255)); most = Math.max(most, d.cache.reduce((n, w) => n + w.data.length, 0)); if (i > 2990) d.clone(); }
	const kept = d.powerLoss(1, "keep"), a = new Uint8Array(d.size), b = new Uint8Array(d.size);
	d.read(0, a); kept.read(0, b);
	return { parts: [["at most 8 MiB", most <= 8 << 20 && most > 7 << 20], ["all kept is all written", hash(a) === hash(b)], ["a torn cut twice", d.powerLoss(1).digest() === d.powerLoss(1).digest() && d.powerLoss(1).digest() !== d.powerLoss(2).digest()]], note: `${(most / 1048576).toFixed(1)} MiB` };
});

/** Machines that do nothing but send, and answer when they like. */
const talkers = async (order: number[], seed: string, quiet = -1): Promise<{ all: string; link: string }> => {
	const got: string[] = [], link: string[] = [], n = 4;
	const w = await World.boot({
		seed, parallel: true, link: { latencyNs: 1000, jitterNs: 50, lossPpm: 200_000, dupPpm: 200_000, corruptPpm: 300_000, delayPpm: 200_000, delayNs: 5000 }, nodes: Array.from({ length: n }, (_, i) => ({ name: `t${i}`, image: base })),
		onFrame: (f) => { if (f.from === "t0" && f.to === "t1") link.push(`${f.t} ${f.arrives} ${f.fate} ${f.copies} ${f.corrupt} ${hash(f.bytes)}`); },
		place: async (i) => {
			let t = 0;
			const report = (out: { bytes: Uint8Array; t: number }[]): any => ({ out, text: "", vtime: t, next: t, exit: null, crashes: [] });
			return {
				async window(until: number, frames: { bytes: Uint8Array; at: number }[]) {
					for (let k = 0; k < order[i]!; k++) await null; // the machines finish in this order
					for (const f of frames) got.push(`${i}<${f.at}:${hash(f.bytes)}`);
					const out = [0, 1].map((k) => { const bytes = new Uint8Array(60).fill(i * 16 + k); bytes.fill(255, 0, 6); return { bytes, t: t + 10 * k }; });
					t = until;
					return report(i === quiet ? [] : out);
				},
				async digest() { return { mem: "", dev: "", trace: "", vtime: t, icount: 0, events: 0 }; }, async dispose() {},
			} as any;
		},
	});
	await w.run({ until: 50_000 });
	return { all: JSON.stringify([got.map((x) => x.split("<")).sort(([a], [b]) => +a! - +b!), await w.digest()]), link: link.join() };
};
await row("the order in which machines finish, and ties, change nothing", async () => {
	const one = await talkers([0, 0, 0, 0], "1"), alone = await talkers([0, 0, 0, 0], "1", 3), a = one.all, q = new EventQueue(), r = new Prng(2), out: number[] = [];
	for (let i = 0; i < 200; i++) q.push(r.below(5), "x", { i });
	for (let e; (e = q.pop()); ) out.push(e.t * 1000 + (e.i as number));
	return { parts: [["other finishing orders", a === (await talkers([30, 20, 10, 0], "1")).all && a === (await talkers([5, 40, 0, 20], "1")).all], ["a link's luck doesn't depend on other links", one.link.length > 500 && one.link === alone.link && one.all !== alone.all], ["another seed differs", a !== (await talkers([0, 0, 0, 0], "2")).all], ["events at the same ns go as scheduled", out.length === 200 && out.every((x, i) => !i || x > out[i - 1]!)]] };
});

await row("three hours asleep are the same three hours", async () => {
	const go = async (): Promise<string> => {
		const m = await Machine.boot({ image: shell, seed: 1 });
		await m.run({ console: /# $/ });
		m.input("i=0; while [ $i -lt 180 ]; do sleep 60; i=$((i + 1)); done; cat /proc/uptime; echo f''in\n");
		m.consoleMark();
		await m.run({ console: /fin\r?\n/, until: 12000e9 });
		const d = JSON.stringify([m.digest(), m.console.split("\n").slice(-4), m.vtime > 10800e9]);
		m.dispose();
		return d;
	};
	const a = await go(), b = await go();
	return { parts: [["twice", a === b && a.endsWith("true]")]] };
});

await row("what a caller may do wrong, or change at a restore", async () => {
	const image = guest("mesh"), m = await Machine.boot({ image: { ...image, nsPerClockRead: 70 }, seed: 1 }), parts: Part[] = [];
	await m.run({ until: 60e6 });
	const t = m.vtime;
	await m.run({ until: 50e6 });
	parts.push(["run() to the past", m.vtime === t]);
	const re = /ready/g;
	parts.push(["a RegExp that remembers", (await m.run({ console: re })) === "console" && re.lastIndex === 0 && (await m.run({ console: re })) === "console"]);
	const p = m.run({ until: 70e6 });
	parts.push(["input() while it runs", await refuses(() => m.input("x"))]);
	await p;
	parts.push(["a fraction of a ns", await refuses(() => m.input("x", 80e6 + 0.5))], ["NaN", await refuses(() => m.jump(NaN))]);
	const s = await m.snapshot(), after = async (o: object): Promise<Machine> => { const r = await Machine.restore(s, { image, ...o } as any); await r.run({ until: r.vtime + 20e6 }); return r; };
	const a = await after({}), b = await after({ image: { ...image, nsPerClockRead: 70 } }), c = await after({ telemetry: false }), d = await after({ faults: { preempt: { everyNs: 500_000, maxNs: 50_000 } } });
	parts.push(["the clock's settings travel", JSON.stringify(a.digest()) === JSON.stringify(b.digest())], ["restored without telemetry", !c.exit], ["preemption that a restore adds", !d.exit && Array.from({ length: d.trace.n }, (_, i) => d.trace.at(i)).filter((e) => e.kind === "jump").length > 5]);
	for (const x of [m, a, b, c, d]) x.dispose();
	return { parts };
});

finish();

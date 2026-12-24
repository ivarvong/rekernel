// SPDX-License-Identifier: MIT
// What happens at the edges: where windows end, around power cuts, when the host fails, and what each device and link promises.
// Most of these rows exist because a planted bug got past every other test (mutants.ts).
//   edges.ts [only=<part of a row's name>]
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { decodeSnapshot, encodeSnapshot } from "../src/codec.ts";
import { Disk } from "../src/disk.ts";
import { type Faults, Machine, type MachineOptions, type Snapshot } from "../src/machine.ts";
import { LocalMember, type NodeSpec } from "../src/member.ts";
import { Prng, contentId, forkSeed } from "../src/util.ts";
import { type Frame, World, type WorldOptions } from "../src/world.ts";
import { type Part, base, data, doing, events, finish, guest, hash, net, options, refuses, row, shell } from "./rows.ts";

/** A frame that machine `from` sends to `to`, or to all of them. The guest ignores it: no protocol has that type. */
const frame = (from: number, to: number | "all", size = 64): Uint8Array => { const f = new Uint8Array(size).fill(9); f.set([...(to === "all" ? [255, 255, 255, 255, 255, 255] : [2, 0, 0, 0, 0, to + 1]), 2, 0, 0, 0, 0, from + 1, 0x88, 0xb5]); return f; };
const send = (w: World, from: number, to: number | "all", size?: number): void => { const m = w.nodes.get(`m${from}`)!; m.opts.net!.send(frame(from, to, size), m.vtime); };
const got = (m: Machine, size: number): number => events(m).filter((e) => e.kind === "netRx" && e.a === size).length;
const blank = new Uint8Array(4096), filled = (n: number, v: number): Uint8Array => new Uint8Array(n).fill(v);
const quiet = (seed: string | number, link = {}): WorldOptions => { const o = options(seed, { lossPpm: 0, dupPpm: 0, delayPpm: 0, ...link }); for (const n of o.nodes) delete n.faults!.preempt; return o; };
const sh = async (o: Partial<MachineOptions> = {}): Promise<Machine> => { const m = await Machine.boot({ image: shell, seed: 1, ...o }); await m.run({ console: /# $/, until: 60e9 }); m.consoleMark(); return m; };

await row("sampling a world changes nothing in it", async () => {
	const parts: Part[] = [];
	for (const seed of [1, 2, 3]) {
		const go = async (telemetry: (i: number) => MachineOptions["telemetry"], jit = false): Promise<string> => {
			const o = options(seed), frames: string[] = [];
			o.nodes.forEach((n, i) => { n.telemetry = telemetry(i); n.jit = jit; });
			const w = await World.boot({ ...o, onFrame: (f) => void frames.push(`${f.from} ${f.t} ${f.arrives} ${f.fate} ${hash(f.bytes)}`) });
			await w.crashAt("m1", 150_333_333);
			await w.run({ until: 200e6 }); w.partition(["m0"], ["m1", "m2"]); await w.run({ until: 260e6 }); w.heal(); await w.run({ until: 500e6 });
			const r = JSON.stringify([w.t, w.crashes, frames.length > 500, hash(new TextEncoder().encode(frames.join("\n"))), [...w.nodes.values()].map((m) => [doing(m), m.console, m.vtime, m.icount, m.disks.map((d) => d.digest())])]);
			await w.dispose();
			return r;
		};
		const plain = await go(() => undefined);
		parts.push([`seed ${seed}: every 100,000`, plain === (await go(() => ({ samplePeriod: 100_000, onRecords() {} })))], [`seed ${seed}: only m1, every 7,919, compiled`, plain === (await go((i) => (i === 1 ? { samplePeriod: 7919, onRecords() {} } : undefined), true))], [`seed ${seed}: enough frames`, plain.includes(",true,")]);
	}
	return { parts, note: "frames, events, clocks, consoles and disks, over a power cut and a partition" };
});

await row("frames are on time, and no machine runs past its window", async () => {
	const parts: Part[] = [];
	let frames = 0, worst = 0;
	for (const seed of [1, 2]) {
		let past = 0;
		const w = await World.boot({ ...quiet(seed), place: async (i, n, s) => { const m = await LocalMember.start(i, n, s), f = m.window.bind(m); m.window = async (until, x) => { const r = await f(until, x); past = Math.max(past, r.vtime - until); return r; }; return m; } });
		await w.run({ until: 500e6 });
		for (const m of w.nodes.values()) { frames += events(m).filter((e) => e.kind === "netRx").length; worst = Math.max(worst, m.stats.lateNs); }
		parts.push([`seed ${seed}: a window overrun by ${past} ns`, past < 50], [`seed ${seed}: an event ${worst} ns late`, worst < 50]);
		await w.dispose();
	}
	return { parts: [...parts, ["there are frames", frames > 500]], note: `${frames} frames, at most ${worst} ns late (without clock jumps)` };
});

await row("clock jumps that overlap deliver what they make due", async () => {
	const parts: Part[] = [];
	for (const seed of [1, 2, 3, 4]) {
		const go = async (samplePeriod: number): Promise<string> => {
			const m = await Machine.boot({ image: shell, seed, telemetry: { samplePeriod, onRecords() {} } }), r = new Prng(seed, "jumps");
			m.input("n=0; (while :; do :; done) & while read x; do n=$((n+1)); cat /proc/uptime; done\n", 10e6);
			await m.run({ until: 60e6 });
			// The first jump makes the second due, and both together the input.
			for (let i = 0, t = 60e6; i < 60; i++) { t += 3_000_000 + r.below(1_000_000); m.jump(1_000_000, t); m.jump(1_000_000, t + 1 + r.below(999_999)); m.input("x\n", t + 1_000_001 + r.below(999_999)); }
			m.powerCut(400e6); // an exact end: run() would stop at the next import, and sampling makes that sooner
			await m.run();
			const d = JSON.stringify([doing(m), m.vtime, m.clockReads, m.console, events(m).filter((e) => e.kind === "conIn").length]);
			m.dispose();
			return d;
		};
		const plain = await go(0);
		parts.push([`seed ${seed}: every 7,919`, plain === (await go(7919))], [`seed ${seed}: every 499`, plain === (await go(499))], [`seed ${seed}: all input came`, plain.endsWith(",61]")]);
	}
	return { parts };
});

await row("a power cut that comes while the world is captured", async () => {
	const parts: Part[] = [];
	let while_ = 0;
	for (const seed of [1, 2]) {
		const o = options(seed), w0 = await World.boot(o);
		await w0.run({ until: 100e6 });
		const s0 = await w0.snapshot();
		await w0.dispose();
		for (const after of [0, 300, 1000, 10_000, 3_000_000]) {
			const go = async (): Promise<string> => {
				const w = await World.restore(s0, { nodes: o.nodes });
				await w.run({ until: s0.t + 5e6 });
				const at = w.now("m1") + after;
				await w.crashAt("m1", at, "drop");
				const s = await w.snapshot(), r = await World.restore(s, { nodes: o.nodes });
				while_ += w.crashes.length;
				await r.run({ until: s.t + 60e6 }); await w.run({ until: s.t + 60e6 });
				const ok = [w, r].every((x) => !x.state.get("m1")!.exit && /mesh 1|Linux/.test(x.nodes.get("m1")!.console + x.state.get("m1")!.console)), cuts = w.crashes.filter((c) => c.at === at && c.mode === "drop").length;
				const d = JSON.stringify([ok, cuts, w.crashes.length, s.digest, (await r.digest()).hash, (await w.digest()).hash]);
				await w.dispose(); await r.dispose();
				return d;
			};
			const a = await go();
			parts.push([`seed ${seed}, ${after} ns after: ${a.slice(0, 10)}`, a.startsWith("[true,1,1,")], [`seed ${seed}, ${after} ns after: again`, a === (await go())]);
		}
	}
	return { parts: [...parts, [`some came while they parked: ${while_ / 2}`, while_ >= 4]], note: `${while_ / 2} of 10 came while the machines parked` };
});

await row("what comes back after a power cut is the same machine", async () => {
	const parts: Part[] = [], faults: Faults = { preempt: { everyNs: 500_000, maxNs: 100_000 }, disk: { jitterNs: 300_000, slowPpm: 100_000, slowNs: 3_000_000 } };
	const nodes = (full: boolean): NodeSpec[] => options(1).nodes.slice(0, 2).map((n) => (full ? { ...n, faults, image: { ...n.image, nsPerInsn: 2, nsPerClockRead: 700, epoch: 1_900_000_000, memoryMiB: 48 } } : { name: n.name, image: n.image }));
	const w = await World.boot({ seed: 1, nodes: nodes(true) });
	await w.run({ until: 100e6 });
	const s = await w.snapshot(), was = (s.nodes.m0 as Snapshot).host;
	await w.dispose();
	for (const how of ["crash", "crashAt"] as const) {
		const go = async (full: boolean): Promise<[string, Snapshot, Machine[]]> => {
			const r = await World.restore(s, { nodes: nodes(full) });
			const before = r.nodes.get("m0")!;
			if (how === "crash") await r.crash("m0"); else await r.crashAt("m0", r.now("m0") + 1_000_000);
			await r.run({ until: s.t + 80e6 });
			const d = JSON.stringify(await r.digest()), again = (await r.snapshot()).nodes.m0 as Snapshot, m = r.nodes.get("m0")!;
			parts.push([`${how}: preempted`, events(m).filter((e) => e.kind === "jump").length > 50], [`${how}: with one machine's preemptions`, m.queue.h.filter((e) => e.kind === "preempt").length === 1], [`${how}: another machine`, m !== before]);
			await r.dispose();
			return [d, again, [before, m]];
		};
		const [a, x] = await go(false), [b] = await go(true);
		parts.push([`${how}: with and without the settings given again`, a === b], [`${how}: its clock`, JSON.stringify(x.host.time) === JSON.stringify(was.time) && was.time.nsPerRead === 700 && was.time.nsPerInsn === 2], [`${how}: its faults`, JSON.stringify(x.host.faults) === JSON.stringify(faults)], [`${how}: its memory`, x.memoryBytes === 48 << 20], [`${how}: its name`, x.host.name === "m0"]);
	}
	return { parts };
});

await row("a power cut takes what was inside the machine, and nothing else", async () => {
	const parts: Part[] = [], o = quiet(1, { latencyNs: 5e6, jitterNs: 0 });
	for (const n of o.nodes) n.image = { ...n.image, disks: [...n.image.disks!, { base: blank, size: 1 << 20 }] };
	for (const how of ["crash", "crashAt"] as const) for (const mode of ["drop", "keep"] as const) {
		let flying = 0;
		const w = await World.boot({ ...o, links: { "m0>m1": { latencyNs: 20e6 } }, onFrame: (f) => void (flying += +(f.bytes.length === 777)) }), name = `${how}, ${mode}`;
		await w.run({ until: 100e6 });
		const m = w.nodes.get("m1")!, luck = events(m).find((e) => e.kind === "random")!.b;
		send(w, 0, 1, 777); // sent before the cut, to arrive after it
		await w.run({ until: Infinity, stop: () => true });
		m.disks[1]!.write(8192, filled(65536, 7));
		m.queue.push(m.vtime + 3e6, "blk", { p: 0, dev: 1, op: 1, off: 1 << 19, bytes: 4096, status: 0, data: filled(4096, 7) });
		m.input("x\n", w.now("m1") + 2.5e6);
		const at = w.now("m1") + (how === "crash" ? 0 : 1_000_000), wire = (await w.digest()).wire;
		if (how === "crash") await w.crash("m1", mode); else await w.crashAt("m1", at, mode);
		if (how === "crash") parts.push([`${name}: the world's trace has it`, (await w.digest()).wire !== wire]);
		await w.run({ until: at + 30e6 });
		const n = w.nodes.get("m1")!, c = w.crashes[0]!, b = new Uint8Array(65536), u = new Uint8Array(4096);
		n.disks[1]!.read(8192, b); n.disks[1]!.read(1 << 19, u);
		parts.push([`${name}: once, at its time and as asked`, w.crashes.length === 1 && c.at === at && c.mode === mode && c.unflushed >= 1 && c.bytes >= 65536], [`${name}: unflushed writes on the second disk`, b.every((v) => v === (mode === "keep" ? 7 : 0))]);
		parts.push([`${name}: a write under way`, u.every((v) => !v) && c.underWay >= 1], [`${name}: a frame on its way comes`, flying === 1 && got(n, 777) === 1], [`${name}: input to come comes`, events(n).filter((e) => e.kind === "conIn").length === 1], [`${name}: other entropy`, events(n).find((e) => e.kind === "random")!.b !== luck], [`${name}: it runs`, !n.exit && n.icount > 0]);
		await w.dispose();
	}
	const seen: number[] = [], w = await World.boot({ ...o, onFrame: (f) => void seen.push(f.bytes.length) });
	await w.run({ until: 100e6 });
	send(w, 1, 0, 555);
	await w.crash("m1");
	parts.push(["what it had sent goes out", seen.includes(555)]);
	// m1's clock jumps far ahead of the others', so a frame that comes to it before the cut is still between two windows.
	w.nodes.get("m1")!.jump(80e6, w.now("m1"));
	send(w, 0, 1, 666);
	await w.run({ until: Infinity, stop: () => seen.includes(666) });
	await w.crash("m1");
	await w.run({ until: w.now("m1") + 30e6 });
	parts.push(["a frame that had come is lost", seen.includes(666) && got(w.nodes.get("m1")!, 666) === 0]);
	await w.dispose();
	return { parts };
});

await row("a machine boots again at the cut's own ns, whatever the kernel was doing", async () => {
	const parts: Part[] = [], o = quiet(2), first = new Set<number>();
	const w = await World.boot(o);
	await w.run({ until: 100e6 });
	const s = await w.snapshot(), look = await World.restore(s, { nodes: o.nodes });
	await look.run({ until: s.t + 30e6 });
	// 1 ns after a frame or a disk request leaves, the kernel is at work: it notices the cut only at its next look at the clock.
	const busy = events(look.nodes.get("m1")!).filter((e) => e.kind === "netTx" || e.kind === "blkSubmit").map((e) => e.t + 1).filter((t) => t > s.t + 1e6);
	let sent = 0;
	await w.dispose(); await look.dispose();
	parts.push(["times to cut at", busy.length >= 6]);
	for (let i = 0; i < 12; i++) {
		const out: Frame[] = [], r = await World.restore(s, { nodes: o.nodes, onFrame: (f) => { if (f.from === "m1") out.push(f); } }), at = i % 2 ? busy[Math.floor((i / 12) * busy.length)]! : s.t + 5e6 + i * 777_771;
		await r.crashAt("m1", at);
		await r.run({ until: at + 400_000 });
		first.add(events(r.nodes.get("m1")!)[0]!.t - at);
		sent += out.length;
		parts.push([`cut ${i}`, r.crashes[0]?.at === at && out.every((f) => f.t <= at)]);
		await r.dispose();
	}
	return { parts: [...parts, [`boots alike: ${[...first]}`, first.size === 1], ["m1 sends", sent > 20]], note: `${sent} frames of it, none sent between a cut and the boot` };
});

await row("several cuts of one machine, and a cut of one that sleeps", async () => {
	const w = await World.boot(options(1)), ats = [100e6, 100e6 + 40_000, 170e6, 250e6];
	for (const at of ats) await w.crashAt("m1", at);
	await w.run({ until: 260e6 });
	const parts: Part[] = [[`four: ${w.crashes.map((c) => c.at)}`, w.crashes.map((c) => c.at).join() === ats.join()]];
	await w.crashAt("m1", w.now("m1") + 1000); await w.crash("m1");
	await w.run({ until: w.now("m1") + 1e6 });
	parts.push([`one more by crash() with another to come: ${w.crashes.length} ${w.state.get("m1")!.exit?.message}`, w.crashes.length === 6 && !w.state.get("m1")!.exit]);
	await w.dispose();
	// Behind an interface that shows only its reports, as when it is elsewhere.
	const far = await World.boot({ seed: 1, nodes: [0, 1].map((i) => ({ name: `s${i}`, image: shell })), place: async (i, n, x) => { const m = await LocalMember.start(i, n, x); return { window: (u, f) => m.window(u, f), snapshot: (f) => m.snapshot(f), powerCut: (a, k) => m.powerCut(a, k), crash: (a, k) => m.crash(a, k), digest: () => m.digest(), dispose: () => m.dispose() }; } });
	await far.run({ until: 3e9 });
	const at = far.now("s1") + 1e6 + 1;
	await far.crashAt("s1", at);
	await far.run({ until: at + 1 });
	parts.push(["asleep", far.crashes.length === 1 && far.crashes[0]!.at === at]);
	await far.dispose();
	return { parts };
});

await row("now() is the earliest time of a cut", async () => {
	const parts: Part[] = [];
	let ahead = 0;
	for (let seed = 1; seed <= 10; seed++) {
		const w = await World.boot(options(seed));
		await w.run({ until: 100e6 });
		const at = w.now("m2");
		ahead = Math.max(ahead, at - w.t);
		parts.push([`seed ${seed}: before`, await refuses(() => w.crashAt("m2", at - 1))]);
		await w.crashAt("m2", at);
		await w.run({ until: at + 1e6 });
		parts.push([`seed ${seed}: at`, w.crashes[0]?.at === at]);
		await w.dispose();
	}
	return { parts, note: `a machine stood up to ${(ahead / 1e6).toFixed(1)} ms past the world` };
});

/** Every way to ask something of a world. */
const asks: Record<string, (w: World) => Promise<unknown>> = { run: (w) => w.run({ until: w.t + 1e6 }), snapshot: (w) => w.snapshot(), crash: (w) => w.crash("m0"), crashAt: (w) => w.crashAt("m0", w.now("m0") + 1e6), digest: (w) => w.digest() };
const said = async (f: () => Promise<unknown>): Promise<string> => { try { await f(); return "went on"; } catch (e) { return `${(e as Error).name}: ${(e as Error).message}`; } };
await row("a world whose host failed stays failed, whatever is asked of it", async () => {
	const parts: Part[] = [], G = WebAssembly as any, Real = G.Memory, noMemory = <T>(f: () => Promise<T>): Promise<T> => { G.Memory = class { constructor() { throw new RangeError("WebAssembly.Memory(): could not allocate memory"); } }; return f().finally(() => { G.Memory = Real; }); };
	const after = async (what: string, o: Partial<WorldOptions>, f: (w: World) => Promise<unknown>, host: boolean): Promise<void> => {
		const w = await World.boot({ ...options(1), ...o });
		await w.run({ until: 60e6 }).catch(() => {});
		const first = await said(() => f(w));
		parts.push([`${what}: ${first}`, host ? first.startsWith("HostFailure: ") : first.startsWith("Error: mine")]);
		for (const [k, ask] of Object.entries(asks)) parts.push([`${what}, then ${k}()`, (await said(() => ask(w))) === first]);
		await w.dispose();
	};
	await after("a reboot in run()", {}, (w) => noMemory(async () => { await w.crashAt("m1", w.now("m1") + 1000); await w.run({ until: w.t + 5e6 }); }), true);
	await after("a reboot in crash()", {}, (w) => noMemory(() => w.crash("m1")), true);
	await after("a reboot in snapshot()", {}, (w) => noMemory(async () => { await w.crashAt("m1", w.now("m1")); await w.snapshot(); }), true);
	await after("a frame that can't be kept", {}, (w) => { w.nodes.get("m1")!.opts.net!.send = () => { throw new RangeError("Array buffer allocation failed"); }; return w.run({ until: 900e6 }); }, true);
	for (const cb of ["onFrame", "onConsole"] as const) await after(cb, { [cb]() { throw new Error("mine"); } }, (w) => w.run({ until: 900e6 }), false);
	const o = options(1), w = await World.boot(o);
	await w.run({ until: 60e6 });
	const s = await w.snapshot();
	parts.push(["boot", (await said(() => noMemory(() => World.boot(o)))).startsWith("HostFailure")], ["restore", (await said(() => noMemory(() => World.restore(s, { nodes: o.nodes })))).startsWith("HostFailure")]);
	const p = w.run({ until: 90e6 });
	parts.push(["two calls at once", (await said(() => w.run({ until: 95e6 }))) === "Error: the world is running"], ["the first is unharmed", (await p) === "time"]);
	for (const bad of [() => w.crash("m9"), () => w.crashAt("m1", 5), () => w.crashAt("m1", NaN)]) parts.push(["a mistake of the caller's", await refuses(bad)]);
	parts.push(["and does no harm", (await w.run({ until: 100e6 })) === "time"]);
	await w.dispose();
	const m = await Machine.boot({ image: shell, seed: 1, onConsole() { throw new RangeError("no memory"); } });
	for (const i of [1, 2]) parts.push([`a machine, ${i}`, (await said(() => m.run({ until: 60e6 }))).startsWith("HostFailure")]);
	return { parts };
});

await row("a guest that can't be captured now, or breaks, is no failure of the host", async () => {
	const parts: Part[] = [], slow = { disk: { slowPpm: 1_000_000, slowNs: 60e9, jitterNs: 0 } };
	const go = async (): Promise<string> => {
		const sizes: number[] = [], w = await World.boot({ seed: 1, nodes: [0, 1].map((i) => ({ name: `m${i}`, image: { ...shell, disks: [{ base: blank, size: 1 << 20 }] }, faults: slow })), onFrame: (f) => void sizes.push(f.bytes.length) });
		await w.run({ until: 60e9, stop: (x) => [...x.state.values()].every((s) => /# $/.test(s.console)) });
		w.nodes.get("m1")!.input("dd if=/dev/vda of=/dev/null bs=4k count=1 iflag=direct 2>/dev/null || dd if=/dev/wda of=/dev/null bs=4k count=1 iflag=direct\n");
		await w.run({ until: w.t + 1e9 });
		send(w, 0, 1, 333); send(w, 1, 0, 444);
		const why = await said(() => w.snapshot()), sent = sizes.includes(333) && sizes.includes(444), on = await w.run({ until: w.t + 200e9 });
		w.nodes.get("m0")!.input("echo still h''ere\n");
		await w.run({ until: w.t + 1e9 });
		const later = await said(() => w.snapshot()), r = JSON.stringify([why.replace(/.*(m\d: snapshot).*(did not park).*/, "$1 $2"), sent, on, w.state.get("m0")!.console.includes("still here"), later, (await w.digest()).hash]);
		await w.dispose();
		return r;
	};
	const a = await go();
	parts.push([`refused, and it goes on: ${a}`, a.startsWith('["m1: snapshot did not park",true,"time",true,"went on"')], ["again", a === (await go())]);
	const m = await sh({ telemetry: { onRecords() {} } }), tel = Number(m.ex.kw_tel.value);
	m.dv.setUint32(tel + 24, (m.dv.getUint32(tel + 24, true) + (3 << 20)) >>> 0, true); // what a guest with /dev/mem can do to itself
	m.input("i=0; while [ $i -lt 20000 ]; do i=$((i+1)); done\n");
	const why = await said(() => m.run({ until: m.vtime + 5e9 }));
	parts.push([`a guest that breaks its telemetry: ${why} ${m.exit?.kind}`, why === "went on" && m.exit?.kind === "trap"]);
	return { parts };
});

await row("the links do what they are set to", async () => {
	const parts: Part[] = [], o = quiet(1, { latencyNs: 3e6, jitterNs: 0 }), w = await World.boot({ ...o, links: { "m0>m1": { latencyNs: 9e6 } } });
	await w.run({ until: 60e6 });
	const s = await w.snapshot();
	await w.dispose();
	/** The frames after `f`, by link, with what became of them. */
	const watch = async (x: Partial<WorldOptions>, f: (r: World) => unknown): Promise<string[]> => {
		const seen: string[] = [], r = await World.restore(s, { nodes: o.nodes, ...x, seed: undefined, onFrame: (y) => { if (y.bytes.length === 99) seen.push(`${y.from}>${y.to} ${y.fate} ${y.arrives - y.t} x${y.copies}`); } });
		await f(r);
		await r.run({ until: r.t + 12e6 });
		await r.dispose();
		return seen.sort();
	};
	const all = (r: World): void => { for (const i of [0, 1, 2]) send(r, i, "all", 99); };
	parts.push(["kept by a restore, and nobody hears itself", (await watch({}, all)).join() === "m0>m1 ok 9000000 x1,m0>m2 ok 3000000 x1,m1>m0 ok 3000000 x1,m1>m2 ok 3000000 x1,m2>m0 ok 3000000 x1,m2>m1 ok 3000000 x1"]);
	parts.push(["replaced by a restore", (await watch({ link: { latencyNs: 7e6 }, links: { "m1>m0": { latencyNs: 8e6, dupPpm: 1_000_000 } } }, (r) => { send(r, 0, 1, 99); send(r, 1, 0, 99); })).join() === "m0>m1 ok 7000000 x1,m1>m0 ok 8000000 x2"]);
	parts.push(["cut one way", (await watch({}, (r) => { r.partition(["m0"], ["m1"], true); send(r, 0, 1, 99); send(r, 1, 0, 99); })).join() === "m0>m1 cut 9000000 x0,m1>m0 ok 3000000 x1"]);
	parts.push(["cut both ways", (await watch({}, (r) => { r.partition(["m0"], ["m1"]); send(r, 0, 1, 99); send(r, 1, 0, 99); })).join() === "m0>m1 cut 9000000 x0,m1>m0 cut 3000000 x0"]);
	{ // A cut spares what is already on the wire, and a copy never comes before its frame.
		const r = await World.restore(s, { nodes: o.nodes, link: { latencyNs: 3e6, dupPpm: 1_000_000 } });
		for (let i = 0; i < 20; i++) send(r, 0, 2, 99 + i);
		await r.run({ until: r.t + 1 });
		r.partition(["m0"], ["m2"]);
		await r.run({ until: r.t + 8e6 });
		const n = Array.from({ length: 20 }, (_, i) => got(r.nodes.get("m2")!, 99 + i));
		parts.push([`frames in flight: ${n}`, n.every((x) => x === 2)]);
		await r.dispose();
	}
	{ // A copy never comes before its frame. Machines that only send and listen, since it takes thousands of frames to see 1 us in 1 ms.
		const first = new Map<number, number>(), early: number[] = [];
		let copies = 0;
		const x = await World.boot({
			seed: 3, nodes: o.nodes.slice(0, 2), link: { latencyNs: 3e6, dupPpm: 1_000_000 }, onFrame: (f) => void first.set(f.t, f.arrives),
			place: async (i) => {
				let t = 0;
				return {
					async window(until: number, frames: { bytes: Uint8Array; at: number }[]) {
						for (const f of frames) { copies++; if (f.at < first.get(new DataView(f.bytes.buffer, f.bytes.byteOffset).getUint32(20))!) early.push(f.at); }
						const out = i || t ? [] : Array.from({ length: 20_000 }, (_, k) => { const b = frame(0, 1, 60); new DataView(b.buffer).setUint32(20, k); return { bytes: b, t: k }; });
						t = until;
						return { out, text: "", vtime: t, next: t, exit: null, crashes: [] };
					},
				} as any;
			},
		});
		await x.run({ until: 20e6 });
		parts.push([`${copies} arrivals, ${early.length} copies before their frame`, copies === 40_000 && !early.length]);
	}
	{ // What onFrame gets is the caller's to write to, and a link's settings are whole numbers.
		const go = async (scribble: boolean): Promise<string> => { const x = await World.restore(s, { nodes: o.nodes, onFrame: (f) => void (scribble && f.bytes.fill(0)) }); all(x); await x.run({ until: x.t + 60e6 }); const d = (await x.digest()).hash; await x.dispose(); return d; };
		parts.push(["a callback that writes to a frame", (await go(true)) === (await go(false))]);
		for (const link of [{ latencyNs: 300_000.5 }, { jitterNs: -1 }, { lossPpm: NaN }]) parts.push([`refused: ${JSON.stringify(link)}`, await refuses(() => World.boot({ ...o, link }))]);
	}
	const wires = await Promise.all(([{}, { "m0>m1": {} }, { "m0>m1": { dupPpm: 1 } }] as Record<string, object>[]).map(async (links) => { const x = await World.boot({ ...o, links }), d = await x.digest(); await x.dispose(); return d.hash; }));
	parts.push(["a link's settings are in the digest", new Set(wires).size === 3]);
	{ // Windows as short as the shortest link of all.
		const x = await World.boot({ ...quiet(1), links: { "m0>m1": { latencyNs: 50_000 } } });
		await x.run({ until: 300e6 });
		const late = Math.max(...[...x.nodes.values()].map((m) => m.stats.lateNs));
		parts.push([`one short link: ${late} ns late`, late < 50]);
		await x.dispose();
	}
	return { parts };
});

await row("branches: other links' luck, other times, other names", async () => {
	const parts: Part[] = [], o = quiet(1, { jitterNs: 1_000_000 }), w = await World.boot(o), luck: Record<string, string> = {};
	await w.run({ until: 100e6 });
	const s = await w.snapshot();
	await w.run({ until: 110e6 });
	const s2 = await w.snapshot();
	await w.dispose();
	for (const [k, from, seed] of [["on", s, undefined], ["again", s, undefined], ["a", s, "a"], ["b", s, "b"], ["a later", s2, "a"]] as const) {
		const delays: number[] = [], r = await World.restore(from, { nodes: o.nodes, seed, onFrame: (f) => { if (f.bytes.length === 99) delays.push(f.arrives - f.t); } });
		for (let i = 0; i < 8; i++) send(r, 0, 1, 99);
		await r.run({ until: r.t + 1e6 });
		luck[k] = delays.join();
		await r.dispose();
	}
	parts.push(["the same goes on the same", luck.on === luck.again && luck.on!.split(",").length === 8], ["4 different", new Set(Object.values(luck)).size === 4]);
	const f = forkSeed(forkSeed("s", "a", 5), "b", 7);
	parts.push(["a name can't pass for two", f !== forkSeed("s", "a@5/b", 7) && forkSeed("s", 1, 2) === "s/1@2"]);
	return { parts };
});

await row("a disk keeps every byte where it was written", async () => {
	const image = new Uint8Array(6000).map((_, i) => 1 + (i % 250)), parts: Part[] = [], r = new Prng(5);
	const d = new Disk({ base: image, size: 1 << 20, cacheBytes: 32768 }), want = new Uint8Array(1 << 20);
	want.set(image);
	const durable = want.slice(), pending: [number, Uint8Array][] = [], same = (x: Disk, w: Uint8Array): boolean => { const b = filled(1 << 20, 77); x.read(0, b); return hash(b) === hash(w); };
	parts.push(["past the image are zeros", same(d, want)]);
	let ok = true, left = 0;
	for (let i = 0; i < 400; i++) {
		const n = 512 * (1 + r.below(12)), off = 512 * r.below((1 << 11) - 12), b = filled(n, 1 + r.below(255));
		d.write(off, b); want.set(b, off); pending.push([off, b]);
		while (pending.reduce((k, [, x]) => k + x.length, 0) > 32768) { const [o2, x] = pending.shift()!; durable.set(x, o2); } // the oldest first, and no more than it must
		if (r.below(20) === 0) { // a flush covers what had completed when it was issued, not what completes before it does
			const upto = d.seq, late = filled(512, 9), at = 512 * r.below(2000), n0 = pending.length;
			d.write(at, late); want.set(late, at);
			for (const [o2, x] of pending.splice(0, n0)) durable.set(x, o2);
			pending.push([at, late]);
			d.flush(upto);
		}
		if (i % 20 === 0) { ok &&= same(d, want) && same(d.powerLoss(1, "drop"), durable) && same(d.powerLoss(1, "keep"), want) && d.cache.length === pending.length; left += pending.length; }
	}
	parts.push(["400 writes against a plain array", ok], ["with a cache in use", left > 40]);
	const a = new Uint8Array((1 << 20) + 100), b = a.slice(), id = (x: Uint8Array): string => contentId(x, base.hash);
	b[a.length - 1] = 1;
	parts.push(["an image is known by its last byte too", id(a) !== id(b) && id(a) === id(a.slice())]);
	// Measured: 4 to 14 times the roomy one's cost, the most on a busy box; 27 to 48 times when every write adds the whole cache up again.
	const cost = (cacheBytes: number): number => { // us per write, the best of five
		const x = new Disk({ base: blank, size: 64 << 20, cacheBytes });
		for (let i = 0; i < 9000; i++) x.write(i * 4096, filled(4096, i & 255));
		return Math.min(...[0, 1, 2, 3, 4].map(() => { const t = performance.now(); for (let i = 0; i < 4000; i++) x.write((9000 + (i % 7000)) * 4096, filled(4096, i & 255)); return (performance.now() - t) / 4; }));
	};
	const roomy = cost(1 << 30), full = cost(32 << 20);
	parts.push([`a full cache costs little: ${full.toFixed(0)} us a write, not ${roomy.toFixed(0)}`, full < 20 * roomy]);
	return { parts, note: `a write of 4 KiB takes ${roomy.toFixed(1)} us, with the cache full ${full.toFixed(1)}` };
});

await row("a disk that fails says so, and keeps what it had", async () => {
	const m = await sh({ image: { ...shell, disks: [{ base: blank, size: 1 << 20 }] }, faults: { disk: { eioPpm: 1_000_000 } } });
	m.input("dd if=/dev/urandom of=/dev/wda bs=4k count=4 oflag=direct; echo wr''ite=$?; dd if=/dev/zero of=/dev/wda bs=4k count=0 conv=fsync,notrunc; echo fl''ush=$?\n");
	await m.run({ console: /flush=\d/, until: m.vtime + 60e9 });
	const done = events(m).filter((e) => e.kind === "blkDone");
	return { parts: [["the write fails", /write=1/.test(m.console)], ["nothing was written", m.disks[0]!.view.size === 0], [`${done.length} requests, all failed`, done.length > 0 && done.every((e) => e.b === 5)]] };
});

await row("input and frames that wait are all kept", async () => {
	const m = await sh({ net });
	m.input("stty raw -echo; head -c 9000 | md5sum; stty sane\n");
	await m.run({ until: m.vtime + 50e6 });
	const text = Array.from({ length: 9000 }, (_, i) => String.fromCharCode(97 + ((i * 7 + (i >> 5)) % 26))).join(""), sum = createHash("md5").update(text).digest("hex");
	m.input(text);
	await m.run({ console: /[0-9a-f]{32}/, until: m.vtime + 5e9 });
	const parts: Part[] = [["9,000 characters", m.console.includes(sum)]];
	m.consoleMark(); m.input("ip link set eth0 down; echo of''f\n");
	await m.run({ console: /off/ });
	for (let i = 0; i < 1000; i++) m.receive(filled(60, i & 255), m.vtime + 1000);
	await m.run({ until: m.vtime + 50_000 });
	const s = await m.snapshot();
	parts.push(["1,000 frames", s.host.rx.length === 1000]);
	// More than the terminal takes, with nobody reading yet: the rest is the machine's to keep, and a copy has it too.
	const w = await sh(), long = text.repeat(200), whole = createHash("md5").update(long).digest("hex");
	w.input(`stty raw -echo; sleep 1; head -c ${long.length} | md5sum; stty sane\n`);
	await w.run({ until: w.vtime + 50e6 });
	w.input(long);
	await w.run({ until: w.vtime + 100e6 });
	const early = await w.snapshot(), copy = await Machine.restore(early, { image: shell });
	for (const x of [w, copy]) await x.run({ console: /[0-9a-f]{32}/, until: x.vtime + 60e9 });
	parts.push([`${early.host.input.reduce((n, b) => n + b.length, 0)} bytes unread in a snapshot`, early.host.input.length > 0], ["read in the original", w.console.includes(whole)], ["and in the copy", copy.console.includes(whole)]);
	return { parts };
});

await row("telemetry has every record, in order", async () => {
	const recs: Uint8Array[] = [], m = await sh({ telemetry: { samplePeriod: 499, onRecords: (b) => void recs.push(b) } }), parts: Part[] = [];
	m.input("i=0; while [ $i -lt 90000 ]; do i=$((i+1)); done; echo f''in\n");
	await m.run({ console: /fin/, until: m.vtime + 60e9 });
	const all = Buffer.concat(recs), kinds = new Set<number>();
	let at = 0, n = 0, ok = true;
	while (at < all.length && ok) { const type = all.readUInt16LE(at), len = all.readUInt16LE(at + 2), ts = Number(all.readBigUInt64LE(at + 8)); ok = len >= 8 && len % 8 === 0 && type <= 15; ok &&= !type || (ts <= m.vtime && all.readUInt32LE(at + 4) < 1000); kinds.add(type); at += len || 1; n++; }
	parts.push([`${n} records in ${(all.length / 1048576).toFixed(1)} MiB, up to ${at}`, ok && at === all.length && all.length > 3 << 20 && m.stats.telDropped === 0]);
	m.dispose();
	return { parts };
});

await row("a stop in an idle wait leaves nothing in guest memory", async () => {
	const parts: Part[] = [];
	for (const seed of [1, 2]) for (const at of [100_000, 1_234_567]) {
		const go = async (stops: number[]): Promise<string> => {
			const m = await sh({ seed }), t = Math.ceil(m.vtime / 1e6) * 1e6 + 1e6;
			m.input("sleep 1\n", t); m.jump(1000, t + 60e6); // it sleeps, with an event still to come
			for (const s of [...stops, 1_400_000]) await m.run({ until: t + 50e6 + s });
			const d = JSON.stringify([m.nextActivity > m.vtime, m.digest()]);
			m.dispose();
			return d;
		};
		const a = await go([]);
		parts.push([`seed ${seed}, ${at} ns into it`, a.startsWith("[true,") && a === (await go([at]))]);
	}
	return { parts };
});

await row("a snapshot holds every page that a program can see", async () => {
	const parts: Part[] = [];
	for (const seed of [1, 2]) {
		const m = await sh({ seed });
		m.input("mkdir -p /tmp; for i in 1 2 3 4 5 6 7 8 9; do dd if=/dev/urandom of=/tmp/f$i bs=37k count=$i 2>/dev/null; done; rm /tmp/f2 /tmp/f5 /tmp/f7; cat /tmp/f* | md5sum | cut -c1-8; echo f''in\n");
		await m.run({ console: /fin\r?\n/, until: 100e9 });
		const s = await m.snapshot(), sum = /\n([0-9a-f]{8})\r?\n/.exec(m.console.slice(-200))?.[1], r = await Machine.restore(s, { image: shell });
		r.input("cat /tmp/f* | md5sum | cut -c1-8; echo d''one\n");
		await r.run({ console: /done\r?\n/, until: r.vtime + 10e9 });
		parts.push([`seed ${seed}: ${sum}`, !!sum && /([0-9a-f]{8})\r?\n/.exec(r.console.slice(-200))?.[1] === sum]);
		m.dispose(); r.dispose();
	}
	return { parts };
});

await row("a snapshot goes on only with the kernel, files and disks it was taken with", async () => {
	const base = new Uint8Array(1 << 20).fill(7), image = { ...guest("mesh"), disks: [{ base }] }, m = await Machine.boot({ image, seed: 1 }), parts: Part[] = [];
	await m.run({ until: 60e6 });
	const s = await m.snapshot(), b = encodeSnapshot(s), flip = (x: Uint8Array): Uint8Array => { const y = x.slice(); y[x.length >> 1]! ^= 1; return y; };
	m.dispose();
	const on = (x: object): Promise<string> => said(() => Machine.restore(s, { image: { ...image, ...x } }).then((r) => r.dispose()));
	for (const [name, x, want] of [
		["the same", {}, "went on"], ["a copy of the files", { initrd: image.initrd!.slice() }, "went on"], ["another kernel", { kernelId: "another" }, "another kernel"], ["other files", { initrd: flip(image.initrd!) }, "another initrd"], ["another command line", { cmdline: "x" }, "another cmdline"],
	] as const) parts.push([name, (await on(x)).includes(want)]);
	// A snapshot in memory brings its disks along, so nothing but this check would notice another image.
	for (const [name, disks, want] of [
		["a copy of the disk", [{ base: base.slice(), size: 1 << 20 }], "went on"], ["another disk", [{ base: flip(base) }], "disk 0: id"], ["no disk", undefined, "the image has 0"], ["one more disk", [{ base }, { base }], "the image has 2"],
		["a larger disk", [{ base, size: 2 << 20 }], "disk 0: size"], ["a disk for reading", [{ base, readOnly: true }], "disk 0: readOnly"], ["a smaller cache", [{ base, cacheBytes: 4096 }], "disk 0: cacheBytes"],
	] as const) parts.push([`${name}, in memory`, (await on({ disks })).includes(want)], [`${name}, from bytes`, (await said(async () => decodeSnapshot(b, { ...image, disks: disks as never }))).includes(want)]);
	return { parts };
});

await row("nothing in src/, or in what it takes from ../aot, names a clock, a timer or a source of entropy", async () => {
	const dir = new URL("../src/", import.meta.url), names = /\b(Date|performance|crypto|Math\s*\.\s*random|setTimeout|setInterval|setImmediate|requestAnimationFrame|Atomics|hrtime|getRandomValues|randomUUID|process)\b/, parts: Part[] = [];
	for (const f of [...readdirSync(dir), "../../aot/src/native.ts", "../../aot/src/prepare.ts"]) {
		if (!f.endsWith(".ts") || f === "node.ts") continue; // node.ts reads the files of an image, before anything runs
		const code = readFileSync(new URL(f, dir), "utf8").replace(/\/\*[\s\S]*?\*\/|(^|[^:])\/\/.*$/gm, "$1").replace("(globalThis as any).process?.versions?.node", "").replace("crypto.subtle.digest(", "") /* a hash */, hit = names.exec(code);
		parts.push([`${f}: ${hit?.[0]}`, !hit]);
	}
	return { parts };
});

finish();

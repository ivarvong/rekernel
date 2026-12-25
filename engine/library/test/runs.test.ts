// SPDX-License-Identifier: MIT
// The promise behind RUN: a seed leads to the same run in every version that has the same RUN, on the same kernel. runs.json holds what eight runs
// led to, with every kind of fault and everything that a caller can do. If this fails, runs have changed: raise RUN, and only then `node test/runs.test.ts write`.
// On another kernel only the events are compared, since recipes and digests have the kernel's id in them.
// `node tools/plants.ts` changes the code in ways that this must notice.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { type Event, RUN, type World, type WorldSpec, explain, loadKernel, loadSnapshot, replay } from "../src/node.ts";
import { DISK, boot, busy, busybox, closer, drive, flakyTest, guest, kv, mib, one, state, tar, whenUp } from "./help.ts";

// Each kernel has a file of its own.
const { whole: folder, os } = await loadKernel(), file = new URL(folder ? `runs-${os}.json` : "runs.json", import.meta.url), programs = "The programs aren't the ones that runs.json was made with: another version of Go builds others.";
interface Kept { run: number; kernel: string; programs: string; runs: Record<string, { machines: string; events: string; count: number; recipe: string; state: string }> }
const hash = (s: string | Uint8Array): string => createHash("sha256").update(s).digest("hex").slice(0, 16);
/** Everything that events say, as a line of text and field by field. */
const whole = (es: Event[]): string => es.map((e) => `${explain(e)} ${JSON.stringify(e, (_, x) => (typeof x === "bigint" ? `${x}n` : x instanceof Uint8Array ? hash(x) : x))}`).join("\n");
/** Two machines that do the same at the same time, to a third. */
const twins = (): WorldSpec => ({ machines: { a: { run: "echo up; ping -c 4 -i 0.002 c" }, b: { run: "echo up; ping -c 4 -i 0.002 c" }, c: { run: "echo up; wget -q -O - http://a/" } } });
/** What the others leave out: three machines, a root, failing disks, corrupted frames, comparisons, going back, bytes and back. */
const rest = (): WorldSpec => ({
	machines: {
		a: { root: tar({ "bin/sh": busybox(), "bin/busybox-a": busybox(), "etc/motd": "hi\n" }), disk: true, memory: mib(64), faults: { disk: { read: "70us", error: 0.01, slow: { chance: 0.1, upTo: "2ms" } } },
			run: "for i in 1 2; do while :; do busybox-a dd if=/bin/busybox-a of=/data/$i bs=4k count=8 oflag=direct conv=notrunc 2>/dev/null; done & done; while :; do echo x >> /data/x; busybox-a fsync /data/x; done" },
		b: { files: { "/etc/x": { data: "x", mode: 0o600 } }, run: "sh -c 'kill -9 $$'; false; ping -i 0.0003 a & while :; do /bin/true; sleep 0.002; done", faults: { interrupt: { every: "2ms" } } }, c: { run: "for i in 1 2 3 4; do ping -i 0.0002 b & done; wait" },
	},
	network: { latency: "100us", jitter: "50us", loss: 0.02, duplicate: 0.1, corrupt: 0.2, slow: { chance: 0.1, upTo: "1ms" }, links: { "c>b": { slow: { chance: 0.5, upTo: "1ms" } } } },
	watch: closer({ compare: ["/bin/busybox"], data: 100 }),
});
async function driveRest(w: World): Promise<World> {
	await w.run({ until: whenUp("9ms") });
	await w.powerCut("a", { mode: "keep" });
	await w.partition("b", ["a", "c"]);
	await w.run({ for: "3ms" });
	await w.heal();
	await w.powerCut("b", { at: w.t + 1_000_001 });
	for (const mode of ["keep", "torn"] as const) await w.powerCut("a", { at: w.t + 1_000_001, mode });
	await w.run({ for: "5ms" });
	await w.powerCut("a", { mode: "drop" });
	await w.run({ for: "4ms" });
	const back = await w.rewind(w.t - 1_700_000), spec = rest(), s = await loadSnapshot((await back.snapshot()).encode(), spec);
	const on = await s.branch({ seed: "b/1@2%" });
	on.random(2 ** 50);
	// The copy was made while a machine was starting, and that one is ahead now. Something is done at the end of each window.
	for (let i = 0; i < 4; i++) { await on.run({ for: "1ms", stop: () => true }); await on.reseed(i); }
	await on.exec("a", "busybox-a cat /etc/motd; for i in x 1 2; do busybox-a md5sum /data/$i; done; busybox-a ls -la / /data");
	// Copies made while programs come and go.
	for (let i = 0; i < 6; i++) { await on.run({ for: 137_000 }); await on.snapshot(); }
	return on;
}
/** Long links, so that frames are always on their way: when the network is cut and mended, when a snapshot is taken, and in a branch with other faults and the same luck. */
const far = (): WorldSpec => ({
	machines: { a: { files: { "/bin/guest": guest }, run: "guest unknown; ping -i 0.0007 b", faults: { interrupt: { every: "1ms", upTo: "1ms" } } }, b: { run: "ping -i 0.0009 a & while :; do echo x | wc -c; sleep 0.002; done" } },
	network: { latency: "5ms", jitter: "2ms" },
});
async function driveFar(w: World): Promise<World[]> {
	await w.run({ until: whenUp("20ms") });
	await w.partition("a", "b");
	await w.run({ for: "3ms" });
	const cut = await w.snapshot(), one = await cut.branch();
	await one.run({ for: "6ms" });
	await one.heal();
	await one.run({ for: "12ms" });
	const flying = await one.snapshot(), two = await flying.branch(), three = await flying.branch({ faults: { a: { interrupt: { every: "500us", upTo: "2ms" } } } });
	for (const x of [one, two, three]) { await x.run({ for: "9ms" }); for (let i = 0; i < 9; i++) x.random(i + 2); }
	return [w, one, two, three];
}
/** Machines that mostly wait, so that much is done at one moment of the world's clock; and many requests to a disk that fails often. */
const quiet = (): WorldSpec => ({ machines: { d: { disk: true, files: { "/bin/guest": guest } }, e: { disk: true, faults: { disk: { error: 0.02, slow: { chance: 0.05, upTo: "300us" } } } } } });
async function driveQuiet(w: World): Promise<World[]> {
	await w.exec("e", `dd if=${DISK} of=/dev/null bs=4k count=2000 iflag=direct conv=noerror 2>&1 | wc -l`);
	await w.exec("d", "dd if=/dev/zero of=/data/f bs=4k count=40; sync");
	// The superblock, which is never torn, before other writes, which are: so how it is drawn shows in them.
	const block = `for i in 1 2 3 4 5 6 7 8; do dd if=${DISK} of=${DISK} bs=4k count=1 iflag=direct oflag=direct conv=notrunc; done 2>/dev/null; `;
	for (const [i, mode] of (["keep", "drop", "torn"] as const).entries()) {
		await w.run({ for: "50ms" });
		await w.exec("d", `${block}dd if=/bin/busybox of=/data/f bs=4k count=40 skip=${40 * i + 4} oflag=direct conv=notrunc 2>&1`);
		await w.powerCut("d", { mode });
		await w.exec("d", "md5sum /data/f");
	}
	const one = await w.branch({ watch: { programs: ["/bin/guest"] } });
	await one.exec("d", "guest calls; echo $?; wc -c /tmp/calls");
	return [w, one];
}
/** A machine that ends while others send to it, and that a power cut wakes with frames on their way. */
const ends = (): WorldSpec => ({ machines: { x: { run: "while :; do while echo x; do :; done | nc -u y 9; done 2>/dev/null" }, y: { run: "nc -u -l -p 9 >/dev/null & usleep 20000; poweroff -f", faults: { interrupt: { every: "300us", upTo: "3ms" } } }, z: { run: "ping -i 0.0004 y" } }, network: { latency: "1ms", jitter: "100us" }, watch: { calls: false } });
async function driveEnds(w: World): Promise<World> {
	await w.waitFor((e) => e.type === "end");
	await w.run({ for: "2ms" });
	await w.partition("z", "y", { oneWay: true });
	await w.powerCut("y");
	await w.run({ for: "5ms" });
	// With frames on their way, and some that came while it was interrupted.
	for (let i = 0; i < 8; i++) { await w.run({ for: "9ms", stop: (e) => e.type === "interrupt" && e.machine === "y" && e.ns > 1.5e6 }); await w.powerCut("y"); }
	await w.run({ for: "3ms" });
	return w;
}
// One read of the disk in a hundred fails, and with the first seed the stock kernel can't mount it.
const luck = (folder ? "a/b@c%1" : "a/b@c%") as any;
const all: [string, () => WorldSpec, number][] = [["one machine, seed 1", one, 1], ["two machines, seed 1", busy, 1], ["two machines, seed 2", busy, 2], ["twins, with all defaults", twins, 1], ["three machines and the rest", rest, luck], ["two machines far apart", far, 1], ["two machines that wait", quiet, 1], ["a machine that ends", ends, 1]];

const make = async (spec: WorldSpec, seed: number): Promise<Kept["runs"][string]> => {
	if (spec.network?.latency === "5ms") {
		const worlds = await driveFar(await boot({ ...spec, seed })), last = worlds.at(-1)!, drawn = worlds.map((w) => [6, 100, 2 ** 40].map((n) => w.random(n))), recipe = await last.recipe();
		return { machines: recipe.machines, events: hash(whole(worlds.flatMap((w) => w.events)) + JSON.stringify([drawn, worlds.map((w) => w.unseen)])), count: worlds.reduce((n, w) => n + w.events.length, 0), recipe: JSON.stringify(recipe), state: (await Promise.all(worlds.map(state))).at(-1)! };
	}
	if (spec.machines.z) {
		const w = await driveEnds(await boot({ ...spec, seed })), recipe = await w.recipe();
		return { machines: recipe.machines, events: hash(whole(w.events)), count: w.events.length, recipe: JSON.stringify(recipe), state: await state(w) };
	}
	if (spec.machines.d) {
		const [was, w] = (await driveQuiet(await boot({ ...spec, seed }))) as [World, World], recipe = await w.recipe();
		return { machines: recipe.machines, events: hash(whole([...was.events, ...w.events]) + JSON.stringify([was.unseen, w.unseen])), count: was.events.length + w.events.length, recipe: JSON.stringify(recipe), state: await state(w) };
	}
	if (spec.machines.a?.root) {
		const b = await boot({ ...spec, seed }), w = await driveRest(b), recipe = await w.recipe();
		return { machines: recipe.machines, events: hash(whole([...b.events, ...w.events]) + JSON.stringify([b.unseen, w.unseen])), count: b.events.length + w.events.length, recipe: JSON.stringify(recipe), state: await state(w) };
	}
	const w = await boot({ ...spec, seed });
	if (w.machines[0] === "a") await w.run({ until: whenUp("20ms") }); else await drive(w);
	const drawn = w.random(1e9), s = await w.snapshot(), b = await s.branch({ seed: "branch", ...(w.machines.length > 1 ? { network: { latency: "1ms", loss: 0.05 } } : {}), faults: { [w.machines[0]!]: { interrupt: { every: "300us", upTo: "1ms" } } } });
	await b.exec(w.machines[0]!, "echo $RANDOM $(date +%s%N); wget -q -O - http://127.0.0.1:8080/x1; flaky.test; true");
	if (spec.machines[w.machines[0]!]!.disk) {
		// Writes that have reached the disk's cache, and that no flush covers.
		await b.exec(w.machines[0]!, "dd if=/bin/busybox of=/data/u bs=4k count=12 oflag=direct");
		await b.powerCut(w.machines[0]!);
	}
	const ping = (): Promise<unknown> => b.exec(w.machines.at(-1)!, `ping -c 20 -i 0.001 ${w.machines[0]}; true`);
	await ping();
	const drew = b.random(1e9);
	await b.reseed("later"); await ping();
	const said = whole([...w.events, ...b.events]) + [drawn, drew, b.random(1e9)], recipe = await b.recipe();
	return { machines: recipe.machines, events: hash(said), count: w.events.length + b.events.length, recipe: JSON.stringify(recipe), state: await state(b) };
};
if (process.argv[2] === "write") {
	const runs: Kept["runs"] = {};
	for (const [name, spec, seed] of all) runs[name] = await make(spec(), seed);
	writeFileSync(file, `${JSON.stringify({ run: RUN, kernel: (await loadKernel()).id, programs: hash(kv) + hash(flakyTest) + hash(guest), runs } satisfies Kept, null, "\t")}\n`);
} else {
	const kept = JSON.parse(readFileSync(file, "utf8")) as Kept;
	const other = kept.programs !== hash(kv) + hash(flakyTest) + hash(guest);
	const kernel = (await loadKernel()).id, tested = kept.kernel === kernel;
	test("the version is that of runs.json", () => { assert.equal(kept.run, RUN); });
	test("the kernel is that of runs.json", { skip: tested ? false : `it is ${kernel}, and not ${kept.kernel}: only events are compared` }, () => {});
	for (const [name, spec, seed] of all) test(name, async () => {
		if (other && spec !== twins && spec !== rest && spec !== quiet && spec !== ends) assert.fail(programs);
		const now = await make(spec(), seed), was = kept.runs[name]!;
		if (!tested) return void assert.deepEqual([now.machines, now.count, now.events], [was.machines, was.count, was.events]);
		assert.deepEqual(now, was);
		assert.equal(await state(await replay(JSON.parse(was.recipe), spec())), was.state, "the recipe that was kept");
	});
}

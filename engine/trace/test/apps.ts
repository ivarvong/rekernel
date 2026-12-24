// SPDX-License-Identifier: MIT
// Unmodified etcd (three machines), Redis and SQLite: is the world the same with every machine watched, and what does it cost?
//   apps.ts [what=etcd,redis,sqlite] [seeds=1-2] [modes=off,again,idle,calls,once,program,all] [n=<work>] [jit]      each run is a process of its own
//   apps.ts one=redis seed=1 mode=program       one run, as JSON
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { loadImage } from "../.machine/src/node.ts";
import { World } from "../.machine/src/world.ts";
import { arg, has, seedsOf } from "../bin/run.ts";
import { type Class, CLASS, DECISIONS, Observer, type ObserverOptions } from "../src/observer.ts";
import { loadRecorder, OBSERVER_KERNEL } from "../src/node.ts";

const build = fileURLToPath(new URL("../.machine/guest/build/", import.meta.url));
export const PROGRAMS: Record<string, string[]> = { etcd: ["/app/usr/bin/etcd"], redis: ["/app/usr/bin/redis-server", "/app/usr/bin/redis-check-rdb"], sqlite: ["/app/usr/bin/sqlite3"] };
export const MODES: Record<string, (what: string) => Omit<ObserverOptions, "recorder"> | null> = {
	off: () => null, again: () => null,
	idle: () => ({ programs: [] }),
	program: (w) => ({ programs: PROGRAMS[w] }),
	hookless: () => null, // on the machine's own kernel, which has no hook: only for the time
	calls: (w) => ({ programs: PROGRAMS[w], classes: [], calls: { onCall: () => {} } }),
	once: (w) => ({ programs: PROGRAMS[w], code: "all", limit: 1 }),
	// For cost.ts: the server and its libraries, limit 100.
	decisions: (w) => ({ programs: PROGRAMS[w], code: "all", limit: 100 }),
	withloads: (w) => ({ programs: PROGRAMS[w], code: "all", limit: 100, classes: [...DECISIONS, "load", "jump", "arith"] }),
	every: (w) => ({ programs: PROGRAMS[w], code: "all", limit: 100, classes: Object.keys(CLASS) as Class[] }),
	all: () => ({ code: "all", classes: Object.keys(CLASS) as Class[], limit: 1000 }),
};
export async function world(what: string, seed: string, observe: Omit<ObserverOptions, "recorder"> | null, n = arg("n", { etcd: "6", redis: "1000", sqlite: "20" }[what]!), wrap: (r: Observer) => any = (r) => r): Promise<{ w: World; recs: Observer[]; ms: number }> {
	const nodes = what === "etcd" ? 3 : 1, data = new Uint8Array(readFileSync(`${build}data.img`)), apps = new Uint8Array(readFileSync(`${build}apps.img`)), recs: Observer[] = [], recorder = loadRecorder();
	const w = await World.boot({
		seed, link: { latencyNs: 300_000, jitterNs: 300_000, lossPpm: 2_000, dupPpm: 1_000, delayPpm: 1_000, delayNs: 20_000_000 },
		nodes: Array.from({ length: nodes }, (_, i) => ({
			name: `m${i}`, jit: has("jit"), observer: observe ? () => { const r = new Observer({ recorder, size: { sites: 18 }, ...observe }); recs.push(r); return wrap(r); } : undefined,
			image: { ...loadImage({ kernel: arg("mode") === "hookless" ? undefined : OBSERVER_KERNEL, initrdExtra: [`${build}test.cpio`], memoryMiB: what === "etcd" ? 192 : 96, disks: [{ base: data, size: 256 << 20 }, { base: apps, readOnly: true }], cmdline: `console=hvc0 rdinit=/init run=${what} me=${i} nodes=${nodes} n=${n}` }), exact: true },
			faults: { preempt: { everyNs: 20_000_000, maxNs: 5_000_000 }, disk: { jitterNs: 200_000 } },
		})),
	});
	const t = performance.now();
	await w.run({ until: 120e9, stop: (x) => [...x.state.values()].every((m) => / \d*: done|\w+: done/.test(m.console)) });
	for (const r of recs) r.finish();
	return { w, recs, ms: performance.now() - t };
}
if (arg("one")) {
	const what = arg("one"), mode = arg("mode"), o = MODES[mode]!(what);
	let bytes = 0;
	const { w, recs, ms } = await world(what, arg("seed", "1"), o && { ...o, onRecords: (b) => void (bytes += b.length) });
	const ms2 = [...w.nodes.values()], sum: any = {};
	for (const r of recs) for (const [k, v] of Object.entries(r.stats())) sum[k] = (sum[k] ?? 0) + v;
	const cs = recs.map((r) => r.callStats()).filter((x) => x);
	console.log(JSON.stringify({ calls: cs.reduce((a, c) => a + c!.calls, 0), cut: cs.reduce((a, c) => a + c!.cut + c!.unknown, 0), noData: cs.reduce((a, c) => a + c!.noData, 0), digest: await w.digest(), console: ms2.map((m) => m.console), icount: ms2.reduce((a, m) => a + m.icount, 0), done: [...w.state.values()].every((m) => /: done/.test(m.console)), ms, bytes, sum }));
	process.exit(0);
}
if (import.meta.main) {
	const seeds = seedsOf("1-2"), modes = arg("modes", "off,again,idle,calls,once,program,all").split(","), whats = arg("what", "etcd,redis,sqlite").split(",");
	for (const x of whats) if (!(x in PROGRAMS)) { console.error(`NOT CHECKED: what=${x} isn't one of ${Object.keys(PROGRAMS)}`); process.exit(2); }
	const one = (what: string, seed: number, mode: string): Promise<any> => new Promise((ok) => {
		const c = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", import.meta.filename, `one=${what}`, `seed=${seed}`, `mode=${mode}`, ...process.argv.slice(2).filter((x) => x.startsWith("n=") || x === "jit")], { stdio: ["ignore", "pipe", "inherit"] });
		let s = ""; c.stdout.on("data", (x) => (s += x)); c.on("close", () => { try { ok(JSON.parse(s)); } catch { ok({ error: 1 }); } });
	});
	let fail = 0;
	for (const what of whats) {
		const rows = Object.fromEntries(modes.map((m) => [m, { same: 0, ms: 0, sum: {} as any, bytes: 0, calls: 0, cut: 0, noData: 0 }])); let insns = 0, of = 0;
		for (const s of seeds) {
			let base: any;
			for (const m of modes) {
				const r = await one(what, s, m), q = rows[m]!; base ??= r;
				if (m === modes[0]) { insns += r.icount; of++; }
				// With the JIT, a watched program is interpreted, so the emulator's own tables in memory differ, as they do between JIT and no JIT.
				const key = (x: any): string => JSON.stringify(has("jit") ? [Object.values(x.digest.nodes).map((d: any) => [d.trace, d.vtime, d.icount]), x.console] : [x.digest, x.console]);
				if (m === 'hookless') { q.same++; q.ms += r.ms; continue; }
				const clean = !r.sum?.wrongWay && !r.sum?.gaps && !r.sum?.lost && !r.sum?.missed;
				q.same += +(!r.error && r.done && clean && key(r) === key(base)); q.ms += r.ms; q.calls += r.calls ?? 0; q.cut += r.cut ?? 0; q.noData += r.noData ?? 0; q.bytes += r.bytes;
				for (const [k, v] of Object.entries(r.sum ?? {})) q.sum[k] = (q.sum[k] ?? 0) + (v as number);
			}
		}
		for (const m of modes) {
			const q = rows[m]!, x = q.sum; fail += +(q.same !== of);
			console.log(`${q.same === of ? "ok  " : "FAIL"} ${what} ${m.padEnd(8)} same ${q.same}/${of}  ${(insns / q.ms / 1000).toFixed(0)} M/s, ${(q.ms / rows[modes[0]!]!.ms).toFixed(2)}x` + (x.observed ? `  watched ${(x.observed / 1e6).toFixed(0)}M of ${(insns / 1e6).toFixed(0)}M, records ${x.records}, dropped ${x.dropped}, ${(q.bytes / 1e6).toFixed(1)} MB, unknown flags ${x.unknownFlags}, wrong way ${x.wrongWay}, gaps ${x.gaps}, lost ${x.lost}` : "") + (q.calls ? `, ${q.calls} calls, ${q.cut} cut or unknown, ${q.noData} whose data may be missing` : ""));
		}
	}
	console.log(fail ? "FAILED" : "OK"); process.exit(fail ? 1 : 0);
}

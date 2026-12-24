// SPDX-License-Identifier: MIT
// Does an unedited Linux, with Redis and SQLite on it, replay?   node replay.mjs KERNEL [SEEDS] [WORKERS] [PARTS]
// Every seed runs from power on in one go, and again in random pieces, in another process with another
// WebAssembly compiler. Then snapshots and forks, and planted differences that must be noticed.
import { spawn } from "node:child_process";
import { Machine, image, show } from "./host.mjs";
const J = [40_000n, 1_000_000n], ms = 1e6; const K = process.env.KERNEL ?? process.argv[2]; const R = process.env.ROOT ?? "race"; const img = image(K, R);
const boot = (seed) => { const m = Machine.boot(seed, img); m.x.interruptions(...J); return m; };
const guest = ["ram", "time", "instructions", "path", "console", "jumps", "disk"];
const same = (a, b, keys = guest) => keys.every((k) => a[k] === b[k]);
const said = (m) => m.console.split(/\r?\n/).filter((l) => /^(order|file|luck|│? ?rows|end)/.test(l));
const finish = (m) => { m.run(1e13); if (m.why !== "power off" || !m.console.includes("end 0")) throw new Error(`did not finish: ${m.why}`); return { ...m.state(), ram: m.ram(), said: said(m) }; };
const tasks = {
	whole: (seed) => finish(boot(seed)),
	pieces: (seed) => { const m = boot(seed); let t = 0; for (let k = seed; !m.run(t); k = (k * 48271) % 2147483647) { t = Number(m.x.vtime()) + 1 + (k % 90) * ms / (1 + (k % 7) * 40); m.console; } return finish(m); },
	fork: (seed) => {
		const m = boot(seed); if (!m.until("trial on")) throw new Error("no boot");
		m.run(Number(m.x.vtime()) + 5 * ms); const s = m.snapshot();
		const a = finish(Machine.restore(s)), b = finish(Machine.restore(s)), original = finish(m);
		const others = [1, 2].map((k) => { const f = Machine.restore(s); f.x.reseed(BigInt(k)); return finish(f); });
		return { size: s.length, copies: same(a, b) && a.memory === b.memory, original: same(a, original) && a.memory === original.memory, others: new Set([a, ...others].map((o) => o.path)).size, orders: new Set([a, ...others].map((o) => o.said.find((l) => l.startsWith("order")))).size };
	},
	// One bit of one of the random numbers, planted before power on.
	luck: (seed, ns) => { const base = finish(boot(seed)); return ns.map((n) => { const f = boot(seed); f.x.plant(0, BigInt(n)); const x = finish(f); return { n, reached: f.x.random_reads() >= n, noticed: guest.filter((g) => base[g] !== x[g]), program: base.said.join() !== x.said.join() }; }); },
	// Planted after a snapshot of the running server, so that each costs only the end of a run.
	plants: (seed, kind, ns) => {
		const m = boot(seed); m.until("trial on"); const s = m.snapshot(); const base = finish(m); const at = kind === 0 ? "random_reads" : "clock_reads";
		return ns.map((n) => { const f = Machine.restore(s); const k = Number(f.x[at]()) + n; f.x.plant(kind, BigInt(k)); const x = finish(f); return { n: k, reached: Number(f.x[at]()) >= k, noticed: guest.filter((g) => base[g] !== x[g]), program: base.said.join() !== x.said.join() }; });
	},
};
if (process.argv[2] === "worker") {
	process.on("message", ([id, name, ...a]) => { try { process.send([id, JSON.parse(show(tasks[name](...a)))]); } catch (e) { process.send([id, { error: String(e?.stack ?? e) }]); } });
} else {
	const N = Number(process.argv[3] ?? 8), W = Math.max(2, Number(process.argv[4] ?? 4)), parts = (process.argv[5] ?? "seeds,forks,plants").split(","), first = Number(process.env.FIRST ?? 1), t0 = performance.now();
	const flags = [["--no-liftoff"], ["--liftoff-only"], [], ["--no-enable-avx", "--stress-compaction"]];
	const jobs = [], add = (w, ...a) => new Promise((r) => jobs.push({ w, a, r })), wait = [];
	if (parts.includes("seeds")) for (let s = first; s < first + N; s++) wait.push(Promise.all([s, add(s % 2, "whole", s), add((s + 1) % 2 + 2, "pieces", s)]));
	const forks = parts.includes("forks") ? [1, 2, 3, 4].map((s) => add(s - 1, "fork", s)) : [];
	const plants = parts.includes("plants") ? [[2, [1, 200, 400, 600, 800, 1000, 1200, 1400, 1600, 1800], "one look at the clock 1 ns off"]].map(([k, ns, what], i) => add(3, "plants", 5, k, ns).then((r) => [what, r])) : [];
	if (parts.includes("plants")) plants.push(Promise.all([add(0, "luck", 5, [2, 8, 14, 20, 26]), add(2, "luck", 5, [5, 11, 17, 23, 29])]).then(([a, b]) => ["one bit of one random number, from power on", a.error ? a : b.error ? b : [...a, ...b]]));
	const kids = flags.slice(0, W).map((f) => spawn(process.execPath, [...f, new URL(import.meta.url).pathname, "worker"], { env: { ...process.env, KERNEL: K }, stdio: ["ignore", "inherit", "inherit", "ipc"] }));
	kids.forEach((kid, w) => { const mine = jobs.filter((j) => j.w % W === w); let i = 0; const next = () => { if (i === mine.length) return kid.disconnect(); kid.send([i, ...mine[i].a]); }; kid.on("message", ([id, r]) => { mine[id].r(r); i++; next(); }); next(); });
	const pairs = await Promise.all(wait);
	if (N && pairs.length) {
		const bad = pairs.filter(([, a, b]) => a.error || b.error || !same(a, b));
		if (bad.length || pairs.some(([, a, b]) => a.memory !== b.memory)) process.exitCode = 1;
		console.log(`${N - bad.length} of ${N} seeds end the same in one go and in random pieces, with another compiler, in another process`);
		for (const [s, a, b] of bad) console.log(`  DIFFERENT, seed ${s}`, show(a), show(b));
		console.log(`${pairs.filter(([, a, b]) => !a.error && a.memory === b.memory).length} of ${N} also in every byte of the module; ${new Set(pairs.map(([, a]) => a.ram)).size} different end states; ${new Set(pairs.map(([, a]) => a.said?.find((l) => l.startsWith("order")))).size} different orders in Redis`);
	}
	(await Promise.all(forks)).forEach((f, i) => { if (!f.copies || !f.original) process.exitCode = 1; console.log(`fork ${i + 1}: ${f.error ?? `two copies equal ${f.copies}, equal to the original that ran on ${f.original}, ${f.others} different paths and ${f.orders} orders from 3 seeds, ${(f.size / 1048576).toFixed(0)} MB`}`); });
	for (const [what, r] of await Promise.all(plants)) console.log(r.error ? `${what}: ${r.error}` : `planted ${what}: ${r.filter((x) => x.noticed.length).length} of ${r.length} noticed, ${r.filter((x) => x.program).length} of them in what the programs printed; missed: ${r.filter((x) => !x.noticed.length).map((x) => `number ${x.n}${x.reached ? "" : " (never read)"}`).join(", ") || "none"}`);
	console.log(`${((performance.now() - t0) / 1000).toFixed(0)} s, kernel ${K}`);
}

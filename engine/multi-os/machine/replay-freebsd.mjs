// SPDX-License-Identifier: MIT
// Do FreeBSD's own kernel and programs replay?   node replay-freebsd.mjs COMMAND [SEEDS]
// Each seed boots twice: in one go, and in random pieces with another compiler in another process.
// Then a snapshot after the boot: two copies, and other luck. Then planted differences.
import { spawn } from "node:child_process"; import { Machine, show } from "./host.mjs"; import { boot, said, type } from "./freebsd.mjs";
const J = [2_000_000n, 4_000_000n], guest = ["ram", "time", "instructions", "path", "console", "jumps", "disk"], same = (a, b) => guest.every((k) => a[k] === b[k]);
const C = process.argv[2], N = Number(process.argv[3] ?? 6);
const finish = (m) => { m.run(1e13); if (m.why !== "power off" || !/exit 0/.test(m.console)) throw new Error(`did not finish: ${m.why} ${said(m).slice(-300)}`); return { ...m.state(), ram: m.ram(), said: said(m) }; };
const start = (seed) => { const m = boot(seed, C); m.x.interruptions(...J); return m; };
const tasks = {
	whole: (seed) => finish(start(seed)),
	pieces: (seed) => { const m = start(seed); let t = 0; for (let k = seed; !m.run(t); k = (k * 48271) % 2147483647) { t = Number(m.x.vtime()) + 1 + (k % 9000) * 1000 / (1 + (k % 7) * 40); m.console; } return finish(m); },
	fork: (seed, others) => { const m = boot(seed, null); if (!m.until("READY")) throw new Error("no boot"); m.run(Number(m.x.vtime()) + 5e6); const s = m.snapshot(); const go = (m, k) => { if (k) m.x.reseed(BigInt(k)); m.x.interruptions(...J); type(m, C); return finish(m); };
		const a = go(Machine.restore(s)), b = go(Machine.restore(s)), o = go(m); const rest = others.map((k) => go(Machine.restore(s), k)); return { copies: same(a, b) && a.memory === b.memory, original: same(a, o) && a.memory === o.memory, paths: new Set([a, ...rest].map((x) => x.path)).size, of: rest.length + 1, said: new Set([a, ...rest].map((x) => x.said)).size, size: s.length }; },
	plant: (seed, kind, ns) => { const run = (n) => { const m = boot(seed, C); /* no jumps of the clock: one hides what happens during it */ if (n) m.x.plant(kind, BigInt(n)); const r = finish(m); counts = [m.x.random_reads(), m.x.disk_requests(), m.x.clock_reads()].map(Number); return r; }; let counts; const base = run(); /* at these shares of all that the run asks for */ return ns.map((f) => { const n = Math.ceil(f * counts[kind]) + kind % 2; const b = run(n); return { n, noticed: !same(base, b), program: base.said !== b.said }; }); },
};
if (process.argv[4] === "worker") process.on("message", ([id, name, ...a]) => { try { process.send([id, JSON.parse(show(tasks[name](...a)))]); } catch (e) { process.send([id, { error: String(e) }]); } });
else {
	const t0 = performance.now(), jobs = [], add = (...a) => new Promise((r) => jobs.push({ a, r }));
	const pairs = Array.from({ length: N }, (_, i) => Promise.all([add("whole", i + 1), add("pieces", i + 1)])); const FEW = process.env.FEW; const fork = FEW ? null : add("fork", 1, [2, 3]); const plants = (FEW ? [[0, [0.5]]] : [0, 1, 2].map((k) => [k, [0.01, 0.4, 0.8]])).map(([k, ns]) => add("plant", 1, k, ns));
	const kids = [["--no-liftoff"], ["--liftoff-only"], []].map((f) => spawn(process.execPath, [...f, new URL(import.meta.url).pathname, C, N, "worker"], { stdio: ["ignore", "inherit", "inherit", "ipc"] }));
	for (const kid of kids) { const next = () => { const k = jobs.findIndex((j) => !j.taken); if (k < 0) return kid.disconnect(); jobs[k].taken = true; kid.send([k, ...jobs[k].a]); }; kid.on("message", ([k, r]) => { jobs[k].r(r); next(); }); next(); }
	const p = await Promise.all(pairs); const good = p.filter(([a, b]) => !a.error && same(a, b)).length; for (const [a, b] of p) if (a.error || !same(a, b)) console.log("  DIFFERENT", show(a), show(b));
	console.log(`${C}\n${good} of ${N} seeds the same twice, ${p.filter(([a, b]) => a.memory && a.memory === b.memory).length} in every byte of the module; ${new Set(p.map(([a]) => a.ram)).size} different end states, ${new Set(p.map(([a]) => a.said)).size} different outputs`);
	const f = await fork; if (f) console.log(f.error ?? `snapshot after the boot, ${(f.size / 1048576).toFixed(0)} MB: two copies equal ${f.copies}, equal to the original that ran on ${f.original}; ${f.of} seeds from it take ${f.paths} paths with ${f.said} outputs`);
	for (const [k, r] of (await Promise.all(plants)).entries()) console.log(r.error ?? `planted ${["one random bit", "one disk answer 1 ns late", "one look at the clock 1 ns off"][k]}: ${r.filter((x) => x.noticed).length} of ${r.length} noticed, ${r.filter((x) => x.program).length} in the output; missed: ${r.filter((x) => !x.noticed).map((x) => x.n).join(", ") || "none"}`);
	console.log(`${((performance.now() - t0) / 1000).toFixed(0)} s`);
}

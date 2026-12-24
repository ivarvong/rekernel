// SPDX-License-Identifier: MIT
// Does illumos replay?   node replay.mjs plain|dtrace "command" [SEEDS]
// A seed decides when the clock jumps, as if the machine had been held up. Each seed boots twice: in one go, and in random
// pieces with another WebAssembly compiler in another process. Then a snapshot after the boot: two copies, and other seeds.
// Then planted differences: one look at the clock that is 1 ns off.
import { spawn } from "node:child_process"; import { Machine, said } from "./host.mjs";
const [, , kind, C, N = "6", role] = process.argv, J = [2_000_000n, 4_000_000n], guest = ["ram", "time", "instructions", "path", "console", "jumps"], same = (a, b) => guest.every((k) => a[k] === b[k]);
const finish = (m) => { m.run(1e13); if (m.why !== "power off" || !/exit 0/.test(m.console)) throw new Error(`did not finish: ${m.why} ${m.console.slice(-400)}`); return { ...m.state(), said: said(m) }; };
// The command goes in at a fixed virtual time after the prompt, not when the host happens to look.
const go = (m, pieces, seed) => { const ready = (t) => m.console.includes("READY"); let t = 0, k = seed;
	const upto = (end) => { while (pieces && Number(m.x.vtime()) < end) { k = (k * 48271) % 2147483647; if (m.run(Math.min(end, Number(m.x.vtime()) + 1 + (k % 9000) * 3000 / (1 + (k % 7) * 40)))) return; } m.run(end); };
	while (!ready()) { t += 5e6; upto(t); if (t > 1e11) throw new Error("no prompt " + m.console.slice(-300)); } upto(t + 5e6); return m; };
const type = (m) => { m.type(C); m.type("exit"); return m; };
const start = (seed) => { const m = Machine.boot(seed, kind); m.x.interruptions(...J); return m; };
const tasks = {
	whole: (seed) => finish(type(go(start(seed)))),
	pieces: (seed) => { const m = type(go(start(seed), true, seed)); for (let k = seed; !m.run(Number(m.x.vtime()) + 1 + (k % 9000) * 3000 / (1 + (k % 7) * 40)); k = (k * 48271) % 2147483647); return finish(m); },
	fork: (seed, others) => { const m = go(Machine.boot(seed, kind)), s = m.snapshot(); const on = (m, k) => { if (k) m.x.reseed(BigInt(k)); m.x.interruptions(...J); return finish(type(m)); };
		const a = on(Machine.restore(s)), b = on(Machine.restore(s)), o = on(m), rest = others.map((k) => on(Machine.restore(s), k));
		return { copies: same(a, b) && a.memory === b.memory, original: same(a, o) && a.memory === o.memory, paths: new Set([a, ...rest].map((x) => x.path)).size, of: rest.length + 1, size: s.length }; },
	// From a snapshot after the boot, without jumps: one hides what happens during it.
	plant: (seed, shares) => { const m = go(Machine.boot(seed, kind)), s = m.snapshot(), before = Number(m.x.clock_reads()); const base = finish(type(m)), all = Number(m.x.clock_reads()) - before;
		return shares.map((f) => { const p = Machine.restore(s), n = before + Math.ceil(f * all); p.x.plant(2, BigInt(n)); const r = finish(type(p)); return { n, noticed: !same(base, r) }; }); },
};
if (role === "worker") process.on("message", ([id, name, ...a]) => { try { process.send([id, tasks[name](...a)]); } catch (e) { process.send([id, { error: String(e) }]); } });
else {
	const t0 = performance.now(), jobs = [], add = (...a) => new Promise((r) => jobs.push({ a, r }));
	const pairs = Array.from({ length: +N }, (_, i) => Promise.all([add("whole", i + 1), add("pieces", i + 1)])), fork = add("fork", 1, [2, 3, 4]), plants = [[0.05, 0.3], [0.5, 0.7], [0.9, 0.99]].map((s) => add("plant", 1, s));
	const kids = [["--no-liftoff"], ["--liftoff-only"], []].map((f) => spawn(process.execPath, [...f, new URL(import.meta.url).pathname, kind, C, N, "worker"], { stdio: ["ignore", "inherit", "inherit", "ipc"] }));
	kids.forEach((kid, w) => { const next = () => { const k = jobs.findIndex((j) => !j.taken && !(j.a[0] === "whole" && w === 1) && !(j.a[0] === "pieces" && w === 0)); if (k < 0) return kid.disconnect(); jobs[k].taken = true; kid.send([k, ...jobs[k].a]); }; kid.on("message", ([k, r]) => { jobs[k].r(r); next(); }); next(); });
	const p = await Promise.all(pairs); const good = p.filter(([a, b]) => !a.error && same(a, b)); for (const [a, b] of p) if (a.error || b.error || !same(a, b)) console.log("  DIFFERENT", JSON.stringify(a), JSON.stringify(b));
	console.log(`${kind}: ${C}\n${good.length} of ${N} seeds the same twice, ${p.filter(([a, b]) => a.memory && a.memory === b.memory).length} in every byte of the module; ${new Set(p.map(([a]) => a.ram)).size} different end states, ${new Set(p.map(([a]) => a.said)).size} different outputs`);
	const f = await fork; console.log(f.error ?? `snapshot at the prompt, ${(f.size / 1048576).toFixed(0)} MB: two copies equal ${f.copies}, equal to the original that ran on ${f.original}; ${f.of} seeds from it take ${f.paths} paths`);
	const r = (await Promise.all(plants)).flatMap((x) => x.error ? [x] : x); console.log(r.find((x) => x.error)?.error ?? `planted, one look at the clock 1 ns off: ${r.filter((x) => x.noticed).length} of ${r.length} noticed`);
	console.log(`${((performance.now() - t0) / 1000).toFixed(0)} s`);
}

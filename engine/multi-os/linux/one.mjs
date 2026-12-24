// SPDX-License-Identifier: MIT
// One run, printed:  node one.mjs KERNEL ROOT [SEED [every max]]
import { Machine, image, show } from "./host.mjs";
const [kernel, root, seed = 1, every, max] = process.argv.slice(2);
const m = Machine.boot(seed, image(kernel, root)); if (every) m.x.interruptions(BigInt(every), BigInt(max));
let shown = 0; const t0 = performance.now(), marks = {};
for (let off = false; !off;) { off = m.run(Number(m.x.vtime()) + 2e6); const c = m.console, now = performance.now();
	for (const l of c.slice(shown).split("\n")) { const k = /mark (\S+) (start|end)/.exec(l); if (k) k[2] === "start" ? marks[k[1]] = [now, m.x.icount()] : console.log(`  ${k[1]}: ${((now - marks[k[1]][0]) / 1000).toFixed(2)} s, ${(Number(m.x.icount() - marks[k[1]][1]) / 1e6).toFixed(0)} M instructions`); }
	process.stdout.write(c.slice(shown)); shown = c.length; }
const s = (performance.now() - t0) / 1000;
console.log(show(m.state()), m.why, `${s.toFixed(1)} s, ${(Number(m.x.icount()) / 1e6 / s).toFixed(0)} M instructions/s`);

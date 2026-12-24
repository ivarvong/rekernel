// SPDX-License-Identifier: MIT
// Does watching change the guest?   node watched.mjs KERNEL ROOT SEED: runs unwatched and watched, compares the ends.
import { Machine, image, show, map } from "./host.mjs"; import { Names, Watcher } from "./trace.mjs";
const [kernel, root, seed = 1] = process.argv.slice(2), img = image(kernel, root), start = () => { const m = Machine.boot(seed, img); m.x.interruptions(40_000n, 1_000_000n); return m; };
const end = (m, t0) => { const s = m.state(); delete s.memory; return [show({ ...s, ram: m.ram() }), (performance.now() - t0) / 1000]; };
let t = performance.now(); const a = start(); a.run(1e13); const x = end(a, t);
t = performance.now(); const b = start(); let calls = 0, samples = 0; new Watcher(b, new Names(map(kernel), img.initrd), { call: () => calls++, sample: () => samples++, every: 100_003 }).run(10n ** 13n); const y = end(b, t), ran = calls > 0 && a.console.includes("end 0"), same = x[0] === y[0]; process.exitCode = ran && same ? 0 : 1;
console.log(!ran ? "THE GUEST DID NOT FINISH" : same ? "the same end" : "DIFFERENT", `with ${calls} calls and ${samples} stacks watched, seed ${seed}: ${x[0]}${same ? "" : ` ${y[0]}`}; ${x[1].toFixed(1)} s and ${y[1].toFixed(1)} s`);

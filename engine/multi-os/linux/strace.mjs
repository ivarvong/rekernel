// SPDX-License-Identifier: MIT
// node strace.mjs KERNEL ROOT SEED [EVERY]: prints every system call; with EVERY also counts stacks, sampled each EVERY instructions.
import { Machine, image, show, map } from "./host.mjs"; import { Names, Watcher, line } from "./trace.mjs"; import fs from "node:fs";
const [kernel, root, seed = 1, every = 0, out = "/dev/stdout"] = process.argv.slice(2); const img = image(kernel, root); const m = Machine.boot(seed, img); const f = fs.openSync(out, "w");
let n = 0, samples = 0; const stacks = new Map(); const t0 = performance.now();
const w = new Watcher(m, new Names(map(kernel), img.initrd), { call: (e) => { n++; fs.writeSync(f, line(e) + "\n"); }, sample: (s) => { samples++; const k = [s.who.comm, ...s.stack.reverse()].join(";"); stacks.set(k, (stacks.get(k) ?? 0) + 1); }, every: Number(every) });
w.run(10n ** 13n); if (+every) fs.writeFileSync(`${out}.stacks`, [...stacks].sort((a, b) => b[1] - a[1]).map(([k, c]) => `${k} ${c}`).join("\n") + "\n");
console.error(n, "calls,", samples, "samples,", stacks.size, "stacks;", show(m.state()), m.ram(), m.why, ((performance.now() - t0) / 1000).toFixed(1), "s");

// SPDX-License-Identifier: MIT
// What the hook costs when nobody watches: the machine's own kernel against the one with the hook, in turns, on the same Redis run.   off.ts [pairs=14] [cores=2,3]
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { arg } from "../bin/run.ts";
const cores = arg("cores", ""), pin = cores ? ["taskset", "-c", cores] : [];
const one = (m: string): number => JSON.parse(spawnSync(pin[0] ?? process.execPath, [...pin.slice(1), ...(pin.length ? [process.execPath, "--single-threaded-gc"] : []), "--disable-warning=ExperimentalWarning", fileURLToPath(new URL("apps.ts", import.meta.url)), "one=redis", "seed=1", `mode=${m}`], { maxBuffer: 1 << 28 }).stdout.toString()).ms;
const r: number[] = [], a: number[] = [], b: number[] = [];
for (let i = 0; i < +arg("pairs", "14"); i++) { const f = i & 1; let x = 0, y = 0; if (f) y = one("off"); x = one("hookless"); if (!f) y = one("off"); a.push(x); b.push(y); r.push(y / x); }
r.sort((x, y) => x - y); const q = (l: number[], p: number): number => l[Math.floor(p * (l.length - 1))]!;
console.log(`with the hook / without: median ${q(r, 0.5).toFixed(3)}, middle half ${q(r, 0.25).toFixed(3)} to ${q(r, 0.75).toFixed(3)}, best runs ${(Math.min(...b) / Math.min(...a)).toFixed(3)} (${Math.round(Math.min(...a))} and ${Math.round(Math.min(...b))} ms), ${r.length} pairs`);

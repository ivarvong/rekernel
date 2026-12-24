// SPDX-License-Identifier: MIT
// What watching costs, on Redis (one machine, one seed, the same run each time): medians of interleaved runs, each a process of its own.   cost.ts [times=5]
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { arg } from "../bin/run.ts";
const modes = ["hookless", "off", "idle", "calls", "once", "decisions", "withloads", "every"], ms: Record<string, number[]> = {}, last: Record<string, any> = {};
for (let i = 0; i < +arg("times", "5"); i++) for (const m of modes) {
	const r = JSON.parse(spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", fileURLToPath(new URL("apps.ts", import.meta.url)), "one=redis", "seed=1", `mode=${m}`], { maxBuffer: 1 << 28 }).stdout.toString());
	(ms[m] ??= []).push(r.ms); last[m] = r;
}
const med = (l: number[]): number => [...l].sort((a, b) => a - b)[l.length >> 1]!;
for (const m of modes) {
	const r = last[m], s = r.sum;
	console.log(`${m.padEnd(10)} ${Math.round(med(ms[m]!))} ms (${Math.round(Math.min(...ms[m]!))} to ${Math.round(Math.max(...ms[m]!))}), ${(med(ms[m]!) / med(ms.off!)).toFixed(2)}x, ${(r.icount / med(ms[m]!) / 1000).toFixed(0)} M/s${s.observed ? `; watched ${(s.observed / 1e6).toFixed(0)}M of ${(r.icount / 1e6).toFixed(0)}M instructions, ${s.records} records, ${(r.bytes / 1e6).toFixed(1)} MB` : ""}${r.calls ? `, ${r.calls} calls` : ""}`);
}

// SPDX-License-Identifier: MIT
// Faults under Redis on FreeBSD, from outside.   node faults-freebsd.mjs cut always|no [TRIES]     node faults-freebsd.mjs write [NTH]
import { boot, said, type } from "./freebsd.mjs"; import { Machine } from "./host.mjs"; import { watch, table, strace, events } from "./watch.mjs"; import fs from "node:fs";
const [what, a, b] = process.argv.slice(2), dir = process.env.TRIAL ?? "/tmp/w";
const start = (seed) => { const m = boot(seed); if (!m.until("READY")) throw new Error("no boot"); return m; };
const last = (m) => Number([...m.console.matchAll(/^ack (\d+)\r?$/gm)].at(-1)?.[1] ?? 0);
const diskOf = (m) => Buffer.from(new Uint8Array(m.x.memory.buffer, m.x.disk_ptr(), m.x.disk_len()));
if (what === "cut") { // the power goes at a moment that the seed picks; then a new machine starts on what the disk holds
	const base = start(1); const ready = base.snapshot(); let lost = 0; const N = Number(b ?? 6);
	for (let k = 1; k <= N; k++) {
		const m = Machine.restore(ready); m.x.reseed(BigInt(k)); type(m, `sh acks.sh ${a}`); m.until("ack 1\r"); m.run(Number(m.x.vtime()) + 1e6 + ((k * 7919) % 97) * 1e6);
		const n = last(m), disk = diskOf(m); const again = boot(k, `sh acks.sh ${a} look`, { disk }); again.run(1e12); const left = Number(again.console.match(/left (\d*)/)?.[1] || 0);
		if (left < n) lost++; console.log(`cut ${k} at ${(Number(m.x.vtime()) / 1e6).toFixed(3)} ms: Redis had confirmed ${n}, after the reboot it has ${left}${left < n ? "  LOST" : ""}`);
	}
	console.log(`appendfsync ${a}: confirmed writes lost in ${lost} of ${N} power cuts`);
} else { // the same run twice: once to see which disk write stands behind the NTH confirmed fsync, and once with that write failing
	const nth = Number(a ?? 30), t = table(), run = (sector) => { const m = start(1); watch(m, t); type(m, "sh acks.sh always"); m.until("ack 1\r"); if (sector) m.x.fail_writes(BigInt(sector), 1); m.run(3e9); return m; };
	const m = run(0); const calls = [...events(m, t)].filter((e) => e.call.name === "fsync"); const from = calls.filter((e) => !e.back)[nth].time, to = calls.filter((e) => e.back)[nth].time;
	const writes = Array.from({ length: m.x.log_len() }, (_, i) => [0, 1, 2, 3, 4].map((w) => m.x.log_at(i, w))).filter((w) => w[1] === 1n && w[0] > from && w[0] < to); console.log(`fsync number ${nth}: ${writes.map((w) => `sector ${w[2]} + ${w[3]}`).join(", ")}`);
	const f = run(writes[0][2]); console.log([...strace(f, t)].filter((l) => /fsync|ftruncate|EIO/.test(l)).filter((l, i, all) => /EIO/.test(l) || /EIO/.test(all[i - 1] ?? "") || /EIO/.test(all[i + 1] ?? "")).join("\n")); console.log(said(f).split("\n").filter((l) => !/^ack/.test(l)).join("\n")); console.log("last confirmed", last(f), "without the fault", last(m));
	const again = boot(1, "sh acks.sh always look", { disk: diskOf(f) }); again.run(1e12); console.log("after a reboot:", again.console.match(/left (\d*)/)?.[0]);
}

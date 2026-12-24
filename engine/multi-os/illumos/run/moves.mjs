// SPDX-License-Identifier: MIT
// DTrace runs inside the guest, so a run with probes is another run. How far does a script move the work of work.sh?   node moves.mjs
// From the work's first line on the console to its last, in steps of 20 us: the boot and the dtrace command itself are left out.
import { Machine } from "./host.mjs"; const W = "sh /scripts/work.sh", J = [2_000_000n, 4_000_000n];
const kinds = [["plain", "plain image", W], ["dtrace", "dtrace image, no DTrace", W], ["dtrace", "BEGIN only", `dtrace -qn BEGIN -c '${W}'`], ["dtrace", "latency.d", `dtrace -qs /scripts/latency.d -c '${W}'`], ["dtrace", "calls.d", `dtrace -qs /scripts/calls.d -c '${W}'`], ["dtrace", "every kernel function, counted", `dtrace -qn 'fbt:::entry { @ = count(); }' -c '${W}'`]];
for (const [kind, name, cmd] of kinds) {
	const row = [];
	for (const [seed, jumps] of [[1, false], [1, true], [2, true], [3, true]]) {
		const m = Machine.boot(seed, kind); if (jumps) m.x.interruptions(...J); let t = 0; while (!m.console.includes("READY")) m.run(t += 5e6); m.run(t + 5e6); const from = m.console.length; m.type(cmd);
		const till = (text) => { for (let seen = -1; ; m.run(Number(m.x.vtime()) + 2e4)) { const n = m.x.console_len(); if (n !== seen) { seen = n; if (m.console.slice(from).includes(text)) return [Number(m.x.icount()), Number(m.x.vtime())]; } if (m.x.vtime() > 60_000_000_000n) throw new Error(m.console.slice(from)); } };
		const a = till("bin"), b = till("(expect 42)"); row.push(`${((b[0] - a[0]) / 1e6).toFixed(2)} M, ${((b[1] - a[1]) / 1e6).toFixed(1)} ms`);
	}
	console.log(`${name.padEnd(31)} ${row.join(" | ")}`);
}

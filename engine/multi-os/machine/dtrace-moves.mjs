// SPDX-License-Identifier: MIT
// DTrace runs inside the guest, so a run with probes is another run. How far does a small script move it?   node dtrace-moves.mjs [SEEDS]
import { boot } from "./freebsd.mjs"; import { watch, table } from "./watch.mjs";
const kinds = { "nothing": "", "our watching, from outside": "", "DTrace loaded, no probe on": "kldload dtraceall;", "DTrace, calls of redis-server": "kldload dtraceall; dtrace -qn 'syscall:::entry /execname == \"redis-server\"/ { @[probefunc] = count(); }' >/dev/null 2>&1 & sleep 1;", "DTrace, fsync.d": "kldload dtraceall; dtrace -s fsync.d >/dev/null 2>&1 & sleep 1;" };
for (let seed = 1; seed <= Number(process.argv[2] ?? 2); seed++) for (const [name, before] of Object.entries(kinds)) {
	const m = boot(seed, `${before} sh redis-test.sh; pkill dtrace; true ${" ".repeat(100)}`); if (name.startsWith("our")) watch(m, table());
	m.until("PONG"); const from = [m.x.icount(), m.x.vtime()]; m.until("exit 0"); const order = m.console.match(/^a?[abcd]\d+ .*$/m)?.[0].trim().split(" ");
	console.log(`seed ${seed}, ${name}: ${((Number(m.x.icount() - from[0])) / 1e6).toFixed(1)} M instructions, ${(Number(m.x.vtime() - from[1]) / 1e6).toFixed(1)} ms, clients' order ${order.slice(0, 8).join(" ")}`);
}

// SPDX-License-Identifier: MIT
// node cost.mjs [RUNS]: seconds of the host's clock for the same work, without the patch, with the filter off, on for a call that nobody makes, and on for all calls.
import { Filter } from "./filter.mjs"; import { Machine } from "./kit.mjs"; const runs = Number(process.argv[2] ?? 3);
const work = { linux: { "200,000 calls and nothing else": "probe loop 200000", "a shell that starts 100 programs, SQLite": "for i in $(seq 100); do /bin/busybox true; done; sqlite3 /data/a.db 'create table t(a); with recursive c(i) as (select 1 union all select i+1 from c where i<20000) insert into t select i from c; select sum(a) from t'" },
	freebsd: { "200,000 calls and nothing else": "probe loop 200000", "a shell that starts 100 programs, sort": "for i in $(jot 100); do /usr/bin/true; done; jot -r 20000 | sort | md5" } };
for (const [os, all] of Object.entries(work)) for (const [name, command] of Object.entries(all)) {
	const ready = { released: Machine.boot(os, 1, "released").ready().snapshot(), filter: Machine.boot(os, 1).ready().snapshot() };
	const kinds = { "without the patch": ["released"], "filter off": ["filter"], "on for one call that nobody makes": ["filter", { [os === "linux" ? "sethostname" : "settimeofday"]: (c) => c.go() }], "on for all, let go": ["filter", { "*": (c) => c.go() }], ...(name.startsWith("200") ? { "on for all, answered": ["filter", { "*": (c) => c.name === "getppid" ? c.fail(5) : c.go() }] } : {}) };
	const t = {}; let info = {};
	for (let i = 0; i < runs; i++) for (const [k, [wasm, rules]] of Object.entries(kinds)) { const m = Machine.restore(ready[wasm]); m.os = os; const f = rules && new Filter(m, os, rules); m.type(command); const a = performance.now(); m.run(1e12); (t[k] ??= []).push((performance.now() - a) / 1000); info[k] = `${(Number(m.x.icount()) / 1e6).toFixed(0)} M instructions, ${f?.stops ?? 0} stops`; }
	console.log(`${os}: ${name}`); for (const [k, v] of Object.entries(t)) console.log(`  ${k}: ${v.map((s) => s.toFixed(2)).join(" ")} s; ${info[k]}`);
}

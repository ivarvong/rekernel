// SPDX-License-Identifier: MIT
// Trace one static arm64 program:  trace.ts prog=FILE [args="1 200"] [classes=branch,select,...] [code=program|all] [limit=N] [every] [seed=1] [pipe] [raw|sites|stats]
//   raw: one line per record, as test/oracle.py prints them. sites: one line per decision. every: repeats too. pipe: its output goes to a pipe.
import { type Class, explain, type Rec } from "../src/observer.ts";
import { arg, has, run } from "./run.ts";

const x = (v: bigint | number): string => v.toString(16);
export const raw = (r: Rec): string => `${x(r.offset)} ${r.kind} ${r.use || "-"} ${r.use ? +r.taken : 0} ${r.kind === "load" ? 0 : r.bits} ${x(r.a)} ${x(r.kind === "jump" ? r.b & 0xffffffffffffn : r.b)} ${x(r.compared?.offset ?? r.c)} ${x(r.d)}`;
if (import.meta.main) {
	const { m, rec, ms } = await run({
		files: { "/bin/prog": arg("prog") }, cmd: `/bin/prog ${arg("args")}${has("pipe") ? " | cat" : ""}`, seed: arg("seed", "1"), machine: { jit: has("jit") },
		observe: { programs: ["/bin/prog"], code: arg("code", "program") as "all", classes: arg("classes") ? (arg("classes").split(",") as Class[]) : undefined, limit: +arg("limit", "0"), distinct: !has("every") },
	});
	const line = (s: string): void => void process.stdout.write(`${s}\n`);
	if (has("raw")) for (const r of rec!.records()) line(raw(r));
	else if (has("sites")) for (const s of rec!.sites()) line(`${s.file}+0x${x(s.offset)} ${s.use || s.kind} ${s.cond} seen ${s.seen} taken ${s.taken} kept ${s.kept} dropped ${s.dropped} nearest ${s.near.held?.distance ?? "-"}/${s.near.not?.distance ?? "-"}`);
	else if (!has("stats")) for (const r of rec!.records()) line(explain(r));
	process.stderr.write(`${m.console.replace(/\r/g, "").replace(/^.*Run \/init as init process\n/s, "").trim()}\n${JSON.stringify(rec!.stats())}\n${m.icount} user instructions in ${Math.round(ms)} ms, digest ${m.digest().mem} trace ${m.trace.h.hex()}${m.exit ? ` exit ${JSON.stringify(m.exit)}` : ""}\n`);
	process.exit(0);
}

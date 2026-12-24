// SPDX-License-Identifier: MIT
// Is all of a call's data in the trace, or does the call say that some isn't? Two witnesses that know nothing of the table in src/calls.ts:
//   the program's memory. It is copied before each system call and compared after it. A byte that the kernel changed must be in `got`,
//   or the call has `noData` or `cut`. Done for calls during which no other thread with the same memory ran;
//   the program guest/kinds.c, which makes one of each call with a structure and prints what went in and what came out.
//     written.ts [what=kinds,calls,faults,etcd,redis,sqlite] [each=N]    each: at most so many calls of a kind for the last three (default 10)
//     written.ts plants         takes one rule out of the table at a time, for each rule that kinds.c needs: the two together must notice each
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { type Call, Observer, type ObserverHost } from "../src/observer.ts";
import { seen, SPEC } from "../src/calls.ts";
import { arg, has, run } from "../bin/run.ts";
import { PROGRAMS, world } from "./apps.ts";

const here = fileURLToPath(new URL("..", import.meta.url)), PAGE = 4096, hex = (b: Uint8Array): string => Buffer.from(b).toString("hex");
let fail = 0, now = ""; const kinds = new Set<string>(), tally = { calls: 0, bytes: 0, marked: 0, shared: 0, fresh: 0 }, bad = new Map<string, string>();
/** Calls that change what is mapped, and so what is there. */
const MAPS = new Set([214, 215, 216, 221, 222, 226, 233, 281]);
interface Before { pc: number; sp: number; root: number; pages: Map<number, { h: number; b: Uint8Array }>; others: boolean; nr: number }

/** Around an observer: its hooks run as they are, and between them this looks at memory. */
function look(rec: Observer, each: number, emitted: () => Call | undefined): any {
	return { attach: async (h: ObserverHost) => {
		const i: any = await rec.attach(h), dv = new DataView(h.memory.buffer), u8 = new Uint8Array(h.memory.buffer), { kw_obs_task: task, kw_obs_enter: enter, kw_obs_leave: leave } = i;
		let mapped: Call | undefined, tid = 0, tgid = 0, x = 0, cpu = 0; const open = new Map<number, Before>(), rseq = new Map<number, number>(), shared = new Map<number, [number, number][]>(), count = new Map<string, number>();
		const num = (a: number): number => Number(dv.getBigUint64(a, true)), reg = (r: number): number => num(x + 8 * r), wants = (): boolean => rec.watches(tgid);
		/** Every page that is there: Sv48, as the emulator's own walk. */
		const pages = (f: (va: number, h: number) => void): void => {
			const base = num(cpu), walk = (table: number, level: number, va: number): void => {
				for (let k = 0; k < 512; k++) {
					const e = dv.getBigUint64(base + table + 8 * k, true); if (!(e & 1n)) continue;
					const to = Number((e >> 10n) & 0xfffffffffffn) * PAGE, v = va + k * 2 ** (12 + 9 * level);
					if (e & 14n) { if (!level) f(v, base + to); } else walk(to, level - 1, v);
				}
			};
			walk(num(cpu + 8), 3, 0);
		};
		i.kw_obs_task = (a: number, b: number, c: number) => { tid = a; tgid = b; task(a, b, c); };
		i.kw_obs_leave = (n: bigint, ev: number) => {
			leave(n, ev);
			if (ev !== 1 || !x || !wants()) return;
			const nr = reg(8) | 0, k = `${tgid} ${nr} ${[25, 29, 167].includes(nr) ? reg(nr === 167 ? 0 : 1) : ""}`, c = (count.get(k) ?? 0) + 1; count.set(k, c);
			if (nr === 293) rseq.set(tid, reg(0));
			open.delete(tid);
			if (c > each || MAPS.has(nr)) return;
			const m: Before["pages"] = new Map(); pages((va, p) => void m.set(va, { h: p, b: u8.slice(p, p + PAGE) }));
			open.set(tid, { pc: reg(32), sp: reg(31), root: num(cpu + 8), pages: m, others: false, nr });
		};
		i.kw_obs_enter = (a: bigint, b: bigint, n: bigint) => {
			x = Number(a); cpu = Number(b); const root = num(cpu + 8);
			for (const [t, o] of open) if (t !== tid && o.root === root) o.others = true;
			const o = open.get(tid), ranges: [number, number][] = []; seen.got = (va, k) => void ranges.push([va, va + k]);
			const r = enter(a, b, n); seen.got = undefined;
			const e = emitted(); if (e?.nr === 222 && e !== mapped && e.tgid === tgid && (Number(e.args[3]) & 3) === 1 && e.ret! > 0n) { mapped = e; shared.set(tgid, [...(shared.get(tgid) ?? []), [Number(e.ret), Number(e.ret) + Number(e.args[1])]]); }
			if (!o || o.root !== root) { open.delete(tid); return r; }
			if (reg(32) !== o.pc || reg(31) !== o.sp) { if (reg(32) !== o.pc - 4) open.delete(tid); return r; } // a handler's frame, or the call again
			open.delete(tid); const c = emitted(); if (!c || c.tid !== tid || c.nr !== o.nr) return r;
			if (o.others) { tally.shared++; return r; }
			tally.calls++; kinds.add(c.name);
			let lost = 0, first = ""; const q = rseq.get(tid);
			pages((va, p) => {
				if (shared.get(tgid)?.some(([f, t]) => va >= f && va < t)) return; // another process can write there at any time
				const was = o.pages.get(va); if (!was) { tally.fresh++; return; }
				for (let k = 0; k < PAGE; k += 8) { // most words are as they were
					if (dv.getBigUint64(p + k, true) === new DataView(was.b.buffer).getBigUint64(k, true)) continue;
					for (let j = k; j < k + 8; j++) if (u8[p + j] !== was.b[j]) {
						const at = va + j; if (q !== undefined && at >= q && at < q + 64) continue;
						tally.bytes++; if (!ranges.some(([f, t]) => at >= f && at < t)) { lost++; first ||= `0x${at.toString(16)}`; }
					}
				}
			});
			if (lost && (c.noData || c.cut)) tally.marked++;
			else if (lost) { fail++; const k = `${now}: ${c.name}(${c.args.map((v) => v.toString(16)).join(", ")}) = ${c.ret}`; if (!bad.has(c.name)) bad.set(c.name, `${k}: ${lost} bytes changed that aren't in the trace, the first at ${first}`); }
			return r;
		};
		return i;
	} };
}
async function guest(prog: string, args: string): Promise<{ calls: Call[]; said: string[] }> {
	let last: Call | undefined; const all: Call[] = []; now = `${prog} ${args}`;
	const o = { programs: ["/bin/prog"], classes: [], calls: { onCall: (c: Call) => { last = c; all.push(c); } } };
	const { m } = await run({ files: { "/bin/prog": `${here}guest/build/${prog}` }, cmd: `/bin/prog ${args}`, observe: o as any, wrap: (rec) => look(rec, Infinity, () => last) });
	if (!/init: done 0/.test(m.console)) { fail++; console.log(`FAIL ${now}: ${m.console.slice(-300)}`); }
	return { calls: all, said: m.console.replace(/\r/g, "").split("\n") };
}
const what = arg("what", "kinds,calls,faults,etcd,redis,sqlite").split(","), row = (ok: boolean, s: string): void => { if (!ok) fail++; console.log(`${ok ? "ok  " : "FAIL"} ${s}`); };
async function kindsOf(): Promise<{ calls: Call[]; said: string[]; lines: RegExpExecArray[]; miss: string[] }> {
	const { calls, said } = await guest("kinds", ""), lines = said.map((l) => /^(in|got) (\w+) ([0-9a-f]+)$/.exec(l)).filter((x) => x) as RegExpExecArray[];
	return { calls, said, lines, miss: lines.filter(([, way, name, h]) => !calls.some((c) => c.name === name && c[way === "in" ? "given" : "got"].some((g) => hex(g) === h))).map(([, way, name, h]) => `${way} ${name} ${h!.slice(0, 64)}`) };
}
if (has("plants")) {
	const base = await kindsOf(); if (base.miss.length || fail) { console.log("FAIL the table as it is doesn't pass, so nothing below would mean anything"); process.exit(1); }
	const names = new Set(base.lines.map((l) => l[2])), missed: string[] = []; let n = 0; const part = arg("part");
	if (!part) { // four at a time
		const said = await Promise.all([0, 1, 2, 3].map((k) => new Promise<string>((ok) => { let t = ""; const c = spawn(process.execPath, [...process.execArgv, import.meta.filename, "plants", `part=${k}`], { stdio: ["ignore", "pipe", "inherit"] }); c.stdout.on("data", (d) => (t += d)); c.on("close", () => ok(t)); })));
		const r = said.map((t) => JSON.parse(t || '{"n":0,"missed":["a part that failed"]}')), all = r.flatMap((x) => x.missed); n = r.reduce((a, x) => a + x.n, 0);
		console.log(`${n - all.length} of ${n} rules: noticed when it isn't there${all.length ? `. Not noticed: ${all.join(", ")}` : ""}`); process.exit(n > 60 && !all.length ? 0 : 1);
	}
	let turn = 0;
	for (const s of SPEC.values()) if (names.has(s.name)) for (const op of [...s.ops]) {
		if ("pPx".includes(op.k)) continue; // paths are in Call.paths
		if (turn++ % 4 !== +part) continue;
		const all = s.ops; s.ops = all.filter((o) => o !== op); fail = 0; bad.clear(); n++;
		const r = await kindsOf(); if (!r.miss.length && !fail) missed.push(`${s.name} ${op.k}${op.n < 0 ? "" : op.n}`); s.ops = all;
	}
	console.log(JSON.stringify({ n, missed })); process.exit(0);
}
for (const w of what) {
	if (w === "kinds") {
		const { calls, said, lines, miss } = await kindsOf();
		row(!miss.length && lines.length > 80, `${lines.length - miss.length} of ${lines.length} structures that a program passed or got are in the trace, in ${new Set(lines.map((l) => l[2])).size} calls${miss.map((x) => `\n       not there: ${x}`).join("")}`);
		const t = calls.find((c) => c.name === "recvfrom")!, tcp = said.find((l) => l.startsWith("tcp "));
		row(tcp === "tcp 8 KKKKKKKK" && !t.got[0]!.length && t.noData, `bytes that TCP threw away aren't said to have been received: ${tcp}, ${t.got.map(hex)}, ${t.noData}`);
		const f = calls.find((c) => c.name === "getsockname")!; row(f.cut > 0 && f.got[0]!.length === 16, `an address whose length wasn't in memory yet: there, and marked: cut ${f.cut}, ${f.got.map((g) => g.length)} bytes`);
	} else if (w === "calls") { await guest("calls", ""); await guest("calls-glibc", ""); }
	else if (w === "faults") for (const k of ["got", "long", "fork 10", "leader"]) await guest("faults", k);
	else if (w in PROGRAMS) {
		now = w; let last: Call | undefined;
		await world(w, "1", { programs: PROGRAMS[w], classes: [], calls: { onCall: (c) => void (last = c) } }, undefined, (rec) => look(rec, +arg("each", "10"), () => last));
	} else { console.error(`NOT CHECKED: what=${w}`); process.exit(2); }
}
for (const x of bad.values()) console.log(`FAIL ${x}`);
row(tally.calls > 50 && tally.bytes > 100, `memory before and after ${tally.calls} calls of ${kinds.size} kinds: ${tally.bytes} bytes changed, ${fail ? "not all" : "all"} in the trace or marked (${tally.marked} calls). Not looked at: ${tally.shared} calls during which another thread ran, ${tally.fresh} pages that came during a call, shared mappings of files (README)`);
console.log(fail ? "FAILED" : "OK"); process.exit(fail ? 1 : 0);

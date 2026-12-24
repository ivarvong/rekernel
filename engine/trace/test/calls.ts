// SPDX-License-Identifier: MIT
// Is every call there, and is what it says true? Three witnesses:
//   the program (guest/calls.c), which prints each time, random byte and file it saw;
//   the files, rebuilt from the recorded writes alone and compared with what the guest read back;
//   the kernel's telemetry, which lists every call's number, result, first and third argument on its own.
// And the run must be the same without any of it.    calls.ts [seeds=1-4] [plants] [verbose]
import { fileURLToPath } from "node:url";
import { type Call, Observer } from "../src/observer.ts";
import { has, run, seedsOf } from "../bin/run.ts";

const here = fileURLToPath(new URL("..", import.meta.url)), hex = (b: Uint8Array): string => Buffer.from(b).toString("hex");
const fnv = (b: Uint8Array): string => { let h = 2166136261; for (const x of b) h = Math.imul(h ^ x, 16777619) >>> 0; return h.toString(16).padStart(8, "0"); };
const ts = (b: Uint8Array, unit = 1n): bigint => { const d = new DataView(b.buffer, b.byteOffset); return d.getBigInt64(0, true) * 1000000000n + d.getBigInt64(8, true) * unit; };

/** The files as the recorded calls leave them. */
export function replay(calls: Call[]): Map<string, Uint8Array> {
	type F = { b: Uint8Array };
	const names = new Map<string, F>(), fds = new Map<string, { f: F; pos: number; append: boolean }>();
	const put = (f: F, at: number, d: Uint8Array): void => { if (at + d.length > f.b.length) { const n = new Uint8Array(at + d.length); n.set(f.b); f.b = n; } f.b.set(d, at); };
	const key = (c: Call, fd: bigint | number): string => `${c.tgid}:${fd}`;
	for (const c of [...calls].sort((x, y) => x.end - y.end)) {
		const r = Number(c.ret ?? 0n), a = c.args.map(Number);
		if (c.name === "clone" && r > 0) { for (const [k, v] of [...fds]) if (k.startsWith(`${c.tgid}:`) && !fds.has(`${r}:${k.split(":")[1]}`)) fds.set(`${r}:${k.split(":")[1]}`, v); continue; }
		if (c.ret === undefined || r < 0) continue;
		const o = fds.get(key(c, a[0] ?? 0)), n = c.files[0];
		switch (c.name) {
			case "openat": { let f = names.get(n!); if (!f) { f = { b: new Uint8Array(0) }; if (a[2]! & 0o100) names.set(n!, f); } if (a[2]! & 0o1000) f.b = new Uint8Array(0); fds.set(key(c, r), { f, pos: 0, append: !!(a[2]! & 0o2000) }); break; }
			case "close": fds.delete(key(c, a[0]!)); break;
			case "dup": case "dup3": case "fcntl": if (o && (c.name !== "fcntl" || a[1] === 0 || a[1] === 1030)) fds.set(key(c, r), o); break;
			case "lseek": if (o) o.pos = r; break;
			case "read": if (o) o.pos += r; break;
			case "write": case "writev": if (o) { let at = o.append ? o.f.b.length : o.pos; for (const g of c.given) { put(o.f, at, g); at += g.length; } o.pos = at; } break;
			case "pwrite64": case "pwritev": if (o) { let at = a[3]!; for (const g of c.given) if (g.length) { put(o.f, at, g); at += g.length; } } break;
			case "ftruncate": if (o) { const b = new Uint8Array(a[1]!); b.set(o.f.b.subarray(0, a[1])); o.f.b = b; } break;
			case "renameat": case "renameat2": { const f = names.get(n!); if (f) { names.delete(n!); names.set(c.files[1]!, f); } break; }
			case "unlinkat": names.delete(n!); break;
		}
	}
	return new Map([...names].map(([k, v]) => [k, v.b]));
}
/** kwtel's own list of calls. */
function kernelCalls(b: Uint8Array): Map<number, string[]> {
	const dv = new DataView(b.buffer, b.byteOffset, b.length), out = new Map<number, string[]>();
	for (let p = 0; p + 16 <= b.length;) {
		const type = dv.getUint16(p, true), len = dv.getUint16(p + 2, true);
		if (!len) throw new Error("a pad to the ring's end: not expected in drained records");
		if (type === 5) { const tid = dv.getUint32(p + 4, true); out.set(tid, [...(out.get(tid) ?? []), `${dv.getUint32(p + 16, true)} ${dv.getBigInt64(p + 24, true)} ${dv.getBigUint64(p + 40, true)}`]); }
		p += len;
	}
	return out;
}

const seeds = has("plants") ? [] : seedsOf("1-4");
let fail = 0; const count: Record<string, [number, number]> = {};
const check = (name: string, ok: boolean, why = ""): boolean => { const c = (count[name] ??= [0, 0]); c[1]++; if (ok) c[0]++; else { fail++; if (c[1] - c[0] < 3) console.log(`  ${name}: ${why.slice(0, 600)}`); } return ok; };
function judge(calls: Call[], con: string, tel: Uint8Array, rec: Observer, prog: string): void {
	const mine = calls.filter((c) => rec.history.some((h) => h.tgid === c.tgid && h.path === prog)), said = con.replace(/\r/g, "").split("\n"), get = (k: string): string[] => said.filter((l) => l.startsWith(`${k} `)).map((l) => l.slice(k.length + 1));
	const start = mine.find((c) => c.name === "start" && c.paths[0] === prog)!, main = mine.filter((c) => c.tgid === start.tgid && c.at >= start.at);
	const times = main.filter((c) => (c.name === "clock_gettime" || c.name === "gettimeofday") && c.ret === 0n).map((c) => String(c.name[0] === "c" ? ts(c.got[0]!) : ts(c.got[0]!, 1000n)));
	// The handler's clock reads aren't printed. Everything printed must be there, in order.
	let i = 0; for (const t of get("clock")) { while (i < times.length && times[i] !== t && `${times[i]!.slice(0, -3)}000` !== t) i++; // gettimeofday() is clock_gettime() cut to microseconds in both libcs
		 check("clock reads", i++ < times.length, `${t} not among ${times}`); }
	check("the counter register", get("counter").every((v) => main.some((c) => c.name === "counter" && String(c.ret) === v)), "missing");
	for (const r of get("random")) check("random bytes", main.some((c) => (c.name === "getrandom" || (c.name === "read" && c.files[0] === "/dev/urandom")) && hex(c.got[0]!) === r), r);
	check("random bytes at the start", main[0]!.name === "start" && main[0]!.got[0]?.length === 16 && main[0]!.paths.length > 0, main[0]!.name);
	const files = replay(mine);
	for (const l of get("file")) { const [p, n, h] = l.split(" "), b = files.get(`/run/d/${p}`); check("files rebuilt from the writes", !!b && Math.min(b.length, 300000) === +n! && fnv(b.subarray(0, 300000)) === h, // the program reads that much
			 `${l} but rebuilt ${b?.length} ${b && fnv(b)}; have ${[...files.keys()]}`); }
	check("no file that isn't there", !files.has("/run/d/gone") && !files.has("/run/d/a"), [...files.keys()].join());
	check("syncs, with names", main.filter((c) => /sync/.test(c.name)).map((c) => `${c.name} ${c.files[0]}`).join() === "fdatasync /run/d/a,fsync /run/d/a,fsync /run/d/a", main.filter((c) => /sync/.test(c.name)).map((c) => `${c.name} ${c.files[0]}`).join());
	check("names of short calls", main.some((c) => c.name.startsWith("faccessat") && c.files[0] === "/run/d/nothing/here") && main.some((c) => c.name === "mkdirat" && c.paths[0] === "sub" && c.files[0] === "/run/d/sub"), "missing");
	check("an interrupted read", main.some((c) => c.name === "read" && c.restarted === 1 && c.ret === 4n && Buffer.from(c.got[0]!).toString() === "late") && main.some((c) => c.name === "read" && c.ret === -4n), JSON.stringify(main.filter((c) => c.name === "read").map((c) => [Number(c.ret), c.restarted])));
	check("nothing cut", rec.callStats()!.cut === 0 && rec.callStats()!.unknown === 0, JSON.stringify(rec.callStats()));
	// Of all processes, thread by thread, in the order they ended.
	const k = kernelCalls(tel); let n = 0;
	// Where a signal comes in, the kernel's list has the call's first end with an internal code, and the program sees "interrupted" or, after a restart, the real end.
	const norm = (nr: number | string, ret: bigint, a0: bigint): string => `${nr} ${ret === -4n || (ret <= -512n && ret >= -516n) ? "interrupted" : ret} ${a0}`, byTid = new Map<number, string[]>();
	for (const c of [...calls].sort((x, y) => x.at - y.at)) if (c.nr >= 0 && c.ret !== undefined) {
		const l = byTid.get(c.tid) ?? []; byTid.set(c.tid, l); const a0 = BigInt.asUintN(64, c.args[0]!);
		l.push(norm(c.nr, c.ret, a0)); for (let i = 0; i < c.restarted; i++) l.push(`${c.nr} interrupted ${a0}`);
	}
	for (const [tid, list] of k) {
		const theirs = list.map((x) => x.split(" ")).filter(([nr, ret]) => nr !== "139" && !(/^(221|281)$/.test(nr!) && ret === "0")).map(([nr, ret, a0]) => norm(nr!, BigInt(ret!), BigInt(a0!))), ours = byTid.get(tid) ?? [];
		n += theirs.length;
		const plain = (l: string[]): string => l.filter((x) => !x.includes("interrupted")).length === l.length ? l.join("\n") : [...l].sort().join("\n"); // in order, but for a thread with an interruption
		check("the kernel's own list, by thread", plain(theirs) === plain(ours), `thread ${tid}: ${theirs.length} and ${ours.length}, first difference ${theirs.findIndex((x, i) => x !== ours[i])}: ${theirs.find((x, i) => x !== ours[i])} | ${ours.find((x, i) => x !== theirs[i])}`);
	}
	total += n;
}
let total = 0, lines = 0;
const once = async (seed: number, prog: string, observe: any): Promise<{ key: string; calls: Call[]; con: string; tel: Uint8Array; rec?: Observer; ms: number }> => {
	const tel: Uint8Array[] = [];
	const { m, rec, ms } = await run({ files: { "/bin/calls": `${here}guest/build/${prog}` }, cmd: "/bin/calls main | cat; ls -l /run/d | md5sum; cat /run/d/log.1 | wc", seed, observe, machine: { telemetry: { onRecords: (b: Uint8Array) => void tel.push(b.slice()) } } });
	tel.push(m.pendingRecords());
	if (m.stats.telDropped) throw new Error("kwtel dropped records");
	const r = { key: JSON.stringify([m.digest(), m.console]), calls: rec?.calls() ?? [], con: m.console, tel: Buffer.concat(tel), rec, ms };
	m.dispose(); return r;
};
for (const seed of seeds) for (const prog of ["calls", "calls-glibc"]) {
	const off = await once(seed, prog, false), on = await once(seed, prog, { classes: [], calls: true }), both = await once(seed, prog, { classes: undefined, code: "all", calls: true });
	if (has("verbose")) for (const c of on.calls) console.log(c.at, c.tid, c.name, c.args.slice(0, 4).map((x) => x.toString(16)).join(" "), "=", c.ret, c.files.join(" "), c.given.map((b) => b.length).join(), c.got.map((b) => b.length).join(), c.cut || "", c.restarted || "");
	check("the run is the same with calls recorded", on.key === off.key, `${on.key.slice(0, 200)} | ${off.key.slice(0, 200)}`);
	check("and with calls and decisions", both.key === off.key, "differs");
	const flat = (c: Call[]): string => c.map((x) => [x.name, x.at, x.end, x.tid, x.ret, x.args.join(), x.files.join(), x.given.map(hex).join(), x.got.map(hex).join()].join(" ")).join("\n");
	check("the same calls either way", flat(on.calls) === flat(both.calls), "differs");
	lines += on.calls.length;
	judge(on.calls, on.con, on.tel, on.rec!, "/bin/calls");
}
// Faults in the list, one at a time. The checks above must notice each.
if (has("plants")) {
	const real = await once(1, "calls", { classes: [], calls: true }), before = fail, log = console.log;
	const plants: [string, (c: Call[]) => void][] = [
		["a write left out", (c) => { c.splice(c.findIndex((x) => x.name === "write" && x.files[0] === "/run/d/sub/log"), 1); }],
		["one byte of a write", (c) => { const x = c.find((y) => y.name === "write" && y.given[0]!.length > 200000)!; x.given[0]![100001]! ^= 1; }],
		["a write at the wrong place", (c) => { c.find((x) => x.name === "pwritev")!.args[3]! += 1n; }],
		["two writes in the wrong order", (c) => { const w = c.filter((x) => x.name === "write" && x.files[0] === "/run/d/sub/log"), a = w[3]!, b = w[4]!; [a.given, b.given] = [b.given, a.given]; }],
		["a clock read 1 us late", (c) => { const x = c.find((y) => y.name === "clock_gettime" && y.tgid === c.find((z) => z.name === "start" && z.paths[0] === "/bin/calls")!.tgid)!, d = new DataView(x.got[0]!.buffer); d.setBigInt64(8, d.getBigInt64(8, true) + 1000n, true); }],
		["one random bit", (c) => { c.filter((x) => x.name === "getrandom").at(-1)!.got[0]![3]! ^= 4; }],
		["a sync left out", (c) => { c.splice(c.findIndex((x) => x.name === "fdatasync"), 1); }],
		["a rename with the wrong name", (c) => { c.find((x) => x.name.startsWith("renameat") && x.files[1] === "/run/d/b")!.files[1] = "/run/d/B"; }],
		["a result off by one", (c) => { c.findLast((x) => x.name === "close")!.ret = 1n; }],
	];
	let caught = 0;
	for (const [name, f] of plants) {
		const c = structuredClone(real.calls); f(c); fail = 0; console.log = () => {}; judge(c, real.con, real.tel, real.rec!, "/bin/calls"); console.log = log;
		caught += +(fail > 0); console.log(`${fail ? "ok  " : "FAIL"} caught: ${name}`);
	}
	fail = 0; judge(real.calls, real.con, real.tel, real.rec!, "/bin/calls"); console.log(`${fail ? "FAIL" : "ok  "} and nothing is found in the list as it was`);
	process.exit(caught === plants.length && !fail && !before ? 0 : 1);
}
for (const [k, [a, b]] of Object.entries(count)) console.log(`${a === b ? "ok  " : "FAIL"} ${`${a}/${b}`.padStart(9)} ${k}`);
console.log(`${lines} calls recorded, ${total} compared with the kernel's list`);
console.log(fail ? "FAILED" : "OK"); process.exit(fail ? 1 : 0);

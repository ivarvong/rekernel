// SPDX-License-Identifier: MIT
// System calls and stacks of a guest, read from outside while it runs.
//   node watch.mjs calls SEED 'COMMAND' [PROCESS]     node watch.mjs profile SEED 'COMMAND' [EVERY]
import fs from "node:fs"; import path from "node:path"; import { boot, said, type } from "./freebsd.mjs";
const dir = process.env.TRIAL ?? "/tmp/w";

/** Function symbols of an ELF file, sorted: find(address in the file) gives a name. */
export class Symbols {
	constructor(file) {
		const b = fs.readFileSync(file), u64 = (o) => Number(b.readBigUInt64LE(o)); const phs = u64(32), pn = b.readUInt16LE(56); // the program headers say which file it is, also after `strip`
		this.head = b.subarray(phs, phs + pn * 56); this.name = path.basename(file); const all = [];
		this.base = Array.from({ length: pn }, (_, k) => phs + k * 56).filter((p) => b.readUInt32LE(p) === 1).map((p) => b.readBigUInt64LE(p + 16) & ~4095n)[0] ?? 0n;
		const sh = u64(40), n = b.readUInt16LE(60);
		for (let k = 0; k < n; k++) { const s = sh + k * 64, t = b.readUInt32LE(s + 4); if (t !== 2 && t !== 11) continue; const off = u64(s + 24), len = u64(s + 32), str = u64(sh + b.readUInt32LE(s + 40) * 64 + 24);
			for (let o = off; o < off + len; o += 24) if ((b[o + 4] & 15) === 2 && b.readUInt16LE(o + 6)) { const i = str + b.readUInt32LE(o); all.push([b.readBigUInt64LE(o + 8), b.toString("latin1", i, b.indexOf(0, i)), b.readBigUInt64LE(o + 16)]); } }
		this.all = all.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
	}
	find(a) { let lo = 0, hi = this.all.length; while (lo < hi) { const m = (lo + hi) >> 1; if (this.all[m][0] <= a) lo = m + 1; else hi = m; } const s = this.all[lo - 1]; return s && (a < s[0] + s[2] || s[2] === 0n) ? s[1] : null; }
}
export const table = () => JSON.parse(fs.readFileSync(process.env.TABLE ?? `${dir}/freebsd.json`));
export const peek = (m, va, n) => { const k = m.x.peek(va, n); return k ? Buffer.from(new Uint8Array(m.x.memory.buffer, m.x.peek_ptr(), k)) : null; };
export function watch(m, t, cap = 64) { for (const [k, way] of [t.thread, t.process].entries()) for (const o of way) m.x.watch_path(k, BigInt(o)); for (const [nr, c] of Object.entries(t.calls)) for (const [a, l] of c.keep) m.x.watch_arg(BigInt(nr), a, l); m.x.watch(1, cap); }
/** The name of the running process, from the kernel's own record. */
export function command(m, t) { let v = m.x.thread_pointer(); for (const o of t.comm.slice(0, -1)) { const b = peek(m, v + BigInt(o), 8); if (!b) return "?"; v = b.readBigUInt64LE(0); } const b = peek(m, v + BigInt(t.comm.at(-1)), 20); return b ? b.toString("latin1").replace(/\0.*$/s, "") : "?"; }
export function* events(m, t, from = 0) {
	const n = m.x.events_len(), e = new BigUint64Array(m.x.memory.buffer, m.x.events_ptr(), n * 15), d = m.x.data_ptr();
	for (let k = from; k < n; k++) { const w = e.subarray(k * 15, k * 15 + 15), c = t.calls[w[5]] ?? { name: `call ${w[5]}`, args: [], keep: [] }; const data = []; for (let o = d + Number(w[13]), end = o + Number(w[14]); o < end;) { const l = new DataView(m.x.memory.buffer).getUint32(o, true); data.push(Buffer.from(m.x.memory.buffer, o + 4, l)); o += 4 + l; }
		yield { back: w[0] === 1n, time: w[1], thread: w[3], pid: w[4], call: c, args: w.subarray(6, 13), result: BigInt.asIntN(64, w[6]), failed: w[8] === 1n, late: w[0] === 1n ? Number(w[9]) : 0, data }; }
}
const number = (v) => v >> 16n === 0xffffn ? `${BigInt.asIntN(32, v)}` : v >> 48n === 0xffffn ? `${BigInt.asIntN(64, v)}` : v > 65535n ? `0x${v.toString(16)}` : `${v}`;
const text = (b) => JSON.stringify(b.toString("latin1"));
export function* strace(m, t) {
	const open = new Map();
	for (const e of events(m, t)) {
		if (!e.back) { let i = 0; const shown = new Map(e.call.keep.filter(([, l]) => l !== 9).map(([k]) => [k, text(e.data[i++] ?? Buffer.from(""))]));
			open.set(e.thread, { ...e, text: e.call.args.map((a, k) => shown.get(k) ?? (k < 7 ? number(e.args[k]) : "?")) }); if (e.call.name === "exit") yield `${ms(e.time)} ${e.pid} exit(${e.args[0]})`; }
		else { const s = open.get(e.thread); if (!s) continue; open.delete(e.thread); if (s.call.name === "exit") continue; let i = 0;
			for (const [k, l] of e.call.keep) if ((l === 8 && e.late >> k & 1) || (l === 9 && e.data[i])) s.text[k] = text(e.data[i++] ?? Buffer.from("")); yield `${ms(s.time)} ${s.pid} ${s.call.name}(${s.text.join(", ")}) = ${e.call.name === "execve" && !e.failed ? 0 : e.failed ? `-1 ${t.errors[Number(e.result)]}` : e.result} ${((Number(e.time - s.time)) / 1000).toFixed(1)}us`; }
	}
}
const ms = (t) => (Number(t) / 1e6).toFixed(6);

/** Names for addresses: the kernel's, and those of programs and libraries, found by the ELF header below the address. */
export class Names {
	constructor(m, kernel, files) { this.m = m; this.kernel = new Symbols(kernel); this.files = files.map((f) => new Symbols(f)); this.known = new Map(); }
	of(a, process, command) {
		if (a >> 63n) return this.kernel.find(a) ?? `0x${a.toString(16)}`;
		const key = `${process} ${command} ${a}`; if (this.known.has(key)) return this.known.get(key); let name = null;
		for (let p = a & ~4095n, k = 0; k < 4096; k++, p -= 4096n) { const h = peek(this.m, p, 4); if (h?.readUInt32BE(0) === 0x7f454c46) { const head = peek(this.m, p, 1024), f = head && this.files.find((x) => x.head.equals(head.subarray(64, 64 + x.head.length))); if (f) name = `${f.name}\`${f.find(a - p + f.base) ?? "?"}`; break; } }
		if (name) this.known.set(key, name); return name ?? "?";
	}
}
export function profile(m, t, every, names, only) {
	const stacks = new Map(); let n = 0;
	for (let at = Number(m.x.icount()); ;) { if (m.run(Number(m.x.vtime()) + every)) break; const now = Number(m.x.icount()); if (now === at) continue; at = now; const c = command(m, t); if (only && c !== only) continue; n++;
		const k = m.x.sample(), s = [...new BigUint64Array(m.x.memory.buffer.slice(m.x.sample_ptr(), m.x.sample_ptr() + k * 8))]; const line = [c, ...s.slice(3).reverse().map((a, i, all) => names.of(i === all.length - 1 ? a : a - 4n, s[1], c))].join(";"); stacks.set(line, (stacks.get(line) ?? 0) + 1); }
	return { n, stacks: [...stacks].sort((a, b) => b[1] - a[1]) };
}
if (import.meta.filename === process.argv[1]) {
	const [what, seed, cmd, extra] = process.argv.slice(2); const t = table(), m = boot(Number(seed)); if (!m.until("READY")) throw new Error("no boot"); watch(m, t); type(m, cmd);
	if (what === "calls") { m.run(1e13); let k = 0; for (const l of strace(m, t)) { k++; console.log(l); } console.error(`${k} calls`, said(m)); }
	else { m.x.watch(0, 0); const R = `${dir}/r145`, files = ["lib/libc.so.7", "lib/libthr.so.3", "lib/libm.so.5", "bin/sh"].map((f) => `${R}/${f}`).concat(`${R}/libexec/ld-elf.so.1`, `${dir}/pkg/redis/usr/local/bin/redis-server`, `${dir}/pkg/redis/usr/local/bin/redis-cli`);
		const p = profile(m, t, Number(extra ?? 50_000), new Names(m, `${R}/boot/kernel/kernel`, files), process.argv[6]); for (const [s, n] of p.stacks) console.log(s, n); console.error(`${p.n} samples`); }
}

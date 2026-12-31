// SPDX-License-Identifier: MIT
// Turns the machine's events into lines: every call to DOS and the BIOS, what went in and what came out.
import { letters } from "./host.mjs";
const h2 = (v) => v.toString(16).padStart(2, "0"), h4 = (v) => v.toString(16).padStart(4, "0");
/** The functions of INT 21h: name, then what to show of the registers on the way in, then on the way out. "0": the first text that was kept. */
const DOS = {
	0x00: ["terminate"], 0x01: ["read key, echo", "", "AL"], 0x02: ["write character", "DL"], 0x05: ["print character", "DL"], 0x06: ["direct console", "DL", "AL ZF"], 0x07: ["read key, raw", "", "AL"], 0x08: ["read key", "", "AL"], 0x09: ["write string", "0"], 0x0a: ["read line", "", "0"], 0x0b: ["key waiting?", "", "AL"], 0x0c: ["clear keys, then", "AL"], 0x0d: ["flush disks"], 0x0e: ["set drive", "DL", "AL"],
	0x0f: ["FCB open", "f", "AL"], 0x10: ["FCB close", "f", "AL"], 0x11: ["FCB find first", "f", "AL"], 0x12: ["FCB find next", "f", "AL"], 0x13: ["FCB delete", "f", "AL"], 0x14: ["FCB read", "f", "AL"], 0x15: ["FCB write", "f", "AL"], 0x16: ["FCB create", "f", "AL"], 0x17: ["FCB rename", "f", "AL"], 0x19: ["get drive", "", "AL"], 0x1a: ["set DTA", "DS:DX"], 0x21: ["FCB read at", "f", "AL"], 0x22: ["FCB write at", "f", "AL"], 0x23: ["FCB size", "f", "AL"], 0x24: ["FCB set record", "f"], 0x25: ["set vector", "AL DS:DX"], 0x26: ["create PSP", "DX"], 0x27: ["FCB read blocks", "f CX", "AL CX"], 0x28: ["FCB write blocks", "f CX", "AL CX"], 0x29: ["parse file name", "0 AL", "AL"],
	0x2a: ["get date", "", "CX DX AL"], 0x2b: ["set date", "CX DX", "AL"], 0x2c: ["get time", "", "CX DX"], 0x2d: ["set time", "CX DX", "AL"], 0x2e: ["set verify", "AL"], 0x2f: ["get DTA", "", "ES:BX"], 0x30: ["get version", "AL", "AX BX CX"], 0x31: ["stay resident", "AL DX"], 0x32: ["get DPB", "DL", "AL DS:BX"], 0x33: ["break flag", "AL DL", "DX"], 0x34: ["get InDOS", "", "ES:BX"], 0x35: ["get vector", "AL", "ES:BX"], 0x36: ["free space", "DL", "AX BX CX DX"], 0x37: ["switch character", "AL DL", "AL DL"], 0x38: ["country", "AL", "BX c"],
	0x39: ["mkdir", "0", "c"], 0x3a: ["rmdir", "0", "c"], 0x3b: ["chdir", "0", "c"], 0x3c: ["create", "0 CX", "AX c"], 0x3d: ["open", "0 AL", "AX c"], 0x3e: ["close", "BX", "c"], 0x3f: ["read", "BX CX", "AX 0 c"], 0x40: ["write", "BX CX 0", "AX c"], 0x41: ["delete", "0", "c"], 0x42: ["seek", "BX AL CX:DX", "DX:AX c"], 0x43: ["attributes", "0 AL CX", "CX c"], 0x44: ["ioctl", "AL BX CX", "AX DX c"], 0x45: ["dup", "BX", "AX c"], 0x46: ["dup2", "BX CX", "c"], 0x47: ["get directory", "DL", "0 c"], 0x48: ["allocate", "BX", "AX BX c"], 0x49: ["free", "ES", "c"], 0x4a: ["resize", "ES BX", "BX c"], 0x4b: ["exec", "0 1 AL", "c"], 0x4c: ["exit", "AL"], 0x4d: ["exit code of child", "", "AX"], 0x4e: ["find first", "0 CX", "d c"], 0x4f: ["find next", "", "d c"],
	0x50: ["set PSP", "BX"], 0x51: ["get PSP", "", "BX"], 0x52: ["list of lists", "", "ES:BX"], 0x54: ["get verify", "", "AL"], 0x55: ["create child PSP", "DX SI"], 0x56: ["rename", "0 1", "c"], 0x57: ["file time", "AL BX CX DX", "CX DX c"], 0x58: ["allocation strategy", "AL BX", "AX c"], 0x59: ["extended error", "", "AX BX CX"], 0x5a: ["create temporary", "0 CX", "AX 0 c"], 0x5b: ["create new", "0 CX", "AX c"], 0x5c: ["lock", "AL BX CX:DX SI:DI", "c"], 0x5d: ["server call", "AL", "c"], 0x60: ["true name", "DS:SI", "c"], 0x62: ["get PSP", "", "BX"], 0x63: ["lead bytes", "AL", "c"], 0x65: ["country tables", "AX BX CX DX", "c"], 0x66: ["code page", "AL BX DX", "BX DX c"], 0x67: ["handle count", "BX", "c"], 0x68: ["commit", "BX", "c"], 0x6c: ["extended open", "0 BX CX DX", "AX CX c"], 0x71: ["long names", "AL", "AX c"],
};
const VIDEO = ["set mode", "cursor shape", "set cursor", "get cursor", "light pen", "set page", "scroll up", "scroll down", "read character", "write character and colour", "write character", "colours", "write dot", "read dot", "teletype", "get mode", "palette", "fonts", "select", "write string"];
const DISK = { 0: "reset", 1: "status", 2: "read", 3: "write", 4: "verify", 5: "format", 8: "parameters", 0x15: "type", 0x16: "changed?", 0x41: "extensions?", 0x42: "read (LBA)", 0x43: "write (LBA)", 0x48: "parameters (LBA)" }, KEYS = { 0: "read", 1: "look", 2: "shift keys", 0x10: "read", 0x11: "look", 0x12: "shift keys" };
const SHOW = { 0x10: "AX BX CX DX", 0x13: "AX CX DX ES:BX", 0x16: "AX", 0x1a: "AX CX DX", 0x2f: "AX BX CX DX" };
const quote = (b, max = 60) => { const s = b.length > max; return `"${letters(b.subarray(0, max)).replace(/["\\]/g, "\\$&")}"${s ? `… ${b.length} bytes` : ""}`.replace(/ ·/g, "").replaceAll("♪◙", "\\r\\n").replaceAll("◙", "\\n").replaceAll("♪", "\\r").replaceAll("○", "\\t"); };
const fcb = (b) => { const o = b[0] === 0xff ? 7 : 0, t = letters(b.subarray(o + 1, o + 12)); return `${b[o] ? String.fromCharCode(64 + b[o]) + ":" : ""}${t.slice(0, 8).trimEnd()}.${t.slice(8).trimEnd()}`; };

export class Watch {
	/** what: vectors to watch, and "ports", "in", "irq", "faults". cap: how many bytes of what a program reads and writes to keep. */
	constructor(m, what = [0x10, 0x13, 0x15, 0x16, 0x17, 0x1a, 0x20, 0x21, 0x25, 0x26, 0x27, 0x2f], cap = 256) { this.m = m; this.open = new Map(); for (const v of what) if (typeof v === "number") m.x.watch(v, 1); m.x.watch_also((what.includes("in") ? 1 : 0) | (what.includes("ports") ? 2 : 0) | (what.includes("irq") ? 4 : 0) | (what.includes("faults") ? 8 : 0), cap); }
	/** What happened since the last time, as objects. */
	*events() {
		const n = this.m.x.events_len(), mem = this.m.x.memory.buffer, at0 = this.m.x.events_ptr(), e = new Uint32Array(mem.slice(at0, at0 + n * 48)), all = Buffer.from(mem.slice(this.m.x.data_ptr(), this.m.x.data_ptr() + this.m.x.data_len()));
		for (let i = 0; i < n; i++) {
			const w = e.subarray(i * 12, i * 12 + 12), lo = (v) => v & 0xffff, hi = (v) => v >>> 16, kind = ["call", "back", "fault", "irq", "in", "out"][w[0] & 255], at = { kind, vector: (w[0] >> 8) & 255, depth: w[0] >>> 16, time: w[1] + w[2] * 2 ** 32, cs: hi(w[3]), ip: lo(w[3]) };
			if (kind === "in" || kind === "out") { yield { ...at, port: lo(w[4]), bits: hi(w[4]), value: w[5] }; continue; } if (kind === "fault" || kind === "irq") { yield at; continue; }
			const data = []; for (let o = w[10]; o < w[10] + w[11]; ) { const l = all.readUInt16LE(o); data.push(all.subarray(o + 2, o + 2 + l)); o += 2 + l; }
			yield { ...at, ax: lo(w[4]), bx: hi(w[4]), cx: lo(w[5]), dx: hi(w[5]), si: lo(w[6]), di: hi(w[6]), ds: lo(w[7]), es: hi(w[7]), carry: w[8] & 1, zero: (w[8] >> 6) & 1, bp: hi(w[8]), call: w[9], data };
		}
		this.m.x.events_clear();
	}
	fields(e, f = "") {
		const r = { AX: e.ax, BX: e.bx, CX: e.cx, DX: e.dx, SI: e.si, DI: e.di, DS: e.ds, ES: e.es }, half = { AL: e.ax & 255, AH: e.ax >> 8, BL: e.bx & 255, DL: e.dx & 255 };
		return f.split(" ").filter(Boolean).map((k) => /^\d$/.test(k) ? (e.data[k]?.length || k === "0" ? quote(e.data[k] ?? Buffer.alloc(0)) : "") : k === "c" ? (e.carry ? "failed" : "") : k === "f" ? (e.data[0] ? fcb(e.data[0]) : "") : k === "d" ? (e.data[0] && !e.carry ? quote(e.data[0].subarray(30).subarray(0, (e.data[0].subarray(30).indexOf(0) + 1 || 14) - 1)) : "") : k === "ZF" ? (e.zero ? "none" : "") : k in half ? `${k}=${h2(half[k])}` : k.includes(":") ? `${k}=${k.split(":").map((x) => h4(r[x])).join(":")}` : `${k}=${h4(r[k])}`).filter(Boolean).join(" ");
	}
	/** A line for each event. A call that comes back at once is one line, and one with others inside is two. The same call many times in a row, as when a program waits for a key, is one line that ends in the number. */
	*lines(last) {
		for (const l of this.all()) { const what = l.slice(13); if (what === this.what) { this.times++; continue; } yield* this.rest(); this.what = what; this.times = 1; yield l; }
		if (last) yield* this.rest();
	}
	*rest() { if (this.times > 1) yield `${"".padStart(12)} … ${this.times} times in all`; this.times = 0; }
	*all() {
		let held = null; const flush = function* () { if (held) { yield held.line; held = null; } };
		for (const e of this.events()) {
			const at = `${(e.time / 1e6).toFixed(4).padStart(12)} ${h4(e.cs)}:${h4(e.ip)} ${"  ".repeat(e.depth)}`;
			if (e.kind === "out" || e.kind === "in") { yield* flush(); yield `${at}${e.kind} ${h4(e.port)} ${e.value.toString(16).padStart(e.bits / 4, "0")}`; continue; }
			if (e.kind === "irq" || e.kind === "fault") { yield* flush(); yield `${at}${e.kind === "irq" ? "interrupt" : "fault"} ${h2(e.vector)}`; continue; }
			const c = e.kind === "call" ? e : this.open.get(e.call); if (!c) continue; const ah = c.ax >> 8, dos = c.vector === 0x21 ? DOS[ah] : null;
			const name = `int ${h2(c.vector)}/${h2(ah)} ${dos?.[0] ?? { 0x10: VIDEO, 0x13: DISK, 0x16: KEYS }[c.vector]?.[ah] ?? ""}`.trimEnd();
			if (e.kind === "call") { yield* flush(); this.open.set(e.call, e); held = { call: e.call, line: `${at}${name} ${this.fields(e, dos ? dos[1] : (SHOW[e.vector] ?? "AX BX CX DX"))}`.trimEnd() }; continue; }
			this.open.delete(e.call); const out = this.fields(e, dos ? dos[2] : (SHOW[e.vector] ?? "AX") + (e.vector === 0x16 ? " ZF" : " c")); if (held?.call === e.call) { yield `${held.line}${out ? " -> " + out : ""}`; held = null; } else { yield* flush(); yield `${at}${name} -> ${out || "back"}`; }
		}
		yield* flush();
	}
}

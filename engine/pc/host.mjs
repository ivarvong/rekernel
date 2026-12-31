// SPDX-License-Identifier: MIT
// The host side of the PC: a WebAssembly module that imports nothing.
import fs from "node:fs"; import path from "node:path"; import zlib from "node:zlib"; import { createHash } from "node:crypto";
const beside = path.join(import.meta.dirname, "files");
export const dir = process.env.PC ?? (fs.existsSync(beside) ? beside : "/tmp/pc");
const module = new WebAssembly.Module(fs.readFileSync(path.join(dir, "pc.wasm")));
if (WebAssembly.Module.imports(module).length) throw new Error("the machine imports something");
export const sha = (b) => createHash("sha256").update(b).digest("hex").slice(0, 16);
const CP437 = "\0☺☻♥♦♣♠•◘○◙♂♀♪♫☼►◄↕‼¶§▬↨↑↓→←∟↔▲▼ !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~⌂ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0";
export const letters = (b) => Array.from(b, (c) => (c ? CP437[c] : " ")).join("");

// ---- keys
const CODE = {}, SHIFTED = {}; ["1234567890-=", "qwertyuiop[]", "asdfghjkl;'`", "\\zxcvbnm,./"].forEach((r, i) => [...r].forEach((c, k) => (CODE[c] = [2, 16, 30, 43][i] + k))); ["!@#$%^&*()_+", "QWERTYUIOP{}", "ASDFGHJKL:\"~", "|ZXCVBNM<>?"].forEach((r, i) => [...r].forEach((c, k) => (SHIFTED[c] = [2, 16, 30, 43][i] + k))); CODE[" "] = 57; CODE["\n"] = CODE["\r"] = 28; CODE["\t"] = 15;
const NAMED = { esc: 1, bksp: 14, tab: 15, enter: 28, space: 57, home: [0xe0, 71], up: [0xe0, 72], pgup: [0xe0, 73], left: [0xe0, 75], right: [0xe0, 77], end: [0xe0, 79], down: [0xe0, 80], pgdn: [0xe0, 81], ins: [0xe0, 82], del: [0xe0, 83], break: [0xe0, 70], caps: 58, num: 69, scroll: 70, f11: 87, f12: 88 }; for (let i = 1; i <= 10; i++) NAMED[`f${i}`] = 58 + i;
const HELD = { shift: 42, ctrl: 29, alt: 56 };
/** Text as the bytes that a keyboard sends. {enter}, {f5}, {alt+f}, {ctrl+break} and the like for other keys, {{} for a brace. */
export function scancodes(text) {
	const out = [], press = (code, held) => { const c = [code].flat(), up = [...c.slice(0, -1), c.at(-1) | 128]; for (const h of held) out.push(HELD[h]); out.push(...c, ...up); for (const h of held.toReversed()) out.push(HELD[h] | 128); };
	for (const [t] of text.matchAll(/\{\{\}|\{[^{}]+\}|[^]/gu)) {
		if (t.length > 1 && t !== "{{}") { const p = t.slice(1, -1).toLowerCase().split("+"), k = p.pop(), c = NAMED[k] ?? CODE[k]; if (!c || p.some((h) => !HELD[h])) throw new Error(`no key called ${t}`); press(c, p); continue; }
		const c = t === "{{}" ? "{" : t; if (CODE[c]) press(CODE[c], []); else if (SHIFTED[c]) press(SHIFTED[c], ["shift"]); else throw new Error(`no key for ${JSON.stringify(c)}`);
	}
	return out;
}

export class Machine {
	constructor() { this.x = new WebAssembly.Instance(module).exports; this.waitedAt = 0; }
	/**
	 * a, b: diskettes. c, d: hard disks. All as bytes.
	 * clock: the date and time at which it is switched on. ns: how long an instruction takes, 100 for ten million a second. fpu: with a coprocessor or without.
	 */
	static boot(seed, { a, b, c, d, clock = "1990-06-01T09:00:00", ns = 100, fpu = true } = {}) {
		const m = new Machine(); [a, b, c, d].forEach((v, i) => { if (v) m.input(i, v); }); m.x.boot(BigInt(seed), BigInt(Date.parse(clock + "Z") / 1000), BigInt(ns), fpu ? 1 : 0); return m;
	}
	input(i, v) { const p = this.x.input_buffer(i, v.length); new Uint8Array(this.x.memory.buffer, p, v.length).set(v); }
	bytes(p, n) { return Buffer.from(new Uint8Array(this.x.memory.buffer, p, n)); }
	/** Runs to a virtual time in ns. True if the machine has stopped. */
	run(until) { return this.x.run(BigInt(Math.floor(until))) === 1; }
	get time() { return Number(this.x.vtime()); }
	/** Runs until `test` holds, looking every ms of virtual time. False if the machine stopped or `limit` seconds went by. */
	until(test, limit = 600) { const end = this.time + limit * 1e9; while (!test(this)) if (this.run(this.time + 1e6) || this.time > end) return false; return true; }
	/** Runs until something wants a key: a program that waits in the BIOS, or that keeps asking and gets none. */
	idle(limit = 600) { return this.until((m) => m.x.keys_left() === 0 && m.x.starved() >= 200, limit); }
	type(text) { for (const c of scancodes(text)) this.x.scancode(c); }
	/** What the screen says, line by line, or null in a graphics mode. */
	get text() { const s = this.x.text(); if (!s) return null; const w = s & 0xffff, h = s >> 16, b = this.bytes(this.x.out_ptr(), w * h * 2); return Array.from({ length: h }, (_, y) => letters(b.subarray(y * w * 2, (y + 1) * w * 2).filter((_, i) => i % 2 === 0)).trimEnd()); }
	/** The characters and their colours, as they are in the adapter's memory. */
	get cells() { const s = this.x.text(); return s ? { width: s & 0xffff, height: s >> 16, bytes: this.bytes(this.x.out_ptr(), (s & 0xffff) * (s >> 16) * 2) } : null; }
	/** The picture on the monitor: width, height, and red, green and blue. */
	get picture() { const s = this.x.picture(1), width = s & 0xffff, height = s >> 16; return { width, height, rgb: this.bytes(this.x.out_ptr(), width * height * 3) }; }
	get png() { return png(this.picture); }
	disk(i) { return this.bytes(this.x.disk_ptr(i), this.x.disk_len(i)); }
	get printer() { return this.bytes(this.x.printer_ptr(), this.x.printer_len()); }
	/** Changes of the speaker: [ns, Hz], 0 Hz for silence. */
	get sound() { const n = this.x.sound(), b = this.bytes(this.x.out_ptr(), n), v = []; for (let i = 0; i < n; i += 16) { const d = Number(b.readBigUInt64LE(i + 8)); v.push([Number(b.readBigUInt64LE(i)), d ? 1193182 / d : 0]); } return v; }
	get why() { const n = this.x.why(); return this.bytes(this.x.out_ptr(), n).toString(); }
	/** Everything the machine is: all of the module's memory. Call only between runs. */
	snapshot() { return new Uint8Array(this.x.memory.buffer).slice(); }
	static restore(s) { const m = new Machine(); m.x.memory.grow((s.length - m.x.memory.buffer.byteLength) >> 16); new Uint8Array(m.x.memory.buffer).set(s); return m; }
	state() { return { memory: sha(new Uint8Array(this.x.memory.buffer)), ram: sha(this.bytes(this.x.ram_ptr(), 0x110000)), time: this.x.vtime(), instructions: this.x.icount(), path: this.x.path().toString(16), picture: sha(this.picture.rgb) }; }
}
export const show = (s) => JSON.stringify(s, (_, v) => (typeof v === "bigint" ? Number(v) : v));

/** A PNG of 24 bit colour. */
export function png({ width, height, rgb }) {
	const raw = Buffer.alloc((width * 3 + 1) * height); for (let y = 0; y < height; y++) rgb.copy(raw, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
	const part = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(d.length); c.writeUInt32BE(zlib.crc32(b)); return Buffer.concat([l, b, c]); }; const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8);
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part("IHDR", head), part("IDAT", zlib.deflateSync(raw)), part("IEND", Buffer.alloc(0))]);
}

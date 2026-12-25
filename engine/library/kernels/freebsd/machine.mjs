// SPDX-License-Identifier: MIT
// The machine (a WebAssembly module without imports), as far as making and trying the disks needs it.   MACHINE=machine.wasm
import fs from "node:fs";
const module = new WebAssembly.Module(fs.readFileSync(process.env.MACHINE));
export class Machine {
	/** disk: bytes, or a size in bytes for an empty one. env: lines of FreeBSD's kernel environment. */
	constructor({ kernel, dtb, disk, env = [], md = Buffer.alloc(0), more = [], ram = 256 << 20, seed = 1 }) {
		this.x = new WebAssembly.Instance(module).exports;
		[kernel, dtb, disk, Buffer.from(`${env.join("\0")}\0\0`), md].forEach((b, i) => { const n = typeof b === "number" ? b : b.length, p = this.x.input_buffer(i, n) >>> 0; if (typeof b !== "number") new Uint8Array(this.x.memory.buffer, p, n).set(b); });
		for (const b of more) { const p = this.x.more_disk(b.length) >>> 0; new Uint8Array(this.x.memory.buffer, p, b.length).set(b); } // only a machine with more than one disk has this
		this.x.boot(ram, BigInt(seed));
	}
	/** Until this virtual time in ns. True if the machine is off. */
	run(until) { return this.x.run(BigInt(Math.floor(until))) === 1; }
	get time() { return Number(this.x.vtime()); }
	get console() { return Buffer.from(this.x.memory.buffer, this.x.console_ptr() >>> 0, this.x.console_len()).toString("latin1"); }
	until(text, limit = 1e11, step = 1e6) { const from = this.x.console_len(); const end = this.time + limit; while (!this.console.slice(Math.max(0, from - text.length)).includes(text)) if (this.run(this.time + step) || this.time > end) return false; return true; }
	type(text) { for (const b of Buffer.from(text)) this.x.type_byte(b); }
	disk_at(k) { this.x.disk_at(k); return this.disk; }
	get disk() { return new Uint8Array(this.x.memory.buffer, this.x.disk_ptr() >>> 0, this.x.disk_len() >>> 0); }
	get why() { return Buffer.from(this.x.memory.buffer, this.x.why_ptr() >>> 0, this.x.why_len()).toString(); }
}
/** The 4 KiB pages that aren't zero: how many, their numbers, and the pages (u32, little endian). */
export function pack(b) {
	const w = new BigUint64Array(b.buffer, b.byteOffset, b.length >> 3), pages = [];
	for (let p = 0; p < b.length / 4096; p++) { let k = p * 512; const end = k + 512; while (k < end && w[k] === 0n) k++; if (k < end) pages.push(p); }
	return Buffer.concat([Buffer.from(Uint32Array.of(pages.length, ...pages).buffer), ...pages.map((p) => b.subarray(p * 4096, (p + 1) * 4096))]);
}
export function unpack(b, size) {
	const n = b.readUInt32LE(0), out = Buffer.alloc(size); for (let i = 0; i < n; i++) b.copy(out, b.readUInt32LE(4 + 4 * i) * 4096, 4 + 4 * n + 4096 * i, 4 + 4 * n + 4096 * (i + 1)); return out;
}

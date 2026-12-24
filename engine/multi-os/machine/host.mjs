// SPDX-License-Identifier: MIT
// The host side of the machine: a WebAssembly module that imports nothing.
import fs from "node:fs";
import { createHash } from "node:crypto";
const dir = process.env.TRIAL ?? "/tmp/w";
const module = new WebAssembly.Module(fs.readFileSync(`${dir}/machine.wasm`));
if (WebAssembly.Module.imports(module).length) throw new Error("the machine imports something");
const sha = (b) => createHash("sha256").update(b).digest("hex").slice(0, 16);

export class Machine {
	constructor() { this.x = new WebAssembly.Instance(module).exports; }
	/** files: the kernel, the device tree, the disk, and for FreeBSD what its loader would hand on, as bytes. */
	static boot(seed, { ram = 128 << 20, files }) {
		const m = new Machine();
		files.forEach((b, i) => { const p = m.x.input_buffer(i, b.length); new Uint8Array(m.x.memory.buffer, p, b.length).set(b); });
		m.x.boot(ram, BigInt(seed)); return m;
	}
	/** Runs to a virtual time in ns. True if the machine is off. */
	run(until) { return this.x.run(BigInt(Math.floor(until))) === 1; }
	/** Runs until the console holds `text`, looking every ms of virtual time. */
	until(text, limit = 1e12) { while (!this.console.includes(text)) if (this.run(Number(this.x.vtime()) + 1e6) || this.x.vtime() > limit) return false; return true; }
	get console() { return Buffer.from(this.x.memory.buffer, this.x.console_ptr(), this.x.console_len()).toString("latin1"); }
	get why() { const p = this.x.why_ptr(); return Buffer.from(this.x.memory.buffer, p, this.x.why_len()).toString(); }
	/** Everything the machine is: all of the module's memory. Call only between runs. */
	snapshot() { return new Uint8Array(this.x.memory.buffer).slice(); }
	static restore(s) { const m = new Machine(); m.x.memory.grow((s.length - m.x.memory.buffer.byteLength) >> 16); new Uint8Array(m.x.memory.buffer).set(s); return m; }
	/** A hash of the guest's memory alone. */
	ram() { return sha(new Uint8Array(this.x.memory.buffer, this.x.ram_ptr(), this.x.ram_len())); }
	state() { return { memory: sha(new Uint8Array(this.x.memory.buffer)), time: this.x.vtime(), instructions: this.x.icount(), path: this.x.path().toString(16), console: sha(this.console), jumps: this.x.jumps(), disk: this.x.disk_requests() }; }
}
export const show = (s) => JSON.stringify(s, (_, v) => typeof v === "bigint" ? Number(v) : v);

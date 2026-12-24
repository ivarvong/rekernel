// SPDX-License-Identifier: MIT
// illumos in the machine: a WebAssembly module that imports nothing. The image holds the kernel, its root and what its loader would leave in memory.
import fs from "node:fs"; import { createHash } from "node:crypto";
const dir = process.env.ILLUMOS; if (!dir) throw new Error("ILLUMOS=directory with machine.wasm, plain.img and dtrace.img, as build.sh makes them");
const module = new WebAssembly.Module(fs.readFileSync(`${dir}/machine.wasm`));
if (WebAssembly.Module.imports(module).length) throw new Error("the machine imports something");
const sha = (b) => createHash("sha256").update(b).digest("hex").slice(0, 16), read = {};
export const kinds = { plain: 128, dtrace: 160 }; // MiB, as the image's device tree says
export class Machine {
	constructor() { this.x = new WebAssembly.Instance(module).exports; }
	static boot(seed, kind = "plain") {
		const m = new Machine(), b = read[kind] ??= fs.readFileSync(`${dir}/${kind}.img`);
		for (let i = 0; i < 5; i++) { const d = i ? [] : b; const p = m.x.input_buffer(i, d.length); if (d.length) new Uint8Array(m.x.memory.buffer, p, d.length).set(d); }
		m.x.boot(kinds[kind] << 20, BigInt(seed)); return m;
	}
	/** Runs to a virtual time in ns. True if the machine is off. */
	run(until) { return this.x.run(BigInt(Math.floor(until))) === 1; }
	until(text, limit = 1e11) { while (!this.console.includes(text)) if (this.run(Number(this.x.vtime()) + 1e6) || this.x.vtime() > limit) return false; return true; }
	type(line) { for (const b of Buffer.from(line + "\n")) this.x.type_byte(b); }
	get console() { return Buffer.from(this.x.memory.buffer, this.x.console_ptr(), this.x.console_len()).toString("latin1"); }
	get why() { const p = this.x.why_ptr(); return Buffer.from(this.x.memory.buffer, p, this.x.why_len()).toString(); }
	/** Everything the machine is: all of the module's memory. */
	snapshot() { return new Uint8Array(this.x.memory.buffer).slice(); }
	static restore(s) { const m = new Machine(); m.x.memory.grow((s.length - m.x.memory.buffer.byteLength) >> 16); new Uint8Array(m.x.memory.buffer).set(s); return m; }
	ram() { return sha(new Uint8Array(this.x.memory.buffer, this.x.ram_ptr(), this.x.ram_len())); }
	state() { return { memory: sha(new Uint8Array(this.x.memory.buffer)), ram: this.ram(), time: Number(this.x.vtime()), instructions: Number(this.x.icount()), path: this.x.path().toString(16), console: sha(this.console), jumps: Number(this.x.jumps()) }; }
}
/** What the commands printed. */
export const said = (m) => m.console.replace(/\r/g, "").split("READY\n")[1]?.split("\nexit 0")[0] ?? "";

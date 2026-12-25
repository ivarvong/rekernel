// SPDX-License-Identifier: MIT
// Runs one command on a system with rules, for the tests. FILTER_DIR is the folder that setup.sh filled.
import fs from "node:fs"; import { createHash } from "node:crypto"; import { Filter } from "./filter.mjs";
export const dir = process.env.FILTER_DIR ?? "/tmp/rekernel-filter"; const RAM = 256 << 20;
const sha = (b) => createHash("sha256").update(b).digest("hex").slice(0, 16), files = new Map(), read = (f) => files.get(f) ?? files.set(f, fs.readFileSync(`${dir}/${f}`)).get(f);
const modules = new Map(), module = (f) => modules.get(f) ?? modules.set(f, new WebAssembly.Module(read(`${f}.wasm`))).get(f);
export class Machine {
	constructor(wasm = "filter") { if (WebAssembly.Module.imports(module(wasm)).length) throw new Error("the machine imports something"); this.wasm = wasm; this.x = new WebAssembly.Instance(module(wasm)).exports; }
	static boot(os, seed = 1, wasm) {
		const m = new Machine(wasm), put = (i, b) => { const p = m.x.input_buffer(i, b.length); new Uint8Array(m.x.memory.buffer, p, b.length).set(b); }; m.os = os;
		put(0, read(`${os}.kernel`)); put(1, read(`${os}.dtb`)); if (os === "freebsd") { put(2, read("freebsd.img")); put(3, Buffer.from("vfs.root.mountfrom=ufs:/dev/vtbd0\0\0")); } m.x.boot(RAM, BigInt(seed));
		if (os === "linux") new Uint8Array(m.x.memory.buffer, m.x.ram_ptr(), m.x.ram_len()).set(read("linux.cpio"), (RAM - 0x20_0000 - read("linux.cpio").length) & ~4095);
		return m;
	}
	run(until) { return this.x.run(BigInt(Math.floor(until))) === 1; }
	get console() { return Buffer.from(this.x.memory.buffer, this.x.console_ptr(), this.x.console_len()).toString("latin1"); }
	get why() { const p = this.x.why_ptr(); return Buffer.from(this.x.memory.buffer, p, this.x.why_len()).toString(); }
	/** Up to where a command is read. */
	ready() { while (!this.console.includes("READY")) if (this.run(Number(this.x.vtime()) + 1e6)) throw new Error(`no boot: ${this.console.slice(-500)}`); this.run(Number(this.x.vtime()) + 5e6); return this; }
	type(line) { for (const b of Buffer.from(`${line}\n`)) this.x.type_byte(b); return this; }
	snapshot() { return { os: this.os, wasm: this.wasm, b: new Uint8Array(this.x.memory.buffer).slice() }; }
	static restore(s) { const m = new Machine(s.wasm); m.os = s.os; m.x.memory.grow((s.b.length - m.x.memory.buffer.byteLength) >> 16); new Uint8Array(m.x.memory.buffer).set(s.b); return m; }
	/** What two runs are compared by: a hash of the guest's memory, the disk, the instructions, the path taken and the output. */
	end() { return { ram: sha(new Uint8Array(this.x.memory.buffer, this.x.ram_ptr(), this.x.ram_len())), disk: sha(new Uint8Array(this.x.memory.buffer, this.x.disk_ptr(), this.x.disk_len())), instructions: Number(this.x.icount()), path: BigInt.asUintN(64, this.x.path()).toString(16), time: Number(this.x.vtime()), console: sha(this.console) }; }
	/** What the command printed. */
	get said() { return this.console.replace(/\r/g, "").replace(/^[\s\S]*?READY\n/, "").replace(/\n?exit (\d+)\n[\s\S]*/, "\nexit $1").trim(); }
}
const booted = new Map();
export const start = (os) => Machine.restore(booted.get(os) ?? booted.set(os, Machine.boot(os).ready().snapshot()).get(os));
/** Runs a command to the power off, with rules or without. */
export function run(os, command, rules, limit = 60e9, options) { const m = start(os), f = rules && new Filter(m, os, rules, options); m.type(command); const off = m.run(Number(m.x.vtime()) + limit); return { m, f, off, said: m.said }; }

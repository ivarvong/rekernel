// SPDX-License-Identifier: MIT
// Linux in the machine, seen from the host. The module imports nothing.
import fs from "node:fs";
import { createHash } from "node:crypto";
export const dir = process.env.LINUX_DIR ?? "/tmp/rekernel-linux";
const module = new WebAssembly.Module(fs.readFileSync(process.env.MACHINE ?? `${dir}/machine.wasm`));
if (WebAssembly.Module.imports(module).length) throw new Error("the machine imports something");
export const sha = (b) => createHash("sha256").update(b).digest("hex").slice(0, 16);
const cache = new Map(), read = (f) => cache.get(f) ?? cache.set(f, f ? fs.readFileSync(f) : Buffer.alloc(0)).get(f);

// The date stands in the kernel's command line, as ten digits. guest/init sets the clock to it.
const dated = (dtb, date) => { if (date == null) return dtb; const at = dtb.indexOf("date="); if (at < 0 || !/^\d{1,10}$/.test(date)) throw new Error(`no place for the date ${date}`); const d = Buffer.from(dtb); d.write(String(date).padStart(10, "0"), at + 5, "latin1"); return d; };

export class Machine {
	constructor() { this.x = new WebAssembly.Instance(module).exports; }
	/** image: { kernel, dtb, initrd, disk } as file names, and date: what the guest's clock says at the start, in seconds since 1970. */
	static boot(seed, image, ram = (image.ram ?? 256) << 20) {
		const m = new Machine();
		[read(image.kernel), dated(read(image.dtb), image.date), read(image.disk)].forEach((b, i) => { const p = m.x.input_buffer(i, b.length); new Uint8Array(m.x.memory.buffer, p, b.length).set(b); });
		m.x.boot(ram, BigInt(seed));
		if (image.initrd) new Uint8Array(m.x.memory.buffer, m.x.ram_ptr(), m.x.ram_len()).set(read(image.initrd), (ram - 0x20_0000 - read(image.initrd).length) & ~4095); // just below the device tree
		return m;
	}
	run(until) { return this.x.run(BigInt(Math.floor(until))) === 1; }
	until(text, limit = 1e12, step = 1e6) { while (!this.console.includes(text)) if (this.run(Number(this.x.vtime()) + step) || this.x.vtime() > limit) return false; return true; }
	get console() { return Buffer.from(this.x.memory.buffer, this.x.console_ptr(), this.x.console_len()).toString("latin1"); }
	get why() { const p = this.x.why_ptr(); return Buffer.from(this.x.memory.buffer, p, this.x.why_len()).toString(); }
	snapshot() { return new Uint8Array(this.x.memory.buffer).slice(); }
	static restore(s) { const m = new Machine(); m.x.memory.grow((s.length - m.x.memory.buffer.byteLength) >> 16); new Uint8Array(m.x.memory.buffer).set(s); return m; }
	ram() { return sha(new Uint8Array(this.x.memory.buffer, this.x.ram_ptr(), this.x.ram_len())); }
	state() { return { memory: sha(new Uint8Array(this.x.memory.buffer)), time: this.x.vtime(), instructions: this.x.icount(), path: this.x.path().toString(16), console: sha(this.console), jumps: this.x.jumps(), disk: this.x.disk_requests() }; }
}
export const show = (s) => JSON.stringify(s, (_, v) => typeof v === "bigint" ? Number(v) : v);
const kernels = { virt: `${dir}/kernel/arch/arm64/boot/Image`, alpine: `${dir}/alpine.Image` };
export const image = (kernel, root, dtb = root) => ({ kernel: kernels[kernel], initrd: `${dir}/${root}.cpio`, dtb: `${dir}/${dtb}.dtb`, date: process.env.DATE });
export const map = (kernel) => ({ virt: `${dir}/kernel/System.map`, alpine: `${dir}/alpine.map` })[kernel];

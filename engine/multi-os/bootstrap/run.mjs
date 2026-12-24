// SPDX-License-Identifier: MIT
// Runs an image made by image.py in the machine and saves what the compiler inside it wrote.
//   node run.mjs MACHINE.wasm IMAGE OUT [SEED]
// SAVE=file writes the whole machine there every EVERY seconds (300); FROM=file goes on from such a file.
// STOP=seconds of the machine's own time ends the run there, after a last save.
import fs from "node:fs"; import { createHash } from "node:crypto"; import { spawnSync } from "node:child_process";
const [wasm, image, out, seed = "1"] = process.argv.slice(2), { SAVE, FROM, STOP } = process.env;
const RAM = Number(process.env.RAM ?? 1024) << 20, every = Number(process.env.EVERY ?? 300) * 1e3;
const sha = (b) => createHash("sha256").update(b).digest("hex");
const code = fs.readFileSync(wasm), module = new WebAssembly.Module(code);
if (WebAssembly.Module.imports(module).length) throw new Error("the machine imports something");
const x = new WebAssembly.Instance(module).exports, bytes = (p, n) => new Uint8Array(x.memory.buffer, p >>> 0, n);
console.log(`machine ${sha(code)}, seed ${seed}`);

// A saved machine: the hash of its module, its size, and every 64 KB of memory that isn't zero, through zstd.
const PIECE = 65536;
function save(file) {
	const all = new Uint8Array(x.memory.buffer), f = fs.openSync(`${file}.raw`, "w"), head = Buffer.alloc(44); head.write(sha(code), 0, 32, "hex"); head.writeUIntLE(all.length, 32, 6); fs.writeSync(f, head);
	for (let at = 0; at < all.length; at += PIECE) { const p = Buffer.from(all.buffer, at, PIECE); if (p.every((b) => b === 0)) continue; const n = Buffer.alloc(8); n.writeUIntLE(at, 0, 6); fs.writeSync(f, n); fs.writeSync(f, p); }
	fs.closeSync(f); const z = spawnSync("zstd", ["-q", "-f", "-3", "--long=30", "-T0", "--rm", `${file}.raw`, "-o", `${file}.part`], { stdio: "inherit" }); if (z.status) throw new Error("zstd failed");
	fs.renameSync(`${file}.part`, file); console.log(`saved at ${(Number(x.vtime()) / 1e9).toFixed(1)} s of its time: ${(fs.statSync(file).size / 1e6).toFixed(0)} MB`);
}
function load(file) {
	const z = spawnSync("zstd", ["-q", "-f", "-d", "--long=30", file, "-o", `${file}.raw`], { stdio: "inherit" }); if (z.status) throw new Error("zstd failed");
	const f = fs.openSync(`${file}.raw`, "r"), head = Buffer.alloc(44), n = Buffer.alloc(8); fs.readSync(f, head);
	if (head.toString("hex", 0, 32) !== sha(code)) throw new Error("this was saved by another module");
	x.memory.grow((head.readUIntLE(32, 6) - x.memory.buffer.byteLength) / PIECE);
	while (fs.readSync(f, n) === 8) fs.readSync(f, bytes(n.readUIntLE(0, 6), PIECE));
	fs.closeSync(f); fs.unlinkSync(`${file}.raw`);
}
if (FROM) load(FROM); else {
	["Image", "machine.dtb", "disk.img"].forEach((n, i) => { const f = `${image}/${n}`, len = fs.statSync(f).size, p = x.input_buffer(i, len), d = fs.openSync(f, "r"); let at = 0; while (at < len) at += fs.readSync(d, bytes(p + at, Math.min(len - at, 1 << 28))); fs.closeSync(d); });
	x.boot(RAM, BigInt(seed)); const i = fs.readFileSync(`${image}/initrd`); bytes(x.ram_ptr() + ((RAM - 0x20_0000 - i.length) & ~4095), i.length).set(i); // just below the device tree
	if (bytes(x.disk_ptr() + x.disk_len() - (4 << 20), 4 << 20).some((b) => b)) throw new Error("the end of the disk, where the result goes, isn't empty");
}
let shown = 0, t0 = performance.now(), saved = t0; const i0 = Number(x.icount());
const print = () => { const c = bytes(x.console_ptr(), x.console_len()); process.stdout.write(c.slice(shown)); shown = c.length; };
let told = t0;
let off = false; while (!off && !(Number(x.vtime()) / 1e9 >= Number(STOP ?? Infinity))) {
	off = x.run(x.vtime() + 100_000_000n) === 1; print();
	if (performance.now() - told > 60e3) { told = performance.now(); console.error(`  … ${(Number(x.icount()) / 1e9).toFixed(1)} G instructions, ${((told - t0) / 60e3).toFixed(0)} min`); }
	if (SAVE && !off && performance.now() - saved > every) { save(SAVE); saved = performance.now(); }
}
if (SAVE && !off) save(SAVE);
const s = (performance.now() - t0) / 1e3, why = off ? Buffer.from(bytes(x.why_ptr(), x.why_len())).toString() : "stopped here";
console.log(`\n${why}: ${x.icount()} instructions, ${(Number(x.vtime()) / 1e9).toFixed(1)} s of its time, path ${BigInt.asUintN(64, x.path()).toString(16)}, memory ${sha(bytes(x.ram_ptr(), x.ram_len())).slice(0, 16)}; here ${s.toFixed(0)} s, ${((Number(x.icount()) - i0) / 1e6 / s).toFixed(0)} M instructions/s`);
if (off) {
	const n = x.disk_len(), p = x.disk_ptr(), at = p + n - (4 << 20), head = Buffer.from(bytes(at, 32)).toString("latin1").match(/^result (\d+)\n/);
	if (!head) { console.log("no result on the disk"); process.exit(1); }
	const got = Buffer.from(bytes(at + 4096, Number(head[1]))); fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(`${out}/machine.wasm`, got);
	console.log(`built inside: ${got.length} bytes, ${sha(got)}\nrunning in:   ${code.length} bytes, ${sha(code)}\n${got.equals(code) ? "THE SAME, byte for byte" : "another module than the one that it ran in"}`);
}

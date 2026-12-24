// SPDX-License-Identifier: MIT
// The provider tests in our machine, beside what QEMU printed for the same image.   sh run.sh WORK 240 > qemu.txt, then: node ours.mjs WORK qemu.txt
import fs from "node:fs"; const [, , work, printed, seed = 1, mib = 512] = process.argv;
const { exports: x } = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(`${work}/machine.wasm`))), b = fs.readFileSync(`${work}/dtrace/boot.img`);
for (let i = 0; i < 5; i++) { const n = i ? 0 : b.length, p = x.input_buffer(i, n); if (n) new Uint8Array(x.memory.buffer, p, n).set(b); }
x.boot(mib << 20, BigInt(seed)); let t = 0; while (x.run(BigInt(t += 5e7)) !== 1) if (t > 3e11) throw new Error("300 virtual seconds");
const text = Buffer.from(x.memory.buffer, x.console_ptr(), x.console_len()).toString("latin1"); if (process.env.OUT) fs.writeFileSync(process.env.OUT, text);
// One list of lines for each test, without the notices that the kernel prints between them.
const load = (s) => { const all = new Map(); let now; for (let l of s.replace(/\r/g, "").split("\n")) { l = l.replace(/(NOTICE|WARNING): hsfs_putpage.*/, "").trimEnd(); if (l.startsWith("==== end ")) now = undefined; else if (l.startsWith("==== ")) all.set(l.split(" ")[1], now = []); else if (l) now?.push(l); } return all; };
const qemu = load(fs.readFileSync(printed, "latin1")), ours = load(text), plain = (l) => l.replace(/0x[0-9a-f]{12,}|\b\d{6,}\b/g, "N");
for (const [name, a] of qemu) { const o = ours.get(name) ?? [], left = [...o.map(plain)], miss = a.map(plain).filter((l) => { const i = left.indexOf(l); if (i >= 0) left.splice(i, 1); return i < 0; }); if (process.env.SHOW === name) console.log(miss, left); console.log(`${name.padEnd(16)} ${miss.length + left.length === 0 ? "the same" : `${a.length - miss.length} of ${a.length} lines the same, ${left.length} others`}`); }
console.log(`${[...text.matchAll(/^==== end (\S+)/gm)].filter((e) => qemu.has(e[1])).length} of ${qemu.size} tests ran to their end, ${(t / 1e9).toFixed(0)} virtual seconds`);

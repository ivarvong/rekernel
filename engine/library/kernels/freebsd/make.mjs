// SPDX-License-Identifier: MIT
// FreeBSD makes a disk, in the machine:   node make.mjs KERNEL DTB ROOT.iso newdisk|newdata MiB OUT
import fs from "node:fs"; import { Machine, pack } from "./machine.mjs";
const [kernel, dtb, iso, what, size, out] = process.argv.slice(2);
const m = new Machine({ kernel: fs.readFileSync(kernel), dtb: fs.readFileSync(dtb), disk: size * 2 ** 20, md: fs.readFileSync(iso), ram: 384 << 20, env: ["vfs.root.mountfrom=cd9660:/dev/md0", `rekernel.make=${what}`] });
const t = performance.now(); m.run(1e12); const said = m.console.replace(/\r/g, "");
if (process.env.SHOW) console.log(said);
if (!said.includes("the disk is made")) throw new Error(`${said.slice(-3000)}\n${m.why}`);
if (out.endsWith(".pages")) { const p = pack(m.disk); fs.writeFileSync(out, p); console.log(`${out}: ${p.readUInt32LE(0)} pages`); } else fs.writeFileSync(out, m.disk);
console.log(said.match(/\d+ files, .*fragmentation\)/)?.[0], `${((performance.now() - t) / 1000).toFixed(1)} s, ${(m.time / 1e9).toFixed(1)} s in the machine`);

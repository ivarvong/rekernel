// SPDX-License-Identifier: MIT
// FreeBSD makes its own root disk, in the machine:   node newdisk.mjs root.iso OUT.img [MiB]
import fs from "node:fs"; import { Machine } from "./host.mjs";
const [iso, out, size = 128] = process.argv.slice(2), dir = process.env.TRIAL ?? "/tmp/w";
const m = Machine.boot(1, { ram: 512 << 20, files: [fs.readFileSync(process.env.KERNEL ?? `${dir}/r145/boot/kernel/kernel`), fs.readFileSync(`${dir}/g.dtb`), Buffer.alloc(size << 20), Buffer.from("vfs.root.mountfrom=cd9660:/dev/md0\0\0"), fs.readFileSync(iso)] });
m.run(1e12); if (!m.console.includes("the disk is made")) throw new Error(m.console.slice(-2000));
fs.writeFileSync(out, new Uint8Array(m.x.memory.buffer, m.x.disk_ptr(), m.x.disk_len())); console.log(m.console.match(/\d+ files, .*fragmentation\)/)[0]);

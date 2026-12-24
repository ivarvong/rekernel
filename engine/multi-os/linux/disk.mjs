// SPDX-License-Identifier: MIT
// node disk.mjs KERNEL [SEED]: Redis and SQLite on an ext4 disk; the same disk in a second machine; then one failed write.
import fs from "node:fs"; import { Machine, dir, image, sha } from "./host.mjs";
const [kernel, seed = 1] = process.argv.slice(2); const img = { ...image(kernel, "disk"), disk: `${dir}/disk.img` };
const disk = (m) => Buffer.from(new Uint8Array(m.x.memory.buffer, m.x.disk_ptr(), m.x.disk_len()));
const go = (name, img, before = () => {}) => { const m = Machine.boot(seed, img); if (!m.until("mark write")) throw new Error(m.console); before(m); m.run(1e13); console.log(`--- ${name}: ${m.why}, ${m.x.disk_requests()} disk requests, disk ${sha(disk(m))}`); console.log(m.console.split(/\r?\n/).filter((l) => l && !/^(up:|3\.|bin|mark)/.test(l)).join("\n")); return m; };
const writes = (m) => [...Array(m.x.log_len()).keys()].map((i) => [0, 1, 2, 3, 4].map((k) => Number(m.x.log_at(i, k))));
const first = go("first", img); const bytes = disk(first); fs.writeFileSync(`${dir}/disk2.img`, bytes); let n;
go("the same disk in another machine", { ...img, disk: `${dir}/disk2.img` });
const probe = Machine.boot(seed, img); probe.until("mark write"); n = probe.x.log_len(); probe.run(1e13); const w = writes(probe).slice(n).find((e) => e[1] === 1); console.log("the first write after the mark:", w.join(" "));
const f = go("that write fails once", img, (m) => m.x.fail_writes(BigInt(w[2]), 1)); console.log("failed:", writes(f).filter((e) => e[4]).map((e) => e.join(" ")).join("; "));

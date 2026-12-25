// SPDX-License-Identifier: MIT
// Three operating systems on one network: a server on FreeBSD, one client on unmodified Linux and one on rekernel's own Linux. Frames are lost, the
// server's power goes, and it starts again from its disk. Then the whole run is made once more from its recipe, and all three machines end with the same memory, byte for byte.
//
//   node three-kernels.ts kernels/linux kernels/freebsd [seed]      (kernels/README.md says how to make the two folders, examples/build.sh makes the server)
import { readFileSync } from "node:fs";
import { boot, defineWorld, loadKernel, replay } from "rekernel";

const [linux, freebsd] = await Promise.all(process.argv.slice(2, 4).map((folder) => loadKernel(folder)));
if (!linux || !freebsd) throw new Error("node three-kernels.ts LINUX-FOLDER FREEBSD-FOLDER [seed]");
const client = (name: string): string => `i=0; until [ $i = 20 ]; do wget -q -O /dev/null -T 1 --post-data ${name}$i http://db:8080/${name}$i && i=$((i + 1)); done; echo "${name}: 20 writes confirmed"`;
const world = defineWorld({
	machines: {
		db: { kernel: freebsd, files: { "/bin/kv": readFileSync(new URL("kv/kv-freebsd", import.meta.url)) }, run: "kv /data/log", disk: true, env: { SAFE: "1" } },
		web: { kernel: linux, run: client("web") },
		job: { run: client("job"), faults: { interrupt: { every: "5ms", upTo: "2ms" } } },
	},
	network: { latency: "200us", jitter: "100us", loss: 0.02 },
});

const w = await boot({ ...world, seed: process.argv[4] ?? 7 });
for (const m of w.machines) console.log(`${m}: ${(await w.exec(m, "uname -sr")).output.trim()}`);
await w.waitFor((e) => e.type === "call" && e.machine === "db" && e.name === "write" && e.file === "/data/log" && w.events.filter((x) => x.type === "call" && x.machine === "db" && x.name === "write" && x.file === "/data/log").length > 9);
// FreeBSD doesn't have the disk flush its cache for fsync(), so this disk has none: see kernel.differs.
await w.powerCut("db", { mode: "keep" });
let done = 0;
await w.waitFor((e) => e.type === "output" && /confirmed/.test(e.text) && ++done === 2, { for: "60s" });
for (const e of w.events) if (e.type === "output" && /confirmed/.test(e.text)) console.log(`${e.machine} says "${e.text}" after ${(e.t / 1e9).toFixed(3)} s`);
const there = (await w.exec("db", "sort -u /data/log | grep -c .")).output.trim(), lost = w.events.filter((e) => e.type === "frame" && e.fate === "lost").length;
console.log(`on the server's disk: ${there} writes. Lost on the way: ${lost} frames. The power went once.`);

const again = await replay(await w.recipe(), world), [a, b] = [await w.digests(), await again.digests()];
for (const m of w.machines) console.log(`${m}: memory ${a[m]!.mem} after ${a[m]!.icount} instructions, and in the replay ${b[m]!.mem} after ${b[m]!.icount}`);
if ((await w.digest()) !== (await again.digest())) throw new Error("the replay is another run");
console.log(`the same run: ${w.events.length} events both times`);

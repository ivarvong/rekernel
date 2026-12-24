// SPDX-License-Identifier: MIT
// The power goes while a program adds to a file and waits for fdatasync, or fsync, after each piece.   TRIAL=DIR node datasync.mjs [fdatasync|fsync] [TRIES]
import { boot, type } from "../machine/freebsd.mjs"; import { Machine } from "../machine/host.mjs";
const call = process.argv[2] ?? "fdatasync", N = Number(process.argv[3] ?? 6), base = boot(1); if (!base.until("READY")) throw new Error("no boot"); const ready = base.snapshot(); let lost = 0;
for (let k = 1; k <= N; k++) {
	const m = Machine.restore(ready); m.x.reseed(BigInt(k)); type(m, `sh datasync.sh ${call}`); m.until(`ack ${5 * k}\r`); const disk = Buffer.from(new Uint8Array(m.x.memory.buffer, m.x.disk_ptr(), m.x.disk_len()));
	const n = Number([...m.console.matchAll(/^ack (\d+)\r?$/gm)].at(-1)[1]), again = boot(k, "sh datasync.sh look", { disk }); again.run(1e12); const left = Number(again.console.match(/left (\d+)/)?.[1]);
	if (left < n) lost++; console.log(`cut ${k}: ${call} had returned ${n} times, after the reboot ${left} pieces are left${left < n ? "  LOST" : ""}`);
}
console.log(`what ${call} had confirmed is lost in ${lost} of ${N} power cuts`);

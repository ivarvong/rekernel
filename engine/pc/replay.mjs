// SPDX-License-Identifier: MIT
// Does a run repeat? Each seed runs in one go, then in pieces of random length, with another of V8's compilers, and from a snapshot on. Every byte of the module is compared.
//   node replay.mjs [SEEDS] [plant]     plant: the 20th request to a disk takes 1 ns longer in the second run, which has to be noticed
import { execFile } from "node:child_process"; import { promisify } from "node:util"; import { Machine, show } from "./host.mjs"; import { bootDisk, dataDisk, BATCH } from "./dos.mjs"; import { Watch } from "./trace.mjs";
const GO = "VER\r\nDIR A:\\ > DIR.TXT\r\nFOR %%F IN (1 2 3 4 5 6 7 8) DO COPY DIR.TXT COPY%%F.TXT\r\nTIME < NUL\r\nPAUSE\r\nTYPE COPY3.TXT\r\nDEL COPY1.TXT\r\nMD SUB\r\nCOPY *.TXT SUB\r\nDIR /S\r\n", KEYS = "x", END = 9e9;
const start = (seed) => { const m = Machine.boot(seed, { a: bootDisk(BATCH), c: dataDisk({ "GO.BAT": Buffer.from(GO) }) }); m.run(2.5e9); m.type(KEYS); return m; };
function go(seed, how) {
	const m = start(seed); if (how === "plant") m.x.plant(m.x.requests() + 20n); let r = seed * 7919 + 13;
	if (how === "watched") new Watch(m, [0x10, 0x13, 0x16, 0x21, 0x2f, "in", "ports", "irq", "faults"]);
	if (how === "pieces") for (let t = 2.5e9; t < END; ) { r = (r * 1103515245 + 12345) & 0x7fffffff; t += r % 40e6; m.run(Math.min(t, END)); } else if (how === "snapshot") { m.run(3e9 + seed * 1e7); const c = Machine.restore(m.snapshot()); m.run(END); c.run(END); const s = c.state(); return show(m.state()) === show(s) ? s : "a copy went another way"; } else m.run(END);
	return m.state();
}
if (process.argv[2] === "one") { console.log(show(go(Number(process.argv[3]), process.argv[4]))); process.exit(); }
const n = Number(process.argv[2] ?? 6), plant = process.argv[3] === "plant"; let same = 0; const ends = new Set();
for (let s = 1; s <= n; s++) {
	const child = async (how, ...flags) => (await promisify(execFile)(process.execPath, [...flags, import.meta.filename, "one", String(s), how])).stdout.trim();
	if (plant) { const [a, b] = await Promise.all([child("whole"), child("plant")]); if (a !== b) same++; console.log(`seed ${s}: ${a !== b ? "noticed" : "NOT NOTICED"}`); continue; }
	const [a, ...others] = await Promise.all([child("whole"), child("pieces"), child("whole", "--liftoff-only"), child("pieces", "--no-liftoff"), child("snapshot"), child("watched")]); ends.add(a); const strip = (t) => { const o = JSON.parse(t); delete o.memory; return show(o); }, r = { pieces: others[0] === a, liftoff: others[1] === a, turbofan: others[2] === a, snapshot: others[3] === a, watched: strip(others[4]) === strip(a) }; const ok = Object.values(r).every(Boolean); same += ok; console.log(`seed ${s}: ${ok ? "the same" : "DIFFERENT " + show(r)}  ${a}`);
}
console.log(plant ? `${same} of ${n} noticed` : `${same} of ${n} the same each time, ${ends.size} different ends`); process.exit(same === n ? 0 : 1);

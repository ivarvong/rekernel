// SPDX-License-Identifier: MIT
// Whole programs on this machine and in QEMU: every file that they write is compared, byte by byte.
//   WATCOM=... node whole.mjs [fpmath|fpenv|graph|...]     Needs qemu-system-i386, nasm and Open Watcom.
import { execFileSync } from "node:child_process"; import fs from "node:fs"; import path from "node:path"; import { run, bootDisk, dataDisk, BATCH } from "../dos.mjs"; import { qemu } from "./qemu.mjs";
const here = path.join(import.meta.dirname, "dos"), W = "/tmp/pc/dos"; fs.mkdirSync(W, { recursive: true }); const env = { ...process.env, INCLUDE: `${process.env.WATCOM}/h`, PATH: `${process.env.WATCOM}/binl64:${process.env.PATH}` };
const c = (n, out, ...flags) => { execFileSync("wcl", ["-zq", "-bt=dos", "-ml", "-ox", ...flags, `-fe=${W}/${out}.exe`, `-fo=${W}/${out}.o`, path.join(here, `${n}.c`)], { env, cwd: W, stdio: ["ignore", "ignore", "inherit"] }); return fs.readFileSync(`${W}/${out}.exe`); }, asm = (n) => { execFileSync("nasm", ["-f", "bin", "-o", `${W}/${n}.com`, path.join(here, `${n}.asm`)]); return fs.readFileSync(`${W}/${n}.com`); };
const crlf = (s) => Buffer.from(s.replaceAll("\n", "\r\n"));
export const TESTS = {
	fpmath: () => ({ "FPMATH.EXE": c("fpmath", "fpmath", "-fpi87", "-0"), "GO.BAT": crlf("FPMATH\n") }), "fpmath, emulator calls": () => ({ "FPMATH.EXE": c("fpmath", "fpemu", "-fpi", "-0"), "GO.BAT": crlf("FPMATH\n") }), "fpmath, no coprocessor used": () => ({ "FPMATH.EXE": c("fpmath", "fpc", "-fpc", "-0"), "GO.BAT": crlf("FPMATH\n") }),
	fpenv: () => ({ "FPENV.COM": asm("fpenv"), "GO.BAT": crlf("FPENV\n") }), graph: () => ({ "GRAPH.EXE": c("graph", "graph", "-0"), "GO.BAT": crlf("GRAPH\n") }),
	shell: () => ({ "GO.BAT": crlf("FOR %%F IN (1 2 3 4 5 6 7 8 9) DO ECHO file %%F > F%%F.TXT\nMD A\nMD A\\B\nCOPY *.TXT A\\B\nCOPY A\\B\\F1.TXT + A\\B\\F2.TXT BOTH.TXT /B\nREN F3.TXT G3.DAT\nDEL F4.TXT\nCD A\nDIR /S /B C:\\ > C:\\LIST.TXT\nSET > C:\\SET.TXT\nCD ..\nIF EXIST F4.TXT ECHO no > BAD.TXT\nTYPE LIST.TXT | FIND /N \"F\" > C:\\FOUND.TXT\nMOVE G3.DAT A\nVOL > VOL.TXT\nTRUENAME F1.TXT > TRUE.TXT\nCOPY C:\\F*.TXT NUL > SAID.TXT\nATTRIB +R F5.TXT\nDATE /D > DATE.TXT\n") }),
};
if (process.argv[1] && import.meta.filename === fs.realpathSync(process.argv[1])) {
	const only = process.argv[2]; let bad = 0;
	await Promise.all(Object.entries(TESTS).filter(([n]) => !only || n.startsWith(only)).map(async ([n, make]) => {
		const files = make(), a = run(files, { limit: 600 }), q = await qemu(bootDisk(BATCH), dataDisk(files), { limit: 300 }), names = [...new Set([...Object.keys(a.files), ...Object.keys(q.files)])].filter((x) => !files[x]); let diff = names.filter((x) => !a.files[x] || !q.files[x] || !a.files[x].equals(q.files[x]));
		const bytes = names.reduce((t, x) => t + (a.files[x]?.length ?? 0), 0), ok = a.finished && q.code === 1 && names.length && !diff.length; bad += !ok; console.log(`${n}: ${ok ? "the same" : "DIFFERENT"}, ${names.length} files, ${bytes} bytes, ${Math.round(Number(a.machine.x.icount()) / 1e5) / 10} M instructions${a.finished ? "" : `, ${a.why}`}${q.code === 1 ? "" : `, QEMU ${q.code} ${q.err}`}`);
		for (const x of diff) { const u = a.files[x], v = q.files[x]; if (!u || !v) { console.log(`  ${x}: only ${u ? "here" : "in QEMU"}`); continue; } let k = 0, l = 0; for (let i = 0; i < Math.max(u.length, v.length); i++) if (u[i] !== v[i]) { if (l < 6) { console.log(`  ${x} at ${i}: ${u[i]?.toString(16)} not ${v[i]?.toString(16)}`); l++; } k++; } console.log(`  ${x}: ${k} bytes differ of ${u.length} and ${v.length}`); fs.writeFileSync(`${W}/${x}.ours`, u); fs.writeFileSync(`${W}/${x}.qemu`, v); }
	})); process.exit(bad ? 1 : 0);
}

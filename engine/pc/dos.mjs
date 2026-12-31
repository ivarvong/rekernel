// SPDX-License-Identifier: MIT
// Runs a DOS program and gives back its screen, its files and a trace.
//   node dos.mjs DIR [--seed 1] [--keys 'text{enter}'] [--limit 60] [--trace FILE] [--watch irq,ports] [--screen FILE.png] [--no-fpu] [--clock 1990-06-01T09:00:00]
// DIR is drive C:. DIR/GO.BAT is run. Files that it made or changed are in DIR afterwards, and the screen goes to stdout.
import fs from "node:fs"; import path from "node:path"; import { Machine, dir as pc } from "./host.mjs"; import { Fat, floppy, hard } from "./fat.mjs"; import { Watch } from "./trace.mjs";

// MOV DX,501h; MOV AL,0; OUT DX,AL; and stay there: turns the machine off. QEMU's isa-debug-exit listens at the same port.
export const OFF = Buffer.from([0xba, 1, 5, 0xb0, 0, 0xee, 0xeb, 0xfe]);
/** A diskette that boots FreeDOS and then runs `batch`: FreeDOS's boot sector, kernel and shell as they are, with our CONFIG.SYS and AUTOEXEC.BAT. */
export function bootDisk(batch, { config = "SWITCHES=/N/F\r\nFILES=40\r\nBUFFERS=20\r\nLASTDRIVE=Z\r\nSHELL=A:\\COMMAND.COM A:\\ /E:1024 /P=A:\\AUTOEXEC.BAT\r\n", files = {} } = {}) {
	const b = floppy(), f = new Fat(b), s = fs.readFileSync(path.join(pc, "fat12.bin")); b.set(s.subarray(0, 11), 0); b.set(s.subarray(62), 62);
	f.write("KERNEL.SYS", fs.readFileSync(path.join(pc, "kernel.sys")), 7); f.write("COMMAND.COM", fs.readFileSync(path.join(pc, "command.com"))); f.write("FDCONFIG.SYS", Buffer.from(config)); f.write("AUTOEXEC.BAT", Buffer.from(batch)); f.write("OFF.COM", OFF); for (const [n, d] of Object.entries(files)) f.write(n, d); return b;
}
/** The same with MS-DOS 4.00 from a folder with BOOT.BIN, IO.SYS, MSDOS.SYS and COMMAND.COM, which check/msdos.mjs makes. */
export function msdosDisk(folder, batch, { config = "FILES=40\r\nBUFFERS=20\r\nLASTDRIVE=Z\r\nSHELL=A:\\COMMAND.COM A:\\ /E:1024 /P\r\n", files = {} } = {}) {
	const b = floppy(), f = new Fat(b), get = (n) => fs.readFileSync(path.join(folder, n)), s = get("BOOT.BIN"); b.set(s.subarray(0, 11), 0); b.set(s.subarray(62), 62); f.write("IO.SYS", get("IO.SYS"), 7); f.write("MSDOS.SYS", get("MSDOS.SYS"), 7);
	f.write("COMMAND.COM", get("COMMAND.COM")); f.write("CONFIG.SYS", Buffer.from(config)); f.write("AUTOEXEC.BAT", Buffer.from(batch)); f.write("OFF.COM", OFF); for (const [n, d] of Object.entries(files)) f.write(n, d); return b;
}
/** A hard disk with these files: { "NAME.EXT": bytes }. */
export function dataDisk(files, mb) { const b = hard(mb), f = new Fat(b); for (const [n, d] of Object.entries(files)) f.write(n, d); return b; }
export const BATCH = "@ECHO OFF\r\nPROMPT $P$G\r\nPATH A:\\;C:\\\r\nC:\r\nCALL GO.BAT\r\nA:\\OFF.COM\r\n";

/**
 * files: drive C:, with GO.BAT. msdos: a folder with MS-DOS 4.00, to boot that in place of FreeDOS. keys: typed as soon as something waits for a key, a piece each time if it is a list.
 * Gives back { text, png, files, changed, trace, printer, why, machine }.
 */
export function run(files, { seed = 1, keys = [], limit = 60, watch, cap, fpu, clock, ns, mb, batch = BATCH, msdos, each } = {}) {
	const c = dataDisk(files, mb), m = Machine.boot(seed, { a: msdos ? msdosDisk(msdos, batch) : bootDisk(batch), c, fpu, clock, ns }), w = watch && new Watch(m, watch === true ? undefined : watch, cap), trace = [], end = m.time + limit * 1e9; let left = [keys].flat();
	let stopped = false; while (!stopped && m.time < end) { stopped = m.run(m.time + 2e6); if (left.length && m.x.keys_left() === 0 && m.x.starved() >= 200) { m.type(left[0]); left = left.slice(1); } if (w) for (const l of w.lines()) trace.push(l); each?.(m); }
	if (w) trace.push(...w.lines(true));
	const out = Object.fromEntries(new Fat(m.disk(2)).files()), changed = Object.fromEntries(Object.entries(out).filter(([n, d]) => !files[n] || Buffer.compare(d, files[n])));
	return { text: m.text, png: m.png, files: out, changed, trace, printer: m.printer, why: m.why || "the time was up", finished: m.why.startsWith("switched off"), machine: m };
}
export function readDir(d) { const files = {}, walk = (p, q) => { for (const e of fs.readdirSync(p, { withFileTypes: true })) if (e.isDirectory()) walk(path.join(p, e.name), `${q}${e.name.toUpperCase()}/`); else if (e.isFile()) files[q + e.name.toUpperCase()] = fs.readFileSync(path.join(p, e.name)); }; walk(d, ""); return files; }

if (process.argv[1] && import.meta.filename === fs.realpathSync(process.argv[1])) {
	const a = process.argv.slice(2), o = (n, d) => { const i = a.indexOf(`--${n}`); return i < 0 ? d : a[i + 1]; }, dir = a[0]; if (!dir || dir.startsWith("--")) { console.error("node dos.mjs DIR [--seed N] [--keys TEXT] [--limit S] [--trace FILE] [--watch irq,ports,in,faults] [--screen FILE] [--clock TIME] [--no-fpu] [--msdos FOLDER]"); process.exit(2); }
	const extra = o("watch"), watch = o("trace") ? [0x10, 0x13, 0x15, 0x16, 0x17, 0x1a, 0x20, 0x21, 0x25, 0x26, 0x27, 0x2f, ...(extra ? extra.split(",") : [])] : undefined, had = new Set(fs.readdirSync(dir));
	const r = run(readDir(dir), { seed: Number(o("seed", 1)), keys: o("keys") ? [o("keys")] : [], limit: Number(o("limit", 60)), watch, clock: o("clock"), msdos: o("msdos"), fpu: !a.includes("--no-fpu") });
	for (const [n, d] of Object.entries(r.changed)) { const p = path.join(dir, n), old = [...had].find((x) => x.toUpperCase() === n); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(old ? path.join(dir, old) : p, d); }
	if (r.text) console.log(r.text.join("\n").trimEnd()); if (o("screen")) fs.writeFileSync(o("screen"), r.png); if (o("trace")) fs.writeFileSync(o("trace"), r.trace.join("\n") + "\n"); if (!r.finished) { console.error(`GO.BAT didn't finish: ${r.why}`); process.exit(1); }
}

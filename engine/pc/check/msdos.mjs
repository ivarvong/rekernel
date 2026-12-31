// SPDX-License-Identifier: MIT
// Microsoft's MS-DOS 4.00 source with the assembler, compiler and linker that lie beside it (github.com/microsoft/MS-DOS, MIT), as a disk to build it on.
// Git holds the text with bare line feeds. The tools of 1988 want CR LF, so that is put back. Three files were damaged on their way to GitHub:
// some line drawing characters became UTF-8 rubbish, which makes lines too long. They become # here. Nothing else changes.
import fs from "node:fs"; import path from "node:path"; import { execFileSync } from "node:child_process";
const DAMAGED = /(MAPPER\/GETMSG\.ASM|SELECT\/SELECT2\.ASM|SELECT\/USA\.INF)$/;
export function sources(repo) {
	const text = new Set(execFileSync("git", ["-C", repo, "ls-files", "--eol", "v4.0/src"], { encoding: "latin1", maxBuffer: 1 << 26 }).split("\n").filter((l) => l.startsWith("i/lf")).map((l) => l.split("\t")[1])), files = {};
	for (const f of execFileSync("git", ["-C", repo, "ls-files", "v4.0/src"], { encoding: "latin1", maxBuffer: 1 << 26 }).split("\n").filter(Boolean)) { let b = fs.readFileSync(path.join(repo, f)); if (text.has(f)) b = Buffer.from(b.toString("latin1").replace(/\r?\n/g, "\r\n"), "latin1"); if (DAMAGED.test(f)) b = Buffer.from(b.toString("latin1").replace(/\xef\xbf\xbd|\xc4\xbf|\xc4\xb4/g, "#"), "latin1"); files[f.slice(5).toUpperCase()] = b; }
	return files;
}
export const ENV = "SET COUNTRY=USA-MS\r\nSET LIB=C:\\SRC\\TOOLS\\BLD\\LIB\r\nSET INIT=C:\\SRC\\TOOLS\r\nSET INCLUDE=C:\\SRC\\TOOLS\\BLD\\INC\r\nPATH C:\\SRC\\TOOLS;A:\\\r\n";

// node msdos.mjs REPO OUT [here|qemu]: builds all of it, on this machine or in QEMU, and puts every file that was made into OUT/here or OUT/qemu. `here` first: QEMU builds folder by folder with its results.
// node msdos.mjs compare OUT: compares the two. node msdos.mjs boot OUT: boots the MS-DOS that was made, here and in QEMU, and compares what its commands write.
// The makefiles call each other, and three NMAKEs, a shell and MASM don't fit into what this kernel leaves. So each folder is made on its own, in the order of the makefiles.
const cds = (repo, p) => fs.readFileSync(path.join(repo, "v4.0/src", p, "MAKEFILE"), "latin1").split("\n").filter((l) => /^\s+cd /.test(l)).map((l) => l.trim().slice(3).replace("..\\", "").toUpperCase()).filter((d) => d !== "..");
const folders = (repo) => cds(repo, "").flatMap((d) => (d === "CMD" || d === "DEV" ? cds(repo, d).map((x) => `${d}\\${x}`) : [d]));
const build = (list) => list.map((d) => `CD \\SRC\\${d}\r\nECHO ** ${d} >> C:\\M.LOG\r\nNMAKE >> C:\\M.LOG\r\nIF ERRORLEVEL 1 ECHO ** FAILED ${d} >> C:\\M.LOG\r\n`).join("");
function list(d, q = "") { return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(path.join(d, e.name), `${q}${e.name}/`) : [q + e.name])); }
if (process.argv[1] && import.meta.filename === fs.realpathSync(process.argv[1])) {
	const [repo, out, where = "here"] = process.argv.slice(2);
	if (repo === "compare") {
		const a = list(`${out}/here`).filter((n) => n !== "M.LOG"), b = new Set(list(`${out}/qemu`)), both = a.filter((n) => b.has(n)), bad = both.filter((n) => !fs.readFileSync(`${out}/here/${n}`).equals(fs.readFileSync(`${out}/qemu/${n}`)));
		console.log(`${both.length} files made in both, ${bad.length} differ: ${bad.join(" ")}`); console.log(`only here: ${a.filter((n) => !b.has(n)).join(" ") || "none"}\nonly in QEMU: ${[...b].filter((n) => !a.includes(n)).join(" ") || "none"}`); process.exit(bad.length || both.length !== a.length || both.length !== b.size ? 1 : 0);
	}
	if (repo === "boot") {
		const { dataDisk, msdosDisk } = await import("../dos.mjs"), { Fat } = await import("../fat.mjs"), { Machine } = await import("../host.mjs"), { qemu } = await import("./qemu.mjs"), made = (n) => fs.readFileSync(`${out}/here/SRC/${n}`), dos = `${out}/msdos`;
		fs.mkdirSync(dos, { recursive: true }); fs.writeFileSync(`${dos}/BOOT.BIN`, made("BOOT/MSBOOT.BIN").subarray(0x7c00, 0x7e00)); for (const [d, n] of [["BIOS", "IO.SYS"], ["DOS", "MSDOS.SYS"], ["CMD/COMMAND", "COMMAND.COM"]]) fs.writeFileSync(`${dos}/${n}`, made(`${d}/${n}`));
		const a = msdosDisk(dos, "@ECHO OFF\r\nC:\r\nVER > VER.TXT\r\nDIR A:\\ | A:SORT > SORTED.TXT\r\nA:MEM > MEM.TXT\r\nECHO N | A:CHKDSK C: > CHK.TXT\r\nVER\r\nA:CHKDSK C:\r\nA:OFF\r\n", { files: { "CHKDSK.COM": made("CMD/CHKDSK/CHKDSK.COM"), "MEM.EXE": made("CMD/MEM/MEM.EXE"), "SORT.EXE": made("CMD/SORT/SORT.EXE") } });
		const c = dataDisk({ "X.TXT": Buffer.from("x") }), m = Machine.boot(1, { a, c }); m.run(60e9); const q = await qemu(a, c, { limit: 60 }), mine = Object.fromEntries(new Fat(Buffer.from(m.disk(2))).files()); console.log(m.text.join("\n").trimEnd()); fs.writeFileSync(`${out}/msdos.png`, m.png);
		for (const k of new Set([...Object.keys(mine), ...Object.keys(q.files)])) console.log(`${k}: ${mine[k] && q.files[k]?.equals(mine[k]) ? "the same" : `DIFFERENT, lines of ours and QEMU's: ${JSON.stringify([mine[k], q.files[k]].map((b) => b?.toString("latin1").split("\r\n")).map((v, i, [x, y]) => v?.filter((l, n) => x?.[n] !== y?.[n])))}`}`); process.exit();
	}
	const { run, bootDisk, dataDisk, BATCH } = await import("../dos.mjs"), files = sources(repo), t = Date.now(); files["GO.BAT"] = Buffer.from(`@ECHO OFF\r\n${ENV}${build(folders(repo))}`); let made, end;
	if (where === "qemu") { // three folders at a time, each with what this machine made of the others
		const { qemu } = await import("./qemu.mjs"), all = { ...files }, todo = folders(repo), codes = []; made = {}; for (const n of list(`${out}/here`)) all[n] = fs.readFileSync(`${out}/here/${n}`);
		await Promise.all([0, 1, 2].map(async () => { for (let d; (d = todo.shift()); ) {
			const own = d === "DOS" ? ["SRC/DOS/", "SRC/INC/"] : [`SRC/${d.replace("\\", "/")}/`], c = {}; for (const [n, b] of Object.entries(all)) if (files[n]) c[n] = files[n]; else if (!own.some((x) => n.startsWith(x)) && n !== "M.LOG") c[n] = b; c["GO.BAT"] = Buffer.from(`@ECHO OFF\r\n${ENV}${build([d])}`);
			const r = await qemu(bootDisk(BATCH), dataDisk(c, 100), { limit: 1800, slow: false, single: true }); codes.push(r.code); let k = 0; for (const [n, b] of Object.entries(r.files)) if (!c[n]?.equals(b) && n !== "M.LOG") { made[n] = b; k++; } console.log(`${d}: ${k} files, QEMU ${r.code} ${r.err}`);
		} })); end = `QEMU ${codes.every((c) => c === 1) ? "finished every folder" : codes}`; }
	else { let last = 0; const r = run(files, { limit: 40000, mb: 100, each: (m) => { if (Date.now() - last > 20000) { last = Date.now(); console.log(`${Math.round((last - t) / 1000)} s, ${m.time / 1e9 | 0} s in the machine`); } } }); made = r.files; end = `${r.why}, ${r.machine.x.icount()} instructions, ${r.machine.time / 1e9} s in the machine`; }
	let n = 0; for (const [k, d] of Object.entries(made)) if (!files[k]?.equals(d)) { const p = path.join(out, where, k); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, d); n++; }
	console.log(`${end}, ${n} files made, ${(Date.now() - t) / 1000} s`);
}

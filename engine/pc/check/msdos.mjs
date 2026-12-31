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
export const ENV = "SET COUNTRY=USA-MS\r\nSET LIB=C:\\SRC\\TOOLS\\LIB\r\nSET INIT=C:\\SRC\\TOOLS\r\nSET INCLUDE=C:\\SRC\\TOOLS\\INC\r\nPATH C:\\SRC\\TOOLS;A:\\\r\n";

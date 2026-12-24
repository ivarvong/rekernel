// SPDX-License-Identifier: MIT
// parts.ts <kernel.wasm>: the parts of a kernel, each beside the one of the tested build. Tells a wrong step apart from a wrong compiler.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const b = readFileSync(process.argv[2]!), sha = (x: Uint8Array): string => createHash("sha256").update(x).digest("hex").slice(0, 16);
// Section of the WebAssembly file: what it holds, its SHA-256 (the first 16 digits) in 634cd676..., and the step of README.md that makes it.
const TESTED: Record<string, [holds: string, sha: string, step: number]> = {
	"1": ["types of functions", "e7db34212d29bf25", 5], "2": ["imports", "7fd56e8011fd51e1", 5], "3": ["list of functions", "b9d93e88bd1a494f", 5], "4": ["table", "d346cc0370a505a6", 5],
	"6": ["globals", "130d969baeb9f334", 5], "7": ["exports", "07a040df7d6199b1", 5], "8": ["start", "74cd9ef9c7e15f57", 5], "9": ["table's entries", "78f1fdf5dd26a0d5", 5], "12": ["count of data", "09fc96082d34c2df", 5],
	"10": ["code: Linux and the emulator", "2bee434706e38184", 5], "11": ["data: tables, texts, the banner", "343c8a734735dbe9", 5], name: ["names of functions", "09831e9cfb03095e", 5], producers: ["names of compilers", "33993a55b2dad58d", 5], target_features: ["features of WebAssembly", "67b6539a1dadbfa0", 5],
	"unkernel.initrd": ["the first file system", "4771bb8bb48e4c6c", 8], "unkernel.cmdline": ["Linux's command line", "e65e20df9ba0cf71", 8], "unkernel.datadisk": ["an empty disk", "aea8c5183ac59fc5", 6],
};
let p = 8;
const leb = (): number => { let r = 0, s = 0, c; do { c = b[p++]!; r |= (c & 127) << s; s += 7; } while (c & 128); return r >>> 0; };
while (p < b.length) {
	const id = b[p++]!, n = leb(), end = p + n;
	let name = String(id);
	if (id === 0) { const l = leb(); name = b.toString("utf8", p, p + l); p += l; }
	const part = b.subarray(p, end), [holds, want, step] = TESTED[name] ?? ["not in the tested build", "", 0], got = sha(part);
	console.log(`${got === want ? "same  " : "OTHER "} ${String(part.length).padStart(9)} bytes  ${got}  ${holds}${got === want ? "" : `  (tested: ${want || "none"}, step ${step})`}`);
	p = end;
}
console.log(`\n${b.toString("latin1").match(/Linux version \d[^\0\n]*/)?.[0] ?? "no banner"}`);

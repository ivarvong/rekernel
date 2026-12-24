// SPDX-License-Identifier: MIT
// Is there a rule in src/calls.ts for every pointer that a system call takes? The pointers are those that Linux declares in
// include/linux/syscalls.h: a new rule can't be forgotten for a call that has a name here.
//   pointers.ts               checks the table against the list below
//   pointers.ts from=<linux>  makes the list from a kernel tree and compares it with the one below
//   verbose                   also names the pointers that the kernel could write through and the table says it only reads
import { existsSync, readFileSync } from "node:fs";
import { SPEC } from "../src/calls.ts";
import { arg } from "../bin/run.ts";

// number:argument, "c" if const. From Linux 7.3.4.
const LIST = `
5:0c,1c,2c 6:0c,1c,2c 7:1c,2c 8:0c,1c,2 9:0c,1c,2 10:1c,2 11:0c,1 12:0c,1 13:1 14:0c,1c 15:0c,1c 16:1c 17:0 21:3 22:1,4c 27:1c 33:1c 34:1c 35:1c 36:0c,2c 37:1c,3c 38:1c,3c 39:0
40:0,1,2,4 43:0c,1 44:1 45:0c 48:1c 49:0c 51:0c 53:1c 54:1c 56:1c 59:0 61:1 63:1 64:1c 65:1c 66:1c 67:1 68:1c 69:1c 70:1c 71:2 72:1,2,3,4,5 73:0,2,3c 74:1 75:1c 76:1,3 78:1c,2
79:1c,2 80:1 86:2c,3 87:1 88:1c,2 95:2,4 96:0 98:0,3c,4 99:0 100:1,2 101:0,1 102:1 103:1,2 107:1,2 108:1 110:2c,3 112:1c 113:1 114:1 115:2c,3 116:1 118:1 119:2 121:1 122:2 123:2
132:0c,1 133:0 134:1c,2 135:1,2 136:0 137:0c,1,2c 138:2 142:3 148:0,1,2 150:0,1,2 153:0 158:1 159:1 160:0 161:0 162:0 163:1 164:1 165:1 168:0,1,2 169:0,1 179:0 199:3 200:1 202:1,2
203:1 204:1,2 205:1,2 206:1,4 207:1,4,5 208:3 209:3,4 211:1 212:1 220:2,4 221:0c,1c,2c 232:2 242:1,2 260:1,3 261:2c,3 276:1c,3c 277:2 278:0 279:0c 281:1c,2c,3c 285:1,3 286:1c
287:1c 291:1c,4 293:0 424:2 435:0 437:1c,2 439:1c 441:1,3c,4c 452:1c`;
/** Names that the kernel's functions have and ours don't. */
const OTHER: Record<string, string> = { fstat: "newfstat", uname: "newuname", sendfile: "sendfile64", umount2: "umount", fadvise64: "fadvise64_64" };
/** Pointers without a rule, and why that loses nothing, or where README.md says so. */
const NONE: Record<string, string> = {
	"96:0": "the thread's own number, put there when it ends", "98:0": "a word of memory: the result says what became of it", "98:4": "the same", "220:4": "the child's number, put into the child's memory", "99:0": "read when the thread ends", "168:2": "not used since Linux 2.6.24",
	"293:0": "written all the time, not by a call",
};
const IN = "iSbvVmpPtaneukc", OUT = "oOsbVMleyjNqc";
let fail = 0, n = 0;
if (arg("from")) {
	const f = `${arg("from")}/include/linux/syscalls.h`;
	if (!existsSync(f)) { console.error(`NOT CHECKED: no ${f}`); process.exit(2); }
	const all = [...readFileSync(f, "utf8").matchAll(/asmlinkage long sys_(\w+)\(([^;]*)\);/g)].map((m) => [m[1]!, m[2]!.replace(/\s+/g, " ").split(",")] as [string, string[]]), proto = new Map(all.filter(([k], i) => all.findIndex((x) => x[0] === k) === i)); // of clone's three the first, which arm64 has
	const out: string[] = [], missing: string[] = [];
	for (const [nr, s] of SPEC) {
		const a = proto.get(OTHER[s.name] ?? s.name);
		if (!a) { missing.push(s.name); continue; }
		const p = a.map((x, i) => (/__user/.test(x) && x.includes("*") ? `${i}${/\bconst\b/.test(x) ? "c" : ""}` : "")).filter((x) => x);
		if (p.length) out.push(`${nr}:${p.join(",")}`);
	}
	const made = out.join(" "); console.log(`${made === LIST.trim().split(/\s+/).join(" ") ? "ok  " : "FAIL"} the list is the kernel's. Not declared there: ${missing.join(", ")}`);
	if (made !== LIST.trim().split(/\s+/).join(" ")) { console.log(made); fail++; }
}
for (const e of LIST.trim().split(/\s+/)) {
	const [nr, args] = e.split(":"), s = SPEC.get(+nr!);
	if (!s) { fail++; console.log(`FAIL ${nr}: no such call in the table`); continue; }
	for (const a of args!.split(",")) {
		const i = parseInt(a), c = a.endsWith("c"); n++;
		const has = (ks: string): boolean => s.ops.some((o) => (ks.includes(o.k) && (o.n === i || (o.k === "l" && o.n + 1 === i) || (o.k === "u" && i === 3) || (o.k === "c" && o.n + 1 === i) || (o.k === "q" && i === (s.name === "clone" ? 2 : 0)))));
		const all = s.ops.some((o) => o.k === "x" && (o.n < 0 || o.n === i));
		if (all || NONE[`${nr}:${i}`] || has(c ? IN : OUT) || (!c && has("iSmptukn"))) { if (!c && !all && !has(OUT) && !NONE[`${nr}:${i}`] && process.argv.includes("verbose")) console.log(`     ${s.name}, argument ${i}: read, as far as the table knows, though not declared const`); continue; }
		fail++; console.log(`FAIL ${s.name}, argument ${i}${c ? " (const)" : ""}: no rule`);
	}
}
console.log(`${n} pointers of ${SPEC.size} calls\n${fail ? "FAILED" : "OK"}`); process.exit(fail ? 1 : 0);

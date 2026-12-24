// SPDX-License-Identifier: MIT
// node date.mjs [KERNEL...]: does the guest know a date? guest/web.sh with the usual date, in 1970, and in 2033.
// In 1970 nginx dies of its first log line and certificates aren't valid yet: that this shows here is what makes the test one.
import { Machine, image } from "./host.mjs";
const kernels = process.argv.length > 2 ? process.argv.slice(2) : ["virt", "alpine"]; let bad = 0;
const good = [/^nginx after an early error: 0; its log: 1 lines/m, /ISRG Root X1: OK/, /^hello over TLS/m, /^nginx with TLS: 0/m, /^end 0/m];
const runs = [
	["the usual date", undefined, [/^date: 2027-01-01 00:00/m, ...good]],
	["1970, as without our init", 0, [/^date: 1970-01-01 00:00/m, /^nginx after an early error: 139/m, /ISRG Root X1: error 9 .*not yet valid/, /^verify error:num=9:/m]],
	["a date of the caller's, May 2033", 2_000_000_000, [/^date: 2033-05-18 03:33/m, good[0], good[1], /^verify error:num=10:certificate has expired/m]],
];
for (const k of kernels) for (const [what, date, want] of runs) {
	const m = Machine.boot(1, { ...image(k, "web"), date }); m.run(1e11); const c = m.console.replaceAll("\r", ""), miss = want.filter((r) => !r.test(c)), ok = m.why === "power off" && !miss.length; bad += !ok;
	console.log(`${ok ? "ok " : "BAD"} ${k}: ${what}${ok ? "" : `, missing ${miss.join(" ")}\n${c.slice(c.indexOf("date:"))}`}`);
}
console.log(bad ? `${bad} BAD` : "all ok"); process.exitCode = bad ? 1 : 0;

// SPDX-License-Identifier: MIT
// How much longer does computing take in a machine than on this computer? The same commands in both, less the time that Perl needs to start.
//   REKERNEL_KERNEL=$PWD/../trace/.cache/unkernel-observer.wasm node tools/speed.ts ubuntu.tar.gz
// The archive is Ubuntu's base system for arm64, as in the README of the repository. On Ubuntu 24.04, both sides then have the same Perl and gzip.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { boot } from "../src/node.ts";

const text = `perl -e 'print join(" ", map { $_ * 7919 % 10007 } 1..400000)' > /tmp/speed.txt`;
const jobs: [name: string, command: string, without: string][] = [
	["a sum", `perl -e '$s += $_ * 3 % 7 for 1..3000000; print $s'`, "perl -e 1"],
	["a hash", `perl -e '$h{$_ % 5000} += $_ for 1..2000000; print scalar keys %h'`, "perl -e 1"],
	["a regular expression", `perl -e '$t = "abc 123 def 456 " x 20; for (1..20000) { $n++ while $t =~ /(\\d+)/g } print $n'`, "perl -e 1"],
	["sorting", `perl -e '@a = map { $_ * 7919 % 100003 } 1..200000; @a = sort { $a <=> $b } @a; print $a[5]'`, "perl -e 1"],
	["gzip of 2 MB", `${text}; gzip -nc /tmp/speed.txt | cksum`, text],
];
await using world = await boot({ machines: { m: { root: gunzipSync(readFileSync(process.argv[2]!)), memory: 512 } } });
const inside = async (c: string): Promise<[number, string]> => { const t = performance.now(), { output } = await world.exec("m", c); return [performance.now() - t, output.trim()]; };
/** The fastest of five, since other programs run on this computer too. */
const outside = (c: string): [number, string] => { let best = Infinity, out = ""; for (let i = 0; i < 5; i++) { const t = performance.now(); out = execFileSync("bash", ["-c", c], { encoding: "utf8" }).trim(); best = Math.min(best, performance.now() - t); } return [best, out]; };
for (const [name, command, without] of jobs) {
	const [a, x] = outside(command), [b, y] = await inside(command), here = a - outside(without)[0], there = b - (await inside(without))[0];
	console.log(`${name.padEnd(22)}${here.toFixed(0).padStart(6)} ms here ${there.toFixed(0).padStart(7)} ms in a machine ${(there / here).toFixed(0).padStart(5)} times${x === y ? "" : "   OTHER OUTPUT"}`);
}

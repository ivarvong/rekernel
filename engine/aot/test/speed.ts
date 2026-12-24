// SPDX-License-Identifier: MIT
// How long the same work takes on this computer: compiled ahead of time in a machine, as an arm64 program in a machine, and natively. Nothing else should run beside it.
//   node test/speed.ts <folder with jq.arm64, t.arm64, jq.native and t.native> [rounds]        Milliseconds: the median and the fastest of the rounds, after one that doesn't count.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { boot } from "../../library/src/node.ts";
import { jq, t } from "./help.ts";

const from = process.argv[2]!, rounds = Number(process.argv[3] ?? 5), dir = mkdtempSync(join(tmpdir(), "speed-")), file = (f: string): Uint8Array => new Uint8Array(readFileSync(join(from, f)));
let x = 1;
const r = (n: number): number => (x = (x * 48271) % 2147483647) % n, data = JSON.stringify(Array.from({ length: 6000 }, (_, i) => ({ id: i, name: `item ${r(1e6)}`, tags: [r(100), r(100), r(100)].map((k) => `tag${k}`), price: r(1e5) / 100, nested: { a: r(10), b: [r(1000), null, true], c: "x".repeat(r(40)) } })));
writeFileSync(join(dir, "in.json"), data);
const work: [string, string][] = [
	[`jq: read and print ${(data.length / 1e6).toFixed(1)} MB of JSON`, "jq . DIR/in.json > /dev/null"],
	["jq: add up all numbers in it", `jq '[.. | numbers] | add' DIR/in.json > /dev/null`],
	["jq: 300,000 sines", `jq -n '[range(300000) | sin] | add' > /dev/null`],
	["C: 100 million steps of a loop", "t count 100000000 > /dev/null"],
	["C: 100,000 small writes, 2 calls each", "t ledger 100000 /dev/null fast > /dev/null"],
	["C: starting it 200 times", "i=0; while [ $i -lt 200 ]; do t exit 0; i=$((i + 1)); done"],
];
const mid = (a: number[]): string => { a.sort((p, q) => p - q); return `${a[a.length >> 1]!.toFixed(0)} (${a[0]!.toFixed(0)})`; };
const files = { "/in.json": data }, watch = { calls: false, keep: 0 } as const, only = { seed: 1, watch };
const compiled = await boot({ machines: { m: { files, compiled: { "/bin/jq": jq, "/bin/t": t }, memory: 512 } }, ...only }), arm = await boot({ machines: { m: { files: { ...files, "/bin/jq": file("jq.arm64"), "/bin/t": file("t.arm64") }, memory: 512 } }, ...only });
for (const n of ["jq", "t"]) { writeFileSync(join(dir, n), file(`${n}.native`), { mode: 0o755 }); }
console.log(`${cpus()[0]!.model}, Node ${process.version}, ${execFileSync("uname", ["-m"], { encoding: "utf8" }).trim()}\nreal ms, median (fastest) of ${rounds}; and virtual ms\n`);
for (const [name, command] of work) {
	const row: string[] = [];
	for (const w of [compiled, arm]) {
		const ms: number[] = []; let v = 0;
		for (let i = 0; i <= rounds; i++) { const a = performance.now(), va = w.t, e = await w.exec("m", command.replaceAll("DIR", "")); if (e.code) throw new Error(e.output); if (i) ms.push(performance.now() - a); v = (w.t - va) / 1e6; }
		row.push(`${mid(ms)}, virtual ${v.toFixed(0)}`);
	}
	const ms: number[] = [];
	for (let i = 0; i <= rounds; i++) { const a = performance.now(), e = spawnSync("/bin/sh", ["-c", command.replaceAll("DIR", dir)], { env: { PATH: `${dir}:/usr/bin:/bin` } }); if (e.status) throw new Error(String(e.stderr)); if (i) ms.push(performance.now() - a); }
	console.log(`${name}\n  compiled ahead of time ${row[0]}\n  arm64 program          ${row[1]}\n  native                 ${mid(ms)}`);
}
process.exit(0);

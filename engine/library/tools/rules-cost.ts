// SPDX-License-Identifier: MIT
// What rules cost, in your time: a program that makes 200,000 calls and does nothing else, and one that opens a file 20,000 times. The middle of five runs each.   node tools/rules-cost.ts
import { readFileSync } from "node:fs";
import { type Rule, boot } from "../src/node.ts";
const bin = readFileSync(new URL("../test/rules/rules", import.meta.url)), other: Rule = { call: "socket", error: "EPERM" }, file: Rule = { file: "/secret", error: "ENOENT" };
const kinds: [string, Rule[] | undefined, boolean][] = [["no `rules`, calls not watched", undefined, false], ["an empty list, calls not watched", [], false], ["one rule for another call", [other], false], ["ten rules for a file", Array.from({ length: 10 }, (_, i) => ({ ...file, name: `${i}` })), false], ["no `rules`, calls watched", undefined, true], ["one rule for a file, calls watched", [file], true], ["every call denied", [{ call: ["getppid", "openat"], error: "EPERM" }], false]];
const took = new Map<string, number[]>(), jobs = ["loop 200000", "opens 20000"];
for (let i = 0; i < 5; i++) for (const [name, rules, calls] of kinds) for (const job of jobs) {
	const w = await boot({ machines: { m: { files: { "/bin/rules": bin }, ...(rules ? { rules } : {}) } }, watch: { calls, keep: 0 } });
	await w.exec("m", "true");
	const t = performance.now(), a = await w.exec("m", `rules ${job}`), k = `${job}: ${name}`;
	if (a.output !== "done\n") throw new Error(a.output);
	took.set(k, [...(took.get(k) ?? []), performance.now() - t]);
	await w.dispose();
}
for (const [k, l] of [...took].sort()) { l.sort((a, b) => a - b); const n = Number(k.split(/[ :]/)[1]); console.log(`${k.padEnd(60)} ${l[2]!.toFixed(0).padStart(5)} ms (${l[0]!.toFixed(0)} to ${l[4]!.toFixed(0)}), ${((1000 * l[2]!) / n).toFixed(2)} us a call`); }

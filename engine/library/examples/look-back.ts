// SPDX-License-Identifier: MIT
// Take a run that failed, make it again, go back into it, and see what else could have happened from there.
//
//   node look-back.ts
import { explain, explore, replay } from "rekernel";
import counter from "./counter.ts";

const report = await explore(new URL("counter.ts", import.meta.url), { seeds: 200, maxFailures: 1 }), failure = report.failed[0];
if (!failure) throw new Error(`no failure in ${report.runs} runs`);
console.log(`${report.passed} runs passed. Seed ${failure.seed}: ${failure.message}`);

// The same run again, in all it did. An addition is lost where one program writes between the other's read and write.
const run = await replay(JSON.parse(JSON.stringify(failure.recipe)), counter);
const uses = run.events.filter((e) => e.type === "call").filter((e) => e.file === "/tmp/count" && (e.name === "read" || e.name === "write"));
const lost = uses.find((read, i) => read.name === "read" && uses[i + 1]?.name === "read" && uses[i + 1]!.tid !== read.tid);
if (!lost) throw new Error("both were in order");
for (const e of run.events) if (e.t >= lost.t && e.t <= uses[uses.indexOf(lost) + 3]!.t && (e.type === "interrupt" || uses.some((u) => u === e))) console.log(explain(e));

// Back to just before the interruption. From there, ten other futures: the same past, and other luck.
const bad = run.events.find((e) => e.type === "interrupt" && e.t > lost.t)!, counted: number[] = [];
for (let seed = 1; seed <= 10; seed++) {
	await using other = await run.rewind(bad.t - 1);
	await other.reseed(seed);
	await other.run({ for: "100ms" });
	counted.push(Number((await other.exec("m", "cat /tmp/count")).output));
}
console.log(`Ten other futures count to ${counted.join(", ")}`);

// SPDX-License-Identifier: MIT
// What does a program want from its input? It isn't changed, rebuilt or asked: every branch that it takes is seen, with the two values that it compared.
// busybox's gunzip gets eight bytes that aren't a gzip file, and shows by its comparisons what it would have accepted.
//
//   node trace.ts
import { boot, explain } from "rekernel";

const input = "ABCDEFGH", first = 0x4241; // its first two bytes, as an arm64 program loads them
await using world = await boot({ machines: { m: { files: { "/tmp/input": input } } }, watch: { compare: ["/bin/busybox"] } });
const { output } = await world.exec("m", "gunzip < /tmp/input");
console.log(output.trim());

console.log("\nIts system calls on the file:");
for (const e of world.events) if (e.type === "call" && e.file === "/tmp/input" && !e.name.startsWith("dup")) console.log(explain(e));

console.log("\nWhere it compared the first two bytes with something:");
const seen = world.events.filter((e) => e.type === "compare").filter((e) => Number(e.a) === first || Number(e.b) === first);
for (const e of seen) console.log(explain(e));
console.log(`\n${world.events.filter((e) => e.type === "compare").length} comparisons in all, ${seen.length} with these bytes. gzip files begin with 1f 8b.`);

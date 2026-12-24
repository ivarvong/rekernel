// SPDX-License-Identifier: MIT
// Where does a program spend its instructions? Without changing it, and with the same answer each time.
//
//   node profile.ts ./app --flag x      a statically linked program, not stripped (one of Go may be)
//
// It prints the functions that ran the most and writes app.folded, one line for each stack. Drop that file on https://www.speedscope.app, or make a picture
// of it with flamegraph.pl or inferno-flamegraph.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { boot, folded } from "rekernel";

const [program, ...args] = process.argv.slice(2);
if (!program || !existsSync(program)) throw new Error("give the path of a program");
const name = basename(program), command = [`/bin/${name}`, ...args].map((x) => `'${x.replaceAll("'", `'\\''`)}'`).join(" ");
await using world = await boot({ machines: { m: { files: { [`/bin/${name}`]: readFileSync(program) } } }, watch: { calls: false, programs: [`/bin/${name}`], profile: 10_000 } });
await world.exec("m", command, { for: "24h" });

const { samples } = world.profile(), all = samples.reduce((n, s) => n + s.count, 0), own = new Map<string, number>();
for (const s of samples) { const f = s.stack.at(-1)!.name ?? "(no name)"; own.set(f, (own.get(f) ?? 0) + s.count); }
for (const [f, n] of [...own].sort((a, b) => b[1] - a[1]).slice(0, 10)) console.log(`${((100 * n) / all).toFixed(1).padStart(5)} %  ${f}`);
writeFileSync(`${name}.folded`, folded(world.profile()));
console.log(`\n${all} samples, one in 10,000 instructions: ${name}.folded`);

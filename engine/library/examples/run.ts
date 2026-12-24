// SPDX-License-Identifier: MIT
// Run an arm64 Linux program, without changing it.
//
//   node run.ts ./app --flag x          a statically linked program, such as one of Go
//   node run.ts sh -c 'uname -a'        without a program of yours: the machine has busybox
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { boot } from "rekernel";

const [program = "sh", ...args] = process.argv.slice(2), own = existsSync(program), name = basename(program);
const quoted = [own ? `/bin/${name}` : program, ...args].map((x) => `'${x.replaceAll("'", `'\\''`)}'`).join(" ");
await using world = await boot({ machines: { m: { files: own ? { [`/bin/${name}`]: readFileSync(program) } : {} } }, watch: { calls: false } });
const { output, code } = await world.exec("m", quoted, { for: "24h" });
process.stdout.write(output);
process.exitCode = code;

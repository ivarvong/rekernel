// SPDX-License-Identifier: MIT
// Boots a kernel that you built and types a few commands, twice with one seed and once with another:   node kernel/try.ts [kernel.wasm]
// Needs Node 24.20 or later.
import { fileURLToPath } from "node:url";
import { Machine } from "../engine/machine/src/machine.ts";
import { loadImage } from "../engine/machine/src/node.ts";

const kernel = process.argv[2] ?? fileURLToPath(new URL("out/kernel.wasm", import.meta.url));
const image = loadImage({ kernel, exact: true, cmdline: "console=hvc0 quiet rdinit=/init kw.root=base" });
for (const seed of ["one", "one", "two"]) {
	const m = await Machine.boot({ image, seed });
	await m.run({ console: /# $/ });
	const from = m.console.length;
	m.consoleMark();
	m.input("uname -srm; sleep 3600; head -c 8 /dev/urandom | od -An -tx1\n");
	await m.run({ console: /# $/ });
	console.log(`seed ${seed}: ${m.console.slice(from).split("\r\n").slice(1, -1).join(" | ")} | memory ${m.digest().mem}`);
}

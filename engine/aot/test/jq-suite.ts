// SPDX-License-Identifier: MIT
// jq's own tests, run by jq in a machine: node test/jq-suite.ts <the folder tests of jq 1.8.1>        prints what failed, and the counts
import { readdirSync, readFileSync, statSync } from "node:fs";
import { boot } from "../../library/src/node.ts";
import { jq } from "./help.ts";

const from = process.argv[2]!, files: Record<string, Uint8Array> = {};
const add = (p: string): void => { for (const f of readdirSync(`${from}/${p}`)) if (statSync(`${from}/${p}${f}`).isDirectory()) add(`${p}${f}/`); else files[`/tests/${p}${f}`] = new Uint8Array(readFileSync(`${from}/${p}${f}`)); };
add("");
const w = await boot({ machines: { m: { files, compiled: { "/bin/jq": jq }, memory: 256 } }, seed: 1, watch: { calls: false } });
for (const t of ["jq", "man", "base64", "uri", "onig", "manonig", "optional"]) {
	const r = await w.exec("m", `cd /tests; jq -L /tests/modules --run-tests /tests/${t}.test 2>&1 | grep -E "tests passed|^\\*\\*\\*"`);
	console.log(`${t}.test\n  ${r.output.trim().replaceAll("\n", "\n  ")}`);
}
process.exit(0);

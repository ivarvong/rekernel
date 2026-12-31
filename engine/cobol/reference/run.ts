// SPDX-License-Identifier: MIT
// Runs test cases in Ubuntu's unmodified GnuCOBOL (arm64) inside rekernel, and compares with what GnuCOBOL gave on this computer.
//
//   node reference/run.ts ROOT.tar CASES_FOLDER [--part 0/4] [--twice] [--quiet]
//
// ROOT.tar: python3 -I reference/root.py arm64 ROOT.tar. --twice: run the whole part again from the same seed, and compare the digests,
// which cover all memory. --quiet: counts only, no names.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { boot } from "rekernel";

const { values: o, positionals: [rootFile, folder] } = parseArgs({ allowPositionals: true, options: { part: { type: "string", default: "0/1" }, twice: { type: "boolean" }, quiet: { type: "boolean" }, only: { type: "string" } } });
const [part, parts] = o.part!.split("/").map(Number), root = readFileSync(rootFile);
const cases = readdirSync(folder).sort().filter((c, i) => o.only ? c === o.only : i % parts === part);
const skip = /\.(idx|rel|srt)(\.\d+)?$/i;

const files: Record<string, { data: Uint8Array; mode: number }> = {};
for (const c of cases) for (const f of readdirSync(join(folder, c))) {
	const p = join(folder, c, f);
	if (f !== "about" && statSync(p).isFile()) files[f === "stdin" ? `/in/${c}` : `/w/${c}/${f}`] = { data: readFileSync(p), mode: 0o644 };
}
const script = `cd /w/$1 && if cobc -x -o prog.bin prog.cob > /tmp/said 2>&1; then
i=/dev/null; [ -f /in/$1 ] && i=/in/$1
env -i PATH=/usr/bin:/bin HOME=/ LC_ALL=C TZ=UTC ./prog.bin < $i > /tmp/stdout 2> /tmp/stderr; echo $? > /tmp/status
else echo refused > /tmp/status; : > /tmp/stdout; fi
for f in /tmp/status /tmp/stdout *; do [ $f = prog.bin ] || echo "$f $(base64 -w0 $f)"; done; rm -rf /w/$1
`;

async function all(): Promise<{ bad: string[]; digest: string; events: number }> {
	const world = await boot({ seed: 85, machines: { m: { root, memory: 2048, files: { ...files, "/run.sh": script } } }, watch: { calls: false } });
	const bad: string[] = [];
	await world.exec("m", "/sbin/ldconfig");
	for (const c of cases) {
		const { output } = await world.exec("m", `sh /run.sh ${c}`, { for: "3600s" });
		const got = new Map(output.trimEnd().split("\n").map((l) => { const [f, b = ""] = l.split(" "); return [f, Buffer.from(b, "base64")] as const; }));
		const want = new Map<string, Buffer>(), e = join(folder, c, "expect");
		want.set("/tmp/status", readFileSync(join(e, "status"))); want.set("/tmp/stdout", readFileSync(join(e, "stdout")));
		for (const f of readdirSync(join(folder, c))) if (`/w/${c}/${f}` in files) want.set(f, readFileSync(join(folder, c, f)));
		if (existsSync(join(e, "files"))) for (const f of readdirSync(join(e, "files"))) want.set(f, readFileSync(join(e, "files", f)));
		const names = [...new Set([...got.keys(), ...want.keys()])].filter((f) => !skip.test(f));
		const other = names.filter((f) => !got.get(f)?.equals(want.get(f) ?? Buffer.from("\0absent")));
		if (other.length) bad.push(`${c}: ${other.join(" ")}`);
	}
	const digest = await world.digest();
	await world.dispose();
	return { bad, digest, events: 0 };
}

const t = performance.now(), a = await all();
if (!o.quiet) for (const b of a.bad) console.log(`other than on this computer: ${b}`);
console.log(`part ${o.part}: ${cases.length - a.bad.length} of ${cases.length} the same as native GnuCOBOL, ${((performance.now() - t) / 1000).toFixed(0)} s, digest ${a.digest}`);
if (o.twice) { const b = await all(); console.log(b.digest === a.digest ? "again from the same seed: the same digest" : `AGAIN: ANOTHER DIGEST ${b.digest}`); if (b.digest !== a.digest) process.exitCode = 1; }
if (a.bad.length) process.exitCode = 1;

// SPDX-License-Identifier: MIT
// Another machine's word for where the instructions go: QEMU 8.2 runs the same program and writes down the address of each one. (Its processor and its kernel are others, so a few functions
// that ask for these do other work: how much is said.)    Needs qemu-aarch64-static, or its path in QEMU
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { boot } from "../../library/src/node.ts";
import { Program, bloodline, cpu } from "../src/index.ts";
import { at, files } from "./help.ts";

// By its full path, because the program is started with an empty environment, which is QEMU's too.
const qemu = process.env.QEMU ?? (process.env.PATH ?? "").split(":").map((d) => join(d, "qemu-aarch64-static")).find(existsSync) ?? "qemu-aarch64-static";
let there = true; try { execFileSync(qemu, ["--version"]); } catch { there = false; }
test("the instructions of each function, as QEMU counts them", { skip: !there && `no ${qemu} here` }, async (t) => {
	const p = files("bjq"), program = new Program(p.file, p), blood = bloodline({ "/bin/bjq": program }), data = JSON.stringify(Array.from({ length: 300 }, (_, i) => ({ id: i, team: ["red", "green", "blue"][i % 3], n: i * 7 })));
	const dir = mkdtempSync(join(tmpdir(), "bloodline-qemu-"));
	try {
		writeFileSync(join(dir, "d.json"), data);
		const w = await boot({ machines: { m: { files: { "/bin/bjq": p.file, "/d.json": data } } }, watch: { layer: blood.layerFor({ cpu: 1 }) } });
		for (const q of ["group_by(.team) | map({t: .[0].team, s: (map(.n) | add)})", "map(select(.id % 5 == 0) | .n * 2) | add"]) {
			const theirs = new Map<string, number>(), ours = new Map<string, number>(), name = (a: number): string => { const f = program.function(a); return f ? program.title(f) : "?"; }, add = (m: typeof ours, k: string, n: number): void => { m.set(k, (m.get(k) ?? 0) + n); };
			const out = execFileSync(qemu, ["-one-insn-per-tb", "-d", "exec,nochain", "-D", join(dir, "log"), join(at, "bjq"), q, join(dir, "d.json")], { encoding: "utf8", env: {} });
			const pcs = new Map<string, number>(); for (const m of readFileSync(join(dir, "log"), "latin1").matchAll(/^Trace \d+: \S+ \[[0-9a-f]+\/([0-9a-f]+)\//gm)) pcs.set(m[1]!, (pcs.get(m[1]!) ?? 0) + 1);
			for (const [a, n] of pcs) add(theirs, name(parseInt(a, 16)), n);
			assert.equal((await w.exec("m", `bjq '${q}' /d.json`)).output, out);
			const r = blood.on(w).runs.at(-1)!; for (const [k, n] of cpu(r)) add(ours, name(r.stacks.at[k]!), n);
			const sum = (m: typeof ours): number => [...m.values()].reduce((a, b) => a + b, 0), all = new Set([...theirs.keys(), ...ours.keys()]); let off = 0, same = 0; const other: string[] = [];
			for (const k of all) { const d = (ours.get(k) ?? 0) - (theirs.get(k) ?? 0); if (d) { off += Math.abs(d); other.push(`${k} ${d > 0 ? "+" : ""}${d}`); } else same++; }
			t.diagnostic(`${q}: ${sum(ours)} instructions here, ${sum(theirs)} in QEMU; ${same} of ${all.size} functions have the same count, the others differ by ${off} in all: ${other.join(", ")}`);
			assert.ok(sum(ours) > 1e6 && off / sum(theirs) < 0.01 && same / all.size > 0.9);
		}
	} finally { rmSync(dir, { recursive: true }); }
});

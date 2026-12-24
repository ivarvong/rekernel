// SPDX-License-Identifier: MIT
// What the replay test rests on, and where DTrace breaks.   node limits.mjs seeds | bits [N] | memory plain|dtrace MIB "command" [SEEDS]   (memory needs build.sh's folder)
import fs from "node:fs"; import { execFileSync } from "node:child_process"; import { Machine, kinds, said } from "./host.mjs";
const [, , what, ...a] = process.argv, W = process.env.ILLUMOS, C = "sh /scripts/work.sh";
const prompt = (m) => { let t = 0; while (!m.console.includes("READY")) { if (m.run(t += 5e6) || t > 6e10) return false; } m.run(t + 5e6); return true; }, finish = (m, c = C) => { m.type(c); m.type("exit"); m.run(6e10); return { ...m.state(), why: m.why, said: said(m) }; };
if (what === "seeds") for (const jumps of [false, true]) { // Without the clock's jumps a seed changes nothing here.
	const r = [1, 2, 3].map((seed) => { const m = Machine.boot(seed); if (jumps) m.x.interruptions(2_000_000n, 4_000_000n); prompt(m); return finish(m); });
	console.log(`seeds 1 to 3, clock ${jumps ? `jumps ${r.map((x) => x.jumps).join(", ")} times` : "never jumps"}: ${new Set(r.map((x) => x.path)).size} paths, ${new Set(r.map((x) => x.ram)).size} end states, ${new Set(r.map((x) => x.said)).size} outputs`);
} else if (what === "bits") { // One bit of the guest's memory flipped at the prompt, in a page that isn't empty.
	const m = Machine.boot(1); prompt(m); const s = m.snapshot(), p = m.x.ram_ptr(), len = m.x.ram_len(), base = finish(m), n = { flipped: 0, memory: 0, path: 0, output: 0 };
	for (let k = 4711; n.flipped < +(a[0] ?? 60);) { k = (k * 48271) % 2147483647; const at = p + k % len; if (!s[at]) continue; const c = Machine.restore(s); new Uint8Array(c.x.memory.buffer)[at] ^= 1 << (k >> 8) % 8; const r = finish(c); n.flipped++; n.memory += r.ram !== base.ram; n.path += r.path !== base.path; n.output += r.said !== base.said; }
	console.log(`${n.flipped} bits flipped, one a run: noticed in memory ${n.memory}, in the path ${n.path}, in the output ${n.output}`);
} else { // The same system with another amount of memory.
	const [kind, mib, cmd, seeds = 6] = a, K = `${W}/${kind === "plain" ? "plain" : "typed"}`, out = `${W}/${kind}-${mib}.img`;
	execFileSync("python3", ["-B", `${import.meta.dirname}/../kernel/mkboot.py`, "-k", `${K}/root/platform/armv8/kernel/aarch64/unix`, "-r", `${K}/root.iso`, "-d", `${W}/machine.dtb`, "-m", mib, "-s", "4", "-o", out], { stdio: "ignore" });
	kinds[`${kind}-${mib}`] = +mib; const n = { finished: 0, panics: 0, other: 0 }; let size = 0, last = "";
	for (let s = 1; s <= +seeds; s++) { const m = Machine.boot(s, `${kind}-${mib}`); m.x.interruptions(2_000_000n, 4_000_000n); if (prompt(m)) finish(m, cmd); size = m.x.memory.buffer.byteLength; const c = m.console; if (/panic\[/.test(c)) n.panics++; else if (/= 0\r?\nexit 0/.test(c)) n.finished++; else { n.other++; last = said(m).split("\n").slice(-3).join(" / "); } }
	fs.rmSync(out); console.log(`${kind}, ${mib} MiB, module ${(size / 1048576).toFixed(0)} MiB, ${seeds} seeds: ${JSON.stringify(n)}${last && ` such as: ${last}`}`);
}

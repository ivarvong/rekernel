// SPDX-License-Identifier: MIT
// One test, any kernel. A shell script writes lines to a file and says which ones are safe. Then the power goes. Are they there?
//
//   node any-kernel.ts                                  on rekernel's own kernel
//   node any-kernel.ts kernels/linux kernels/freebsd    on kernels that nobody has changed, each as a folder (kernels/README.md)
//   SEEDS=50 node any-kernel.ts ...                     more power cuts. Default: 20
//   MODE=keep node any-kernel.ts ...                    on a disk without a cache of its own, which loses nothing that it was given
//
// Nothing in the test says which system it is for. What a kernel can't do, boot() says before anything runs.
import { always, boot, explain, loadKernel, replay } from "rekernel";

const writer = (flush: string) => `
i=$(grep -c . /data/log 2>/dev/null); echo "found \${i:-0}"
while i=$((i + 1)); do echo "line $i" >> /data/log; ${flush}; echo "safe $i"; done`;

/** A line that was called safe is there after the power cut. */
const kept = always("what was safe is still there", { safe: 0 }, (e, s) => {
	if (e.type !== "output") return;
	const [word, n] = e.text.split(" ");
	if (word === "safe") s.safe = Number(n);
	if (word === "found") return Number(n) >= s.safe || `${s.safe} lines were safe, and ${n} are there`;
});

for (const folder of process.argv.length > 2 ? process.argv.slice(2) : [undefined]) {
	const kernel = await loadKernel(folder), seeds = Number(process.env.SEEDS ?? 20);
	console.log(`\n${kernel.name ?? "rekernel's own Linux"}`);
	for (const [what, flush] of [["with fsync", "fsync /data/log"], ["without", ":"]] as const) {
		const spec = { kernel, machines: { m: { run: writer(flush), disk: true } }, properties: [kept] };
		let lost = 0, first = "";
		for (let seed = 1; seed <= seeds; seed++) {
			await using w = await boot({ ...spec, seed });
			await w.waitFor((e) => e.type === "output" && e.text === "safe 3");
			await w.powerCut("m", { at: w.t + w.random(5_000_000), mode: process.env.MODE as "keep" | undefined });
			await w.waitFor((e) => e.type === "power");
			await w.waitFor((e) => e.type === "output" && e.text.startsWith("found")).catch((e) => { if (!w.violations.length) throw e; });
			if (!w.violations.length) continue;
			// The run as a few hundred bytes. It fails again, in the same way, wherever it is played.
			if (!lost++) { await using again = await replay(await w.recipe(), spec); first = `seed ${seed}: ${w.violations[0]!.message}. Again: ${again.violations[0]!.message}`; }
		}
		console.log(`  ${what.padEnd(10)} ${lost} of ${seeds} power cuts lose lines that were safe${first && `\n             ${first}`}`);
		if (lost && flush !== ":" && kernel.differs?.powerCut) console.log(`             ${kernel.differs.powerCut}`);
	}
	// A disk that fails, a trace of what the program was told, and where its time went.
	await using w = await boot({ kernel, seed: 1, machines: { m: { disk: true } }, watch: { profile: 1000 } });
	await w.exec("m", "echo one > /data/a; fsync /data/a");
	await using bad = await w.branch({ faults: { m: { disk: { error: 1 } } } });
	const { code } = await bad.exec("m", "echo two > /data/b; fsync /data/b");
	console.log(`  a disk that fails: fsync ends with code ${code}\n  ${bad.events.filter((e) => e.type === "call" && e.name === "fsync").map(explain).join("\n  ")}`);
	console.log(`  samples of its programs: ${bad.profile().samples.reduce((n, s) => n + s.count, 0)}`);
}

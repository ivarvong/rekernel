// SPDX-License-Identifier: MIT
// Many seeds on one kernel: is each run the same again?   REKERNEL_KERNEL=FOLDER node replays.ts FROM TO
// A server that races on a slow disk and a client, over a network that loses, doubles and delays, with interruptions, a planned power cut, a partition and a sudden
// power cut that drops all that isn't flushed (busy() and drive() in test/help.ts). For each seed: the run, its replay from the recipe, and from a snapshot in the
// middle two copies, one of them through bytes, against the original that went on. Equal means every byte of memory, the disks, the devices, the time and the path.
import { loadKernel, loadSnapshot, replay } from "../src/node.ts";
import { boot, busy, drive, state } from "../test/help.ts";
const [from = 1, to = 5] = process.argv.slice(2).map(Number), kernel = await loadKernel(), ends = new Set<string>();
let replays = 0, copies = 0, noticed = 0, events = 0, lost = 0, cuts = 0, hits = 0;
for (let seed = from; seed <= to; seed++) {
	const spec = busy(), w = await drive(await boot({ ...spec, seed })), end = await state(w), recipe = await w.recipe();
	ends.add(end); events += w.events.length;
	for (const e of w.events) { if (e.type === "frame" && e.fate === "lost") lost++; if (e.type === "power") cuts++; if (e.type === "interrupt") hits++; }
	const again = await replay(recipe, spec); replays += +((await state(again)) === end);
	noticed += +(await replay({ ...recipe, seed: `${seed + 1000}` }, spec).then(() => false, () => true));
	const s = await w.snapshot(), a = await s.branch(), b = await (await loadSnapshot(s.encode(), spec)).branch();
	for (const x of [w, a, b]) await x.run({ for: "10ms" });
	const on = await state(w); copies += +((await state(a)) === on) + +((await state(b)) === on);
	for (const x of [w, again, a, b]) await x.dispose();
}
const n = to - from + 1;
console.log(`${kernel.name ?? "rekernel's own Linux"}, seeds ${from} to ${to}: ${replays} of ${n} replays and ${copies} of ${2 * n} copies the same, ${ends.size} different ends, ${noticed} of ${n} replays with another seed refused; ${events} events, ${lost} frames lost, ${cuts} power cuts, ${hits} interruptions`);
process.exitCode = replays === n && copies === 2 * n && noticed === n ? 0 : 1;

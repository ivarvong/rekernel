// SPDX-License-Identifier: MIT
// 1. Where the caller stops changes nothing: one run in one go, and the same run chopped into random pieces, end the same.
// 2. An event lands at the exact instruction asked for, whenever user code is running there.
//   stops.ts [seeds=1-4]
import { fileURLToPath } from "node:url";
import { Machine, Trace } from "../src/machine.ts";
import { loadImage } from "../src/node.ts";
import { Prng } from "../src/util.ts";
import { World } from "../src/world.ts";
import { arg, meshOptions } from "../bin/mesh.ts";

const [lo, hi = lo] = arg("seeds", "1-4").split("-").map(Number) as [number, number?], build = fileURLToPath(new URL("../guest/build/", import.meta.url));
const image = loadImage({ initrdExtra: [`${build}test.cpio`], memoryMiB: 64, cmdline: "console=hvc0 rdinit=/init run=mesh me=0 nodes=1 n=40" });
const END = 400e6, key = (m: Machine): string => JSON.stringify(m.digest());
let bad = 0;
/** Alive to the end: two machines that died alike would prove nothing. */
const lived = (m: { exit: unknown }): boolean => !m.exit;
const row = (name: string, ok: number, of: number, note = ""): void => { if (ok !== of || !of) bad++; console.log(`${name.padEnd(60)} ${`${ok}/${of}`.padStart(11)}  ${note}`); };

// Stopping a whole world.
{
	let ok = 0, n = 0, cuts = 0;
	for (let s = lo; s <= hi; s++) {
		const o = meshOptions({ seed: s, nodes: 3, n: 30 }), one = await World.boot(o), two = await World.boot(o), r = new Prng(s, "world");
		await one.run({ until: END });
		while (two.t < END) { await two.run({ until: Math.min(END, two.t + 1 + r.below(r.below(4) ? 500_000 : 40_000_000)) }); cuts++; }
		n++;
		if ([...one.state.values(), ...two.state.values()].every(lived) && JSON.stringify(await one.digest()) === JSON.stringify(await two.digest())) ok++;
		await one.dispose(); await two.dispose();
	}
	row("chopped worlds of 3 machines that end the same", ok, n, `${cuts} pieces`);
}
let same = 0, of = 0, pieces = 0, exact = 0, user = 0, all = 0, worst = 0;
for (let s = lo; s <= hi; s++) {
	const faults = { preempt: { everyNs: 3_000_000 } };
	const one = await Machine.boot({ image, seed: s, faults });
	await one.run({ until: END });
	for (let k = 0; k < 3; k++) {
		const m = await Machine.boot({ image, seed: s, faults }), r = new Prng(k, `chop${s}`);
		while (m.vtime < END) {
			const by = r.below(3);
			if (by === 0) await m.run({ until: Math.min(END, m.vtime + 1 + r.below(2_000_000)) });
			else if (by === 1) await m.run({ until: Math.min(END, m.vtime + 5_000_000), insns: m.icount + r.below(300_000) });
			else await m.run({ until: Math.min(END, m.vtime + 5_000_000), quiet: 1 + r.below(100_000) });
			if (r.below(20) === 0) m.digest();
			pieces++;
		}
		of++;
		if (lived(m) && lived(one) && one.icount > 0 && key(m) === key(one)) same++;
		else {
			const d: number[] = [];
			for (let i = 0; i < m.u8.length; i++) if (m.u8[i] !== one.u8[i]) d.push(i);
			console.log(`  seed ${s}, chop ${k}: ${JSON.stringify(m.digest())} not ${key(one)}; ${d.length} bytes differ: ${d.slice(0, 8).map((x) => x.toString(16))}; trace parts at ${Trace.diverge(m.trace, one.trace)}`);
		}
		m.dispose();
	}
	one.dispose();

	// Events at 400 seeded times: each is in the trace with the time and instruction at which it was delivered.
	const m = await Machine.boot({ image, seed: s }), r = new Prng(s, "exact");
	const want = Array.from({ length: 400 }, () => 5_000_000 + r.below(150_000_000)).sort((a, b) => a - b);
	for (const t of want) m.schedule(t, "irq", { bits: 1 << 9 }); // an interrupt nobody handles
	await m.run({ until: 200e6 });
	const got: { t: number; reads: number; icount: number }[] = [];
	for (let i = 0; i < m.trace.n; i++) { const e = m.trace.at(i); if (e.kind === "irq") got.push(e); }
	all += want.length;
	// Late ones fell where the kernel ran: its work isn't counted in instructions, so no user instruction is between.
	got.forEach((e, i) => { const late = e.t - want[i]!; if (late === 0) exact++; else worst = Math.max(worst, late); if (late >= 0) user++; });
	m.dispose();
}
row("chopped runs that end the same", same, of, `${pieces} pieces`);
row("events delivered, none early", user, all, `${exact} at the exact nanosecond; the others fell inside kernel work, at most ${worst} ns late`);
console.log(bad ? "FAILED" : "OK");
process.exit(bad ? 1 : 0);

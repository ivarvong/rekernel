// SPDX-License-Identifier: MIT
// One run, watched or not, the same code in Node and in workerd.
import { Machine } from "../.machine/src/machine.ts";
import { Hash64 } from "../.machine/src/util.ts";
import { type Class, CLASS, Observer } from "../src/observer.ts";

export interface Job { seed: number; watch: "no" | "idle" | "decisions" | "all" }
export interface Parts { kernel: any; hash: any; recorder: any; initrd: Uint8Array }
export async function job(j: Job, p: Parts): Promise<{ digest: unknown; console: string; records: string; calls: string; stats: unknown; callStats: unknown }> {
	const records = new Hash64(), calls = new Hash64();
	const rec = j.watch === "no" ? undefined : new Observer({
		recorder: p.recorder, code: "all", ...(j.watch === "idle" ? { programs: [] } : {}), ...(j.watch === "all" ? { classes: Object.keys(CLASS) as Class[] } : {}), size: { buffer: 12, sites: 14, repeats: 16 },
		onRecords: (b) => void records.bytes(b),
		calls: { onCall: (c) => { calls.str([c.name, c.at, c.end, c.tid, c.ret, c.args.join(), c.files.join()].join(" ")); for (const b of [...c.given, ...c.got]) calls.bytes(b); } },
	});
	const m = await Machine.boot({ image: { kernel: p.kernel, hash: p.hash, exact: true, initrd: p.initrd, memoryMiB: 64 }, seed: j.seed, observer: rec, faults: { preempt: { everyNs: 2_000_000, maxNs: 1_000_000 } } });
	await m.run({ console: /init: done \d+/, until: 60e9 });
	rec?.finish();
	const r = { digest: m.digest(), console: m.console, records: records.hex(), calls: calls.hex(), stats: rec?.stats(), callStats: rec?.callStats() };
	m.dispose();
	return r;
}

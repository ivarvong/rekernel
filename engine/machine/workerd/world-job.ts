// SPDX-License-Identifier: MIT
// A world of machines from a small JSON job. The same file in Node and in workerd.
// @ts-ignore: written by build.ts
import { exact, kernelId } from "./kernel.js";
import type { Image } from "./machine.ts";
import type { Member, NodeSpec, Start } from "./member.ts";
import type { Crash } from "./member.ts";
import { World, type WorldDigest, type WorldOptions } from "./world.ts";

export interface WorldJob {
	seed: string;
	nodes: number;
	/** Messages per pair of machines (guest/mesh.c). */
	n: number;
	memoryMiB?: number;
	/** Snapshot at this vtime (ms) and once more a little later, throw the world away and go on from the first copy; with `branch`, on new seeds. */
	snap?: number;
	branch?: string;
	/** The power of machine `node` goes at this vtime (ns), its writes torn. */
	crash?: { node: number; at: number };
	/** Run one machine 1 ns off (a planted drift). */
	plant?: { node: number; read: number };
	until?: number;
	parallel?: boolean;
}
export interface WorldResult { why: string; snap?: string; digest: WorldDigest; windows: number; said: string[]; crashes: (Crash & { name: string })[]; exit: (string | undefined)[] }
export const LINK = { latencyNs: 300_000, jitterNs: 400_000, lossPpm: 20_000, dupPpm: 5_000, delayPpm: 5_000, delayNs: 30_000_000 };
export interface Parts { kernel: any; hash: any; data: Record<string, Uint8Array> }

/** Machine `i` of a job: all a Durable Object needs to be told to run it. */
export function nodeOf(job: WorldJob, i: number, p: Parts): NodeSpec {
	const own = new Uint8Array((WebAssembly as any).Module.customSections(p.kernel, "unkernel.initrd")[0]), more = p.data["test.cpio"]!;
	const at = (own.length + 3) & ~3, initrd = new Uint8Array(at + more.length);
	initrd.set(own);
	initrd.set(more, at);
	const image: Image = {
		kernel: p.kernel, kernelId, hash: p.hash, exact, initrd, memoryMiB: job.memoryMiB ?? 64, disks: [{ base: p.data["data.img"]!, size: 256 << 20 }],
		cmdline: `console=hvc0 rdinit=/init run=mesh me=${i} nodes=${job.nodes} n=${job.n}`,
	};
	return {
		name: `m${i}`, image, plant: job.plant?.node === i ? { kind: "clock", n: job.plant.read } : undefined,
		faults: { preempt: { everyNs: 2_000_000, maxNs: 5_000_000 }, disk: { jitterNs: 200_000, slowPpm: 20_000, slowNs: 20_000_000 } },
	};
}

export async function runWorld(job: WorldJob, nodes: NodeSpec[], place?: (i: number, n: NodeSpec, s: Start) => Promise<Member>): Promise<WorldResult> {
	const o: WorldOptions = {
		seed: job.seed, nodes, place, parallel: job.parallel,
		link: LINK,
	};
	const cut = async (): Promise<void> => { if (job.crash) await w.crashAt(`m${job.crash.node}`, job.crash.at); };
	let w = await World.boot(o), snap: string | undefined;
	if (!job.snap) await cut();
	else {
		await w.run({ until: job.snap * 1e6 });
		const s = await w.snapshot();
		await w.run({ until: s.t + 5e6 });
		snap = `${s.digest} ${(await w.snapshot()).digest}`;
		await w.dispose();
		w = await World.restore(s, { ...o, seed: job.branch });
		await cut();
	}
	const why = await w.run({ until: (job.until ?? 20_000) * 1e6, stop: (x) => [...x.state.values()].every((s) => /mesh \d+: done/.test(s.console)) });
	const digest = await w.digest(), st = [...w.state.values()];
	await w.dispose();
	return { why, snap, digest, windows: w.windows, crashes: w.crashes, said: st.flatMap((s) => s.console.match(/mesh \d+: (racy|done).*/g) ?? []), exit: st.map((s) => s.exit?.message) };
}

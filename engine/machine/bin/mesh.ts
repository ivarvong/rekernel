// SPDX-License-Identifier: MIT
// Three machines with racing threads, lossy TCP between them, fsync to ext4, seeded preemption. Prints one JSON line of digests.
//   mesh.ts [seed=1] [nodes=3] [n=60] [jit] [reverse] [until=20000 ms] [verbose] [plant=clock:5000@m1]
//           [crash]    cut m0 off, and power m1 off with torn writes at a moment when it has some unflushed, then go on to 900 ms
//           [snap=300 ms [save=file]] [load=file] [branch=seed]    snapshot the world there and go on from the restored copy, with new seeds if `branch`
import { fileURLToPath } from "node:url";
import type { Plant } from "../src/machine.ts";
import { loadImage } from "../src/node.ts";
import { World, type WorldOptions, type WorldSnapshot } from "../src/world.ts";
import { decodeWorld, encodeWorld } from "../src/codec.ts";
import { readFileSync, writeFileSync } from "node:fs";

export const arg = (k: string, d = ""): string => process.argv.slice(2).find((a) => a === k || a.startsWith(`${k}=`))?.replace(/^[^=]*=?/, "") ?? d;
export const has = (k: string): boolean => process.argv.includes(k);
const build = fileURLToPath(new URL("../guest/build/", import.meta.url));

export function meshOptions(o: { seed: string | number; nodes: number; n: number; jit?: boolean }): WorldOptions {
	const disk = new Uint8Array(readFileSync(`${build}data.img`));
	return {
		seed: o.seed,
		link: { latencyNs: 300_000, jitterNs: 400_000, lossPpm: 20_000, dupPpm: 5_000, corruptPpm: +arg("corrupt", "0"), delayPpm: 5_000, delayNs: 30_000_000 },
		nodes: Array.from({ length: o.nodes }, (_, i) => ({
			name: `m${i}`, jit: o.jit,
			image: loadImage({ initrdExtra: [`${build}test.cpio`], memoryMiB: 64, disks: [{ base: disk, size: 256 << 20 }], cmdline: `console=hvc0 rdinit=/init run=mesh me=${i} nodes=${o.nodes} n=${o.n}` }),
			faults: { preempt: { everyNs: 2_000_000, maxNs: 5_000_000 }, disk: { jitterNs: 200_000, slowPpm: 20_000, slowNs: 20_000_000 } },
		})),
	};
}
export const finished = (w: World): boolean => [...w.state.values()].every((m) => /mesh \d+: done/.test(m.console));

if (import.meta.main) {
	const o = meshOptions({ seed: arg("seed", "1"), nodes: +arg("nodes", "3"), n: +arg("n", "60"), jit: has("jit") });
	if (has("verbose")) o.onConsole = (n, s) => process.stderr.write(s.replace(/^/gm, `${n}| `));
	const t0 = performance.now();
	const images = Object.fromEntries(o.nodes.map((n) => [n.name, n.image])), branch = arg("branch") || undefined;
	const pl = /^(\w+):(\d+)@(\w+)$/.exec(arg("plant"));
	if (pl) o.nodes.find((n) => n.name === pl[3])!.plant = { kind: pl[1] as Plant["kind"], n: +pl[2]! };
	let w: World, snap: WorldSnapshot | undefined, atStake: boolean | undefined;
	if (has("load") || arg("load")) {
		snap = decodeWorld(new Uint8Array(readFileSync(arg("load"))), images);
		w = await World.restore(snap, { ...o, seed: branch });
	} else {
		w = await World.boot(o);
		w.reverse = has("reverse");
		if (arg("snap")) {
			await w.run({ until: +arg("snap") * 1e6 });
			snap = await w.snapshot();
			if (arg("save")) writeFileSync(arg("save"), encodeWorld(snap));
			await w.dispose();
			w = await World.restore(snap, { ...o, seed: branch });
		}
	}
	w.reverse = has("reverse");
	if (has("crash")) { // m0 is cut off for a while, and m1 loses power in the middle of its writes; the run then ends at a fixed time
		await w.run({ until: 100e6 });
		w.partition(["m0"], ["m1", "m2"]);
		await w.run({ until: 150e6 });
		// Looked at between windows, so the moment is the same whatever order the machines run in.
		await w.run({ until: 600e6, stop: (x) => x.nodes.get("m1")!.disks[0]!.cache.length > 0 });
		const d = w.nodes.get("m1")!.disks[0]!;
		atStake = d.powerLoss("", "drop").digest() !== d.powerLoss("", "keep").digest();
		await w.crash("m1", "torn");
		await w.run({ until: w.t + 80e6 });
		w.heal();
	}
	const why = await w.run({ until: +arg("until", has("crash") ? "900" : "20000") * 1e6, stop: finished });
	const d = await w.digest(), ms = [...w.nodes.values()];
	console.log(JSON.stringify({
		why, snap: snap?.digest, hash: d.hash, t: d.t, frames: d.frames, windows: w.windows, insns: ms.reduce((s, m) => s + m.icount, 0), trace: ms.map((m) => m.trace.h.hex()), mem: Object.values(d.nodes).map((x) => x.mem),
		said: [...w.state.values()].map((x) => x.console.match(/mesh \d+: (racy|done|\d+ bytes).*/g)), exit: ms.map((m) => m.exit?.message), late: ms.map((m) => m.stats.lateNs), dropped: ms.map((m) => m.stats.telDropped),
		// crashes: with how many unflushed writes. atStake: whether the disk depended on which of them survived. fired: the plant did its deed.
		crashes: w.crashes, atStake, fired: ms.some((m) => m.plantFired), ms: Math.round(performance.now() - t0),
	}));
	process.exit(0);
}

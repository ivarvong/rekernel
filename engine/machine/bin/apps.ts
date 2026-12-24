// SPDX-License-Identifier: MIT
// Unmodified arm64 software (guest/build-apps.sh) in the machine. Prints one JSON line of digests.
//   apps.ts run=etcd|redis|sqlite [seed=1] [nodes=3] [n=<work>] [mem=MiB] [jit] [reverse] [verbose] [until=<ms>] [snap=<ms> [branch=<seed>] [save=<file>]] [load=<file>]
import { fileURLToPath } from "node:url";
import { loadImage } from "../src/node.ts";
import { decodeWorld, encodeWorld } from "../src/codec.ts";
import { World, type WorldOptions, type WorldSnapshot } from "../src/world.ts";
import { readFileSync, writeFileSync } from "node:fs";
import { arg, has } from "./mesh.ts";

const build = fileURLToPath(new URL("../guest/build/", import.meta.url));
const what = arg("run", "etcd"), nodes = what === "etcd" ? +arg("nodes", "3") : 1, n = +arg("n", { etcd: "12", redis: "1000", sqlite: "20" }[what] ?? "10");
const data = new Uint8Array(readFileSync(`${build}data.img`)), apps = new Uint8Array(readFileSync(`${build}apps.img`));
const o: WorldOptions = {
	seed: arg("seed", "1"),
	link: { latencyNs: 300_000, jitterNs: 300_000, lossPpm: 2_000, dupPpm: 1_000, delayPpm: 1_000, delayNs: 20_000_000 },
	nodes: Array.from({ length: nodes }, (_, i) => ({
		name: `m${i}`, jit: has("jit"),
		image: loadImage({ initrdExtra: [`${build}test.cpio`], memoryMiB: +arg("mem", what === "etcd" ? "192" : "96"), disks: [{ base: data, size: 256 << 20 }, { base: apps, readOnly: true }], cmdline: `console=hvc0 rdinit=/init run=${what} me=${i} nodes=${nodes} n=${n}` }),
		faults: { preempt: { everyNs: 20_000_000, maxNs: 5_000_000 }, disk: { jitterNs: 200_000 } },
	})),
	onConsole: has("verbose") ? (k, s) => process.stderr.write(nodes > 1 ? s.replace(/^(?=.)/gm, `${k}| `) : s) : undefined,
};
const t0 = performance.now();
let w: World, snap: string | undefined;
if (arg("load") || arg("snap")) {
	let s: WorldSnapshot;
	if (arg("load")) s = decodeWorld(new Uint8Array(readFileSync(arg("load"))), Object.fromEntries(o.nodes.map((x) => [x.name, x.image])));
	else {
		const first = await World.boot(o);
		await first.run({ until: +arg("snap") * 1e6 });
		s = await first.snapshot();
		if (arg("save")) writeFileSync(arg("save"), encodeWorld(s));
		await first.dispose();
	}
	snap = s.digest;
	w = await World.restore(s, { ...o, seed: arg("branch") || undefined });
} else w = await World.boot(o);
w.reverse = has("reverse");
const why = await w.run({ until: +arg("until", "120000") * 1e6, stop: (x) => [...x.state.values()].every((m) => / \d*: done|\w+: done/.test(m.console)) });
const d = await w.digest(), ms = [...w.nodes.values()];
console.log(JSON.stringify({
	why, snap, hash: d.hash, t: d.t, frames: d.frames, windows: w.windows, insns: ms.reduce((s, m) => s + m.icount, 0), trace: ms.map((m) => m.trace.h.hex()), mem: Object.values(d.nodes).map((x) => x.mem),
	said: ms.map((m) => m.console.split("\r\n").filter((l) => /^(etcd|redis|sqlite|SET|INCR|LPUSH|ZADD|total)/.test(l))), exit: ms.map((m) => m.exit?.message), dropped: ms.map((m) => m.stats.telDropped), ms: Math.round(performance.now() - t0),
}));
process.exit(0);

// SPDX-License-Identifier: MIT
// Three Linux machines run an etcd cluster in one Node process, and one of them loses power. Then the same again, in a
// new process, to the same nanosecond and the same byte. README.md shows what it prints.
//
//   node demo/etcd.ts                      the demo: three runs, about 15 seconds after the first download
//   node demo/etcd.ts run seed=2 [fsync] [cut=2700] [until=3500] [verbose] [late]      one run; times in guest milliseconds.
//                                          late: n1's 1,000th look at the clock is 1 ns late, to show that it shows
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync } from "node:zlib";
import { arg, cache, child, fetchAll, flags, fromDeb, get, has, here, known, lib, sha256, store } from "./common.ts";

const self = fileURLToPath(import.meta.url);

/** One run, a function of the seed and of what the command line says. Prints what happened, and a hash of everything there is at the end. */
async function run(): Promise<void> {
	const { cpio } = await import("../engine/machine/guest/mkcpio.ts");
	const { loadImage } = await import("../engine/machine/src/node.ts");
	const { World } = await import("../engine/machine/src/world.ts");
	await get("kernel");
	const files = store("etcd.cpio", cpio([
		{ path: "init", data: readFileSync(`${here}etcd-init`), mode: 0o755 },
		{ path: "bin/etcd", data: fromDeb(await get("etcd"), "./usr/bin/etcd"), mode: 0o755 },
		await lib("libc", "ld-linux-aarch64.so.1"), await lib("libc", "libc.so.6"),
	]));
	const base = new Uint8Array(brotliDecompressSync(readFileSync(`${here}empty-ext4.img.br`)));
	const image = (me: number) => loadImage({
		kernel: `${cache}kernel`, initrdExtra: [files], memoryMiB: 96, disks: [{ base, size: 256 << 20 }],
		cmdline: `console=hvc0 quiet rdinit=/init me=${me} flags=${has("fsync") ? "" : "--unsafe-no-fsync"}`,
	});

	const say = (t: number, s: string): void => console.log(`  ${(t / 1e9).toFixed(6)} s  ${s}`);
	const partial: Record<string, string> = {}, log = createHash("sha256");
	let acknowledged = 0, cuts = 0;
	const world = await World.boot({
		seed: arg("seed", "1"),
		link: { latencyNs: 300_000, jitterNs: 300_000, lossPpm: 2_000 },
		// The clock jumps ahead at random instructions, which interrupts threads at moments that the seed picks.
		nodes: [1, 2, 3].map((i) => ({ name: `n${i}`, image: image(i), plant: has("late") && i === 1 ? { kind: "clock", n: 1000 } : undefined, faults: { preempt: { everyNs: 20_000_000, maxNs: 5_000_000 }, disk: { jitterNs: 200_000 } } })),
		onConsole(name, text, t) {
			log.update(`${name} ${t} ${text}`);
			const lines = ((partial[name] ?? "") + text).split(/\r*\n/);
			partial[name] = lines.pop()!;
			for (const l of lines) {
				if (has("verbose")) { say(t, `${name}| ${l}`); continue; }
				if (l.startsWith("acknowledged")) acknowledged++;
				if (/became leader/.test(l)) say(t, `${name} is elected leader`);
				const back = cuts && /newRaft .*lastindex: (\d+)/.exec(l);
				if (back) say(t, `${name} is back. The last entry in its raft log: ${back[1] === "0" ? "none, the log is empty" : back[1]}`);
				if (/^panic: /.test(l)) say(t, `${name}: ${l}`);
			}
		},
	});
	const cut = +arg("cut", "2700") * 1e6;
	await world.run({ until: cut - 50e6 });
	await world.crashAt("n2", cut);
	await world.run({ until: cut + 10e6, stop: (w) => w.crashes.length > 0 });
	cuts = world.crashes.length;
	say(world.crashes[0]!.at, `n2 loses power. The cluster has confirmed ${acknowledged} writes`);
	await world.run({ until: +arg("until", "3500") * 1e6 });

	const machines = [...world.nodes.values()];
	const state = sha256(JSON.stringify(await world.digest()), log.digest("hex"), ...machines.map((m) => m.u8));
	const panicked = machines.some((m) => /\npanic: /.test(m.console));
	say(world.t, `end: ${machines.reduce((n, m) => n + m.icount, 0).toLocaleString("en")} instructions since the last boots, ${world.frames} network frames${panicked ? "" : ", all three alive"}`);
	console.log(`  state ${state}`);
	process.exit(0);
}

async function demo(): Promise<void> {
	await fetchAll("kernel", "etcd", "libc");
	console.log("\nThree Linux machines in one process, each with etcd 3.4.30, unmodified. etcd runs with --unsafe-no-fsync,\nso it confirms writes that aren't on disk yet.\n\nSeed 1:");
	const a = await child(self, "run", "seed=1");
	console.log("\nSeed 1 again, in a new process:");
	const b = await child(self, "run", "seed=1");
	console.log(a === b ? "  The same to the last byte." : "  NOT THE SAME. That is a bug: please report it, with your CPU and Node version.");
	console.log("\nSeed 1 with fsync, as etcd runs by default:");
	await child(self, "run", "seed=1", "fsync");
	const same = known().has(/state (\w{64})/.exec(a)![1]!);
	console.log(`\nThe first state is ${same ? "also the one" : "NOT the one"} printed in demo/README.md.`);
	process.exitCode = a === b && same ? 0 : 1;
}

const [what, ...rest] = process.argv.slice(2);
await (what !== "run" ? demo() : flags.length > 1 ? child(self, "run", ...rest) : run()).catch((e: Error) => { console.error(e.message); process.exit(1); });

// SPDX-License-Identifier: MIT
// SQLite's WAL-reset race, in the SQLite that Ubuntu 24.04 ships: rows that were confirmed get lost. One Linux machine
// runs up to the moment before, and continues from there with ten seeds. README.md shows what it prints, and explains it.
//
//   node demo/sqlite.ts                       the demo, about 35 seconds after the first download
//   node demo/sqlite.ts run from=1 to=100     Ubuntu's library, seeds 1 to 100
//   node demo/sqlite.ts control to=100        the library in control/: each seed without and with the check that fixed the bug
//        every=150 max=100                    how often the CPU is taken away, and for how long at most, in microseconds
//        calm                                 it never is
//        boot=1                               the seed of the machine up to the snapshot
//        disk                                 the database is on an ext4 disk, not in a RAM disk
//        time, verbose                        how much of the time a program ran, and what a fork costs; everything the machine prints
//        late                                 the machine's 5,000th look at the clock is 1 ns late, to show that it shows
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync } from "node:zlib";
import { arg, cache, child, fetchAll, flags, fromDeb, get, has, here, lib, sha256, store } from "./common.ts";

const self = fileURLToPath(import.meta.url);
const GOOD = "1000 rows confirmed. Afterwards: 1000 rows, integrity check: ok";

/** The machine just before the two shells start, and how to go on from there. */
async function prepare(control: boolean) {
	const { cpio } = await import("../engine/machine/guest/mkcpio.ts");
	const { loadImage } = await import("../engine/machine/src/node.ts");
	const { Machine } = await import("../engine/machine/src/machine.ts");
	await get("kernel");
	const library = control ? { path: "lib/libsqlite3.so.0", data: brotliDecompressSync(readFileSync(`${here}control/libsqlite3.so.br`)), mode: 0o755 } : await lib("sqlite", "libsqlite3.so.0.8.6", "libsqlite3.so.0");
	const files = store(`${control ? "control" : "sqlite"}.cpio`, cpio([
		{ path: "init", data: readFileSync(`${here}sqlite-init`), mode: 0o755 },
		{ path: "bin/sqlite.sh", data: readFileSync(`${here}sqlite.sh`), mode: 0o755 },
		{ path: "bin/sqlite3", data: fromDeb(await get("sqlite-shell"), "./usr/bin/sqlite3"), mode: 0o755 },
		library,
		await lib("libc", "ld-linux-aarch64.so.1"), await lib("libc", "libc.so.6"), await lib("libc", "libm.so.6"),
		await lib("readline", "libreadline.so.8.2", "libreadline.so.8"), await lib("tinfo", "libtinfo.so.6.4", "libtinfo.so.6"), await lib("zlib", "libz.so.1.3", "libz.so.1"),
	]));
	const disks = has("disk") ? [{ base: new Uint8Array(brotliDecompressSync(readFileSync(`${here}empty-ext4.img.br`))), size: 256 << 20 }] : [];
	const image = loadImage({ kernel: `${cache}kernel`, initrdExtra: [files], memoryMiB: 96, disks, cmdline: "console=hvc0 quiet rdinit=/init" });

	const start = await Machine.boot({ image, seed: arg("boot", "1"), trace: false });
	await start.run({ console: /ready/, until: 60e9 });
	const wanted = `${sha256(library.data)}  /lib/libsqlite3.so.0`;
	if (!start.console.includes(wanted)) throw new Error(`The shell in the machine doesn't use the library that this is meant to test.\nWanted: ${wanted}\nConsole: ${start.console}`);
	const clock = performance.now(), before = await start.snapshot(), took = performance.now() - clock, from = { insns: start.icount, t: start.vtime };
	start.dispose();

	// Whoever has the CPU keeps it for 150 microseconds on average, and then nobody has it for up to 100, 50 on average.
	const faults = has("calm") ? undefined : { preempt: { everyNs: +arg("every", "150") * 1e3, maxNs: +arg("max", "100") * 1e3 } };
	const cost = { snapshot: took, restore: 0, restores: 0, MB: (before.data.length + before.pages.byteLength) / 1e6 };
	const go = async (seed: number, saltCheck = "0") => {
		let raced = 0, atRace = 0;
		const clock = performance.now(), m = await Machine.restore(before, {
			image, seed, trace: false, faults, plant: has("late") ? { kind: "clock", n: 5000 } : undefined,
			onConsole(text, t) { if (!raced && text.includes("stale checkpoint")) { raced = t; atRace = m.icount; } },
		});
		cost.restore += performance.now() - clock; cost.restores++;
		m.input(`${saltCheck}\n`);
		await m.run({ console: /done/, until: 600e9 });
		const result = /\d* rows confirmed.*/.exec(m.console)?.[0].trim() ?? `no result: ${m.console.slice(-200)}`;
		const out = { result, raced, atRace, insns: m.icount - from.insns, ns: m.vtime - from.t, state: sha256(JSON.stringify(m.digest()), m.console, m.u8).slice(0, 16) };
		if (has("verbose")) console.log(m.console);
		m.dispose();
		return out;
	};
	return { go, cost };
}
const seeds = function* () { for (let s = +arg("from", "1"); s <= +arg("to", "10"); s++) yield s; };
const percent = (x: number): string => `${(100 * x).toFixed(0)}%`;

/** Ubuntu's SQLite, one line for each seed. */
async function run(): Promise<void> {
	const { go, cost } = await prepare(false);
	let damaged = 0, n = 0, insns = 0, ns = 0;
	for (const seed of seeds()) {
		const r = await go(seed);
		console.log(`  seed ${String(seed).padEnd(3)} state ${r.state}  ${r.result}`);
		n++; insns += r.insns; ns += r.ns;
		if (r.result !== GOOD) damaged++;
	}
	if (n > 1) console.log(`  ${damaged} of ${n} runs ended with a damaged database`);
	if (has("time")) console.log(`  a program was running for ${percent(insns / ns)} of the time`);
	if (has("time")) console.log(`  a snapshot: ${cost.snapshot.toFixed(0)} ms, ${cost.MB.toFixed(1)} MB. A machine from it: ${(cost.restore / cost.restores).toFixed(0)} ms`);
	process.exit(0);
}

/** The same source built with a switch, control/: every seed once as 3.45.1 is, and once with the check that fixed it. */
async function control(): Promise<void> {
	const { go } = await prepare(true);
	let n = 0, reached = 0, off = 0, on = 0, elsewhere = 0, unlike = 0;
	for (const seed of seeds()) {
		const a = await go(seed, "0"), b = await go(seed, "1");
		n++;
		if (a.raced) reached++; else if (a.result !== GOOD) elsewhere++;
		if (a.result !== GOOD) off++;
		if (b.result !== GOOD) on++;
		if (a.raced !== b.raced || a.atRace !== b.atRace || (!a.raced && (a.insns !== b.insns || a.ns !== b.ns))) unlike++;
		const word = (r: string): string => (r === GOOD ? "ok" : "damaged");
		console.log(`  seed ${String(seed).padEnd(3)} ${a.raced ? `race at ${(a.raced / 1e9).toFixed(6)} s` : "no race         "}   without the check: ${word(a.result).padEnd(7)}   with it: ${word(b.result)}`);
	}
	console.log(`  ${reached} of ${n} seeds reach the race. Damaged without the check: ${off}, of which ${elsewhere} without the race. Damaged with it: ${on}`);
	console.log(unlike ? `  In ${unlike} pairs the two runs parted before the race. That is a bug: please report it.` : "  In every pair the two runs are at the same nanosecond and the same count of instructions when they reach the race");
	process.exit(unlike ? 1 : 0);
}

async function demo(): Promise<void> {
	await fetchAll("kernel", "libc", "sqlite", "sqlite-shell", "readline", "tinfo", "zlib");
	console.log(`
SQLite 3.45.1 as Ubuntu 24.04 ships it. One process inserts 1,000 rows, another runs "pragma wal_checkpoint".
Each run continues from the same snapshot, with other interruptions:
`);
	const a = await child(self, "run"), line = a.split("\n").find((l) => l.includes("seed ") && !l.endsWith(GOOD));
	if (!line) throw new Error("No run damaged its database, and 6 of 10 should. Please report it, with your CPU and Node version.");
	const seed = /seed (\d+)/.exec(line)![1];
	console.log(`\nSeed ${seed} again, in a new process:`);
	const again = (await child(self, "run", `from=${seed}`, `to=${seed}`)).trimEnd() === line;
	console.log(again ? "  The same state." : "  NOT THE SAME. That is a bug: please report it, with your CPU and Node version.");
	console.log("\nThe same source with a switch at the race. Each seed runs twice, without and with the check that fixed the bug:");
	const b = await child(self, "control");
	const page = readFileSync(`${here}README.md`, "utf8"), same = page.includes(a) && page.includes(b);
	console.log(`\nThese results are ${same ? "also the ones" : "NOT the ones"} in demo/README.md.`);
	process.exitCode = again && same ? 0 : 1;
}

const [what, ...rest] = process.argv.slice(2);
await (what !== "run" && what !== "control" ? demo() : flags.length > 1 ? child(self, what, ...rest) : what === "run" ? run() : control()).catch((e: Error) => { console.error(e.message); process.exit(1); });

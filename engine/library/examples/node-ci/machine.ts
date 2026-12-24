// SPDX-License-Identifier: MIT
// The machine that runs the tests, the same in Node, in a Durable Object and in a browser.
import { type Faults, type Paged, type Snapshot, type Watch, type World, NotReached, boot, defineWorld, printed } from "rekernel";

// Runs at boot. /data is the disk that image.ts made.
const up = `cd /data
mount -t proc proc proc; mount -t devtmpfs dev dev; mount -t tmpfs -o mode=1777 tmpfs tmp
mkfifo tmp/go
export HOME=/root PATH=/usr/local/bin:/usr/bin:/bin NODE_ENV=test CI=true
chroot . /bin/sh -c 'cd /app && exec node $NODE_CI_FLAGS /ci/run.mjs' 2>&1
echo "node-ci: exit $?"
`;

export interface Settings { /** MiB. 64 is enough for a small project, and fits into a Durable Object. */ memory?: number; /** For Node. */ flags?: string; env?: Record<string, string>; /** Compile hot code: faster at long computing, and not possible in a Worker. */ jit?: boolean }
/** `disk`: what image.ts made. */
export const machine = (disk: Uint8Array | Paged, o: Settings = {}) => defineWorld({
	machines: { ci: { disk, memory: o.memory ?? 64, files: { "/bin/up": up }, run: "up", env: { ...o.env, NODE_CI_FLAGS: o.flags ?? "" }, ...(o.jit ? { jit: true } : {}) } },
	watch: { calls: false, keep: 0 },
});
// Swap, as in unkernel-worker: a file that takes no room before it is used, and in front of it a tenth of the memory for pages that lz4 makes smaller.
// Linux starts to make room earlier than it would, since a small machine that waits for its disk has nothing left to give, and kills Node.
const swapOn = (MiB: number): string => `cd /data && fallocate -l ${MiB}M .swap && chmod 600 .swap && mkswap .swap > /dev/null && swapon .swap
z=/sys/module/zswap/parameters; echo lz4 > $z/compressor; echo 10 > $z/max_pool_percent; echo N > $z/shrinker_enabled; echo 1 > $z/enabled
free=$(($(awk '/^MemTotal/ { print $2 }' /proc/meminfo) / 12)); [ $free -ge 4096 ] || free=4096; [ $free -le 8192 ] || free=8192
cd /proc/sys/vm && echo $free > min_free_kbytes && echo 200 > watermark_scale_factor && echo 100 > swappiness
`;
/** About every 5 ms the whole machine stands still for up to 10, as a busy computer's does. This is what makes a flaky test fail. */
const PAUSES: Record<string, Faults> = { ci: { interrupt: { every: "5ms", upTo: "10ms" } } };

/** A machine in which Node has started and waits for a test file. `swap`: MiB of it, on the disk. */
export async function ready(spec: ReturnType<typeof machine>, swap = 512): Promise<Snapshot> {
	await using w = await boot({ ...spec, seed: "node-ci" });
	await w.waitFor(printed("node-ci: ready"), { for: "60s" });
	await w.exec("ci", "sync; echo 3 > /proc/sys/vm/drop_caches"); // files that can be read again needn't be in the snapshot
	if (swap) { const { code, output } = await w.exec("ci", swapOn(swap)); if (code) throw new Error(`no swap: ${output}`); }
	return await w.snapshot(); // `await`, or the machine is gone before it is taken
}

let last: World | undefined;
export interface Result { file: string; seed?: string; ok: boolean; /** What the tests printed. */ output: string; /** Virtual time that the file took, in ms. */ ms: number; /** Of the whole machine at the end. Equal digests, equal runs. */ digest: string }
/** Run one test file in a copy of the machine. With a `seed`, it meets pauses and random numbers of its own. The same file and seed give the same result, always. `look`: gets the machine before it starts. */
export async function runFile(from: Snapshot, file: string, seed?: string, o: { watch?: Watch; look?: (w: World) => void } = {}): Promise<Result> {
	// The machine of the last file gives its memory to this one's: in a Durable Object there is no room for two.
	const into = last; last = undefined;
	const w = await from.branch({ ...(seed === undefined ? {} : { seed, faults: PAUSES }), watch: o.watch, ...(into ? { into } : {}) });
	const lines: string[] = [], began = w.t;
	let code = -1;
	w.on("output", (e) => { const m = /^node-ci: exit (\d+)$/.exec(e.text); if (m) code = Number(m[1]); else lines.push(e.text); });
	o.look?.(w);
	// The date goes on by two hours, since OpenSSL draws new random numbers only if an hour has passed.
	await w.exec("ci", `date -s @$(($(date +%s) + 7200)) > /dev/null; echo '/app/${file.replaceAll("'", "'\\''")}' > /data/tmp/go`);
	if (code < 0) try { await w.waitFor(printed(/^node-ci: exit /), { for: "600s" }); } catch (e) { if (!(e instanceof NotReached)) throw e; lines.push("node-ci: not finished after 600 s of virtual time"); }
	last = w;
	return { file, seed, ok: code === 0, output: lines.join("\n"), ms: Math.round((w.t - began) / 1e6), digest: await w.digest() };
}

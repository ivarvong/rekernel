// SPDX-License-Identifier: MIT
// One program in the machine, with a small init around it. What the tests and the command line share.
import { readFileSync } from "node:fs";
import { cpio } from "../.machine/guest/mkcpio.ts";
import { Machine, type MachineOptions } from "../.machine/src/machine.ts";
import { loadImage } from "../.machine/src/node.ts";
import { Observer, type ObserverOptions } from "../src/observer.ts";
import { loadRecorder, OBSERVER_KERNEL } from "../src/node.ts";

export const arg = (k: string, d = ""): string => process.argv.slice(2).find((a) => a.startsWith(`${k}=`))?.slice(k.length + 1) ?? d;
/** seeds=3 or seeds=1-6. None is an error: a test that ran nothing must not say OK. */
export const seedsOf = (d: string): number[] => {
	const [a, b = a] = arg("seeds", d).split("-").map(Number), l = Number.isInteger(a) && Number.isInteger(b) ? Array.from({ length: Math.max(0, b! - a! + 1) }, (_, i) => a! + i) : [];
	if (!l.length) { console.error(`NOT CHECKED: seeds=${arg("seeds", d)} names no seed`); process.exit(2); }
	return l;
};
export const has = (k: string): boolean => process.argv.includes(k);

const init = (cmd: string): string => `#!/bin/busybox sh
export PATH=/bin
mount -t devtmpfs devtmpfs /dev; mount -t proc proc /proc; mount -t tmpfs tmpfs /run
exec </dev/hvc0 >/dev/hvc0 2>&1
${cmd}
echo "init: done $?"
while :; do sleep 60; done
`;
export interface RunOptions { files: Record<string, Uint8Array | string>; cmd: string; seed?: string | number; observe?: Omit<ObserverOptions, "recorder"> | false; wrap?: (o: any) => any; machine?: Partial<MachineOptions>; memoryMiB?: number; until?: number; kernel?: string; disks?: any[] }
/** The kernel's own base archive with these files and an init that runs `cmd` after it. */
export function initrd(files: Record<string, Uint8Array | string>, cmd: string, base: Uint8Array = loadImage({ kernel: OBSERVER_KERNEL }).initrd!): Uint8Array {
	const more = cpio([{ path: "init", mode: 0o755, data: new TextEncoder().encode(init(cmd)) }, ...Object.entries(files).map(([path, f]) => ({ path: path.replace(/^\//, ""), mode: 0o755, data: typeof f === "string" ? new Uint8Array(readFileSync(f)) : f }))]);
	const at = (base.length + 3) & ~3, out = new Uint8Array(at + more.length);
	out.set(base); out.set(more, at);
	return out;
}
export async function run(o: RunOptions): Promise<{ m: Machine; rec: Observer | undefined; ms: number }> {
	const image = loadImage({ kernel: o.kernel ?? OBSERVER_KERNEL, memoryMiB: o.memoryMiB ?? 64, disks: o.disks });
	(image as any).exact = true;
	image.initrd = initrd(o.files, o.cmd, image.initrd);
	const rec = o.observe === false ? undefined : new Observer({ recorder: loadRecorder(), ...o.observe });
	const m = await Machine.boot({ image, seed: o.seed ?? 1, observer: rec && (o.wrap ? o.wrap(rec) : rec), faults: { preempt: { everyNs: 2_000_000, maxNs: 1_000_000 } }, ...o.machine });
	const t = performance.now();
	await m.run({ console: /init: done \d+/, until: o.until ?? 60e9 });
	rec?.finish();
	return { m, rec, ms: performance.now() - t };
}

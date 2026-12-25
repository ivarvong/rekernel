// SPDX-License-Identifier: MIT
// What each kernel costs, on an idle computer: node cost.ts KERNEL... (default: rekernel's own). The least of ROUNDS (5) for each, in milliseconds of this computer.
import { boot, loadKernel, type Watch } from "../src/node.ts";
const rounds = Number(process.env.ROUNDS ?? 5), rows: string[][] = [["", "up", "compute", "100 processes", "4,000 writes", "ping 300", "snapshot", "copy", "MB"]], burn = new URL("../test/burn/burn", import.meta.url), { readFileSync } = await import("node:fs");
const least = (x: number[]): string => Math.min(...x).toFixed(0);
for (const folder of process.argv.length > 2 ? process.argv.slice(2) : [undefined]) {
	const kernel = await loadKernel(folder), bsd = kernel.os === "freebsd", program = readFileSync(bsd ? `${burn.pathname}-freebsd` : burn), name = kernel.name ?? "rekernel's own";
	for (const [how, watch] of [["not watched", { calls: false }], ["calls", {}], ["calls, profile", { profile: 10_000 }]] as [string, Watch][]) {
		const t: number[][] = Array.from({ length: 7 }, () => []); let size = 0;
		for (let r = 0; r < rounds; r++) {
			let at = performance.now(); const lap = (i: number): void => { const now = performance.now(); t[i]!.push(now - at); at = now; };
			await using w = await boot({ kernel, seed: r + 1, machines: { m: { files: { "/bin/burn": program }, disk: true }, n: {} }, watch });
			await w.exec("m", "true"); await w.exec("n", "true"); lap(0);
			await w.exec("m", "burn"); lap(1);
			await w.exec("m", "i=0; while [ $i -lt 100 ]; do i=$((i+1)); sleep 0; done"); lap(2);
			await w.exec("m", "dd if=/dev/zero of=/data/x bs=512 count=4000 2>/dev/null"); lap(3);
			await w.exec("m", "ping -c 300 -i 0.001 n > /dev/null"); lap(4);
			const s = await w.snapshot(); lap(5);
			size = s.encode().length; at = performance.now();
			await using b = await s.branch(); await b.run({ for: 1 }); lap(6);
		}
		rows.push([`${name}, ${how}`, ...t.map(least), (size / 1e6).toFixed(0)]);
	}
}
for (const r of rows) console.log(r.map((x, i) => (i ? x.padStart(14) : x.padEnd(42))).join(""));

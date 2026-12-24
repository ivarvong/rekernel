// SPDX-License-Identifier: MIT
import { existsSync, readFileSync } from "node:fs";
import { boot as bootAny, type BootOptions, type World, type WorldSpec, loadKernel } from "../src/node.ts";
import { join } from "../src/guest.ts";

const at = (f: string): Uint8Array => {
	const u = new URL(`../examples/${f}`, import.meta.url);
	if (!existsSync(u)) throw new Error(`NOT CHECKED: run test/build.sh first (${f} is missing)`);
	return readFileSync(u);
};
export const kv = at("kv/kv"), flakyTest = at("flaky/flaky.test"), guest = at("../test/guest/guest"), burn = at("../test/burn/burn"), burnPie = at("../test/burn/burn-pie");
export const boot = (o: BootOptions): Promise<World> => bootAny(o);

/** Threads that race, disk writes, and a program that writes to the network, with every kind of fault. */
export const busy = (): WorldSpec => ({
	machines: {
		server: { files: { "/bin/kv": kv, "/bin/flaky.test": flakyTest, "/etc/app.conf": "x\n" }, run: "kv /data/log", disk: true, env: { GOMAXPROCS: "4" }, faults: { interrupt: { every: "2ms", upTo: "1ms" }, disk: { jitter: "100us", slow: { chance: 0.02, upTo: "5ms" } } } },
		client: { run: "until wget -q -O /dev/null http://server:8080/; do sleep 0.01; done; echo connected; i=0; while i=$((i + 1)); do wget -q -O /dev/null -T 1 --post-data v$i http://server:8080/k$i && echo confirmed $i; done", faults: { interrupt: { every: "5ms", upTo: "1ms" } } },
	},
	network: { latency: "150us", jitter: "300us", loss: 0.01, duplicate: 0.01, slow: { chance: 0.01, upTo: "3ms" }, links: { "client>server": { loss: 0.02 } } },
});
export const one = (): WorldSpec => ({ machines: { m: { files: { "/bin/kv": kv, "/bin/flaky.test": flakyTest, "/etc/app.conf": "x\n" }, run: "kv /data/log", disk: true, env: { GOMAXPROCS: "4" }, faults: { interrupt: { every: "2ms", upTo: "1ms" }, disk: { jitter: "100us" } } } } });
/** What happens to it in the tests below: commands, a power cut that is planned and one that is sudden, a partition. */
export async function drive(w: World, stops: () => number[] = () => []): Promise<World> {
	const server = w.machines[0]!, two = w.machines.length > 1;
	const to = async (t: number): Promise<void> => { for (const s of stops().map((x) => Math.floor(w.t + x * (t - w.t))).sort((a, b) => a - b)) await w.run({ until: s }); await w.run({ until: t }); };
	await to(12e6);
	await w.exec(server, "for i in 1 2 3; do wget -q -O - --post-data x$i http://127.0.0.1:8080/x$i; done; flaky.test; true");
	await w.powerCut(server, { at: w.t + 2_345_678 });
	await to(w.t + 10e6);
	if (two) { await w.partition("client", "server", { oneWay: true }); await to(w.t + 5e6); await w.heal(); }
	await to(w.t + 6e6);
	await w.powerCut(server, { mode: "drop" });
	await to(w.t + 15e6);
	return w;
}
export const state = async (w: World): Promise<string> => JSON.stringify([w.t, await w.digests(), await w.digest()]);
/** The busybox of the kernel's own first files. */
export function busybox(): Uint8Array {
	const b = new Uint8Array(WebAssembly.Module.customSections(kernelModule, "unkernel.initrd")[0]!), dec = new TextDecoder(), hex = (o: number, i: number): number => parseInt(dec.decode(b.subarray(o + 6 + 8 * i, o + 14 + 8 * i)), 16);
	for (let o = 0; dec.decode(b.subarray(o, o + 5)) === "07070"; ) {
		const size = hex(o, 6), data = (o + 110 + hex(o, 11) + 3) & ~3;
		if (dec.decode(b.subarray(o + 110, o + 110 + hex(o, 11) - 1)).endsWith("bin/busybox") && size) return b.slice(data, data + size);
		o = (data + size + 3) & ~3;
	}
	throw new Error("no busybox");
}
const kernelModule = (await loadKernel()).module;
/** A tar archive of files with mode 755. */
export const tar = (files: Record<string, string | Uint8Array>): Uint8Array => join([...Object.entries(files).flatMap(([name, x]) => {
	const data = typeof x === "string" ? new TextEncoder().encode(x) : x, h = new Uint8Array(512), put = (s: string, o: number): void => h.set(new TextEncoder().encode(s), o);
	put(name, 0); put("0000755", 100); put(data.length.toString(8).padStart(11, "0"), 124); put("0", 156); put("ustar", 257);
	return [h, data, new Uint8Array(-data.length & 511)];
}), new Uint8Array(1024)]);

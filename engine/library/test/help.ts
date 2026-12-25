// SPDX-License-Identifier: MIT
import { existsSync, readFileSync } from "node:fs";
import { boot as bootAny, type BootOptions, type World, type Time, type Watch, type WorldSpec, loadKernel, ns } from "../src/node.ts";
import { join } from "../src/guest.ts";

const kernel = await loadKernel();
const file = (f: string): Uint8Array => {
	const u = new URL(`../examples/${f}${kernel.os === "linux" ? "" : `-${kernel.os}`}`, import.meta.url);
	if (!existsSync(u)) throw new Error(`NOT CHECKED: run test/build.sh first (${f} is missing)`);
	return readFileSync(u);
};
export const kv = file("kv/kv"), draw = file("../test/draw/draw"), flakyTest = file("flaky/flaky.test"), guest = file("../test/guest/guest"), burn = file("../test/burn/burn"), burnPie = file("../test/burn/burn-pie");
/** The times in these tests are for rekernel's own kernel, which starts its first program after 2.2 ms. The others take longer to get there, and longer still with a disk and interruptions: by so much, in ns. */
export const BOOT = kernel.whole ? await (async () => { await using w = await bootAny({ machines: { m: { run: "echo" } } }); return Math.round(1.7 * (await w.waitFor((e) => e.type === "start")).t); })() : 0;
/** A time that counts from the start of the machine. */
export const whenUp = (t: Time): number => ns(t) + BOOT;
/** The user's disk, as the system names it. */
export const DISK = kernel.whole ? (kernel.os === "freebsd" ? "/dev/vtbd2" : "/dev/vda") : "/dev/wda";
/** Comparisons can't be watched on every kernel (Kernel.lacks). There, the rest of such a test still counts. */
export const closer = (w: Watch): Watch => (kernel.lacks?.["watch.compare"] ? { ...w, compare: undefined } : w);
/** So much memory, and what a kernel needs more than rekernel's own. */
export const mib = (n: number): number => n + (kernel.whole ? kernel.whole.json.memory - 96 : 0);
// The commands of rekernel's own files are BusyBox's. FreeBSD has its own, by other names or with other options.
export const FREEBSD = kernel.os === "freebsd";
/** The machine ends. */
export const OFF = FREEBSD ? "halt -lqpn" : "poweroff -f";
/** The kernel panics. */
export const PANIC = FREEBSD ? "sysctl debug.kdb.panic=1" : "echo c > /proc/sysrq-trigger";
/** The program behind the shell. */
export const SH = FREEBSD ? "/bin/sh" : "/bin/busybox";
/** `true` as a file. */
export const TRUE = FREEBSD ? "/usr/bin/true" : "/bin/true";
/** The program behind `sleep`, and the first half of the command for a nap of so many microseconds. */
export const SLEEP = FREEBSD ? "/bin/sleep" : "/bin/busybox";
export const nap = (us: number): string => (FREEBSD ? `sleep ${us / 1e6}` : `usleep ${us}`);
/** An HTTP request, whose answer is printed. FreeBSD's fetch can't post. */
export const post = (host: string, port: number, path: string, data: string, more = "-O -"): string => (FREEBSD ? `printf 'POST ${path.replace(/\$(\w+)/g, "%s")} HTTP/1.0\\r\\nContent-Length: %d\\r\\n\\r\\n%s' ${(path.match(/\$\w+/g) ?? []).join(" ")} $(printf %s ${data} | wc -c) ${data} | nc -N -w 1 ${host} ${port} ${more === "-O -" ? "| tail -1" : "| grep -q ' 200 '"}` : `wget -q ${more} --post-data ${data} http://${host}:${port}${path}`);
export const get = (host: string, port: number, path: string, more = "-O -"): string => (FREEBSD ? `fetch -q ${more.replace("-O", "-o")} http://${host}:${port}${path}` : `wget -q ${more} http://${host}:${port}${path}`);
export const boot = (o: BootOptions): Promise<World> => bootAny(o);

/** Threads that race, disk writes, and a program that writes to the network, with every kind of fault. */
export const busy = (): WorldSpec => ({
	machines: {
		server: { files: { "/bin/kv": kv, "/bin/flaky.test": flakyTest, "/etc/app.conf": "x\n" }, run: "kv /data/log", disk: true, env: { GOMAXPROCS: "4" }, faults: { interrupt: { every: "2ms", upTo: "1ms" }, disk: { jitter: "100us", slow: { chance: 0.02, upTo: "5ms" } } } },
		client: { run: `until ${get("server", 8080, "/", "-O /dev/null")}; do sleep 0.01; done; echo connected; i=0; while i=$((i + 1)); do ${post("server", 8080, "/k$i", "v$i", "-O /dev/null -T 1")} && echo confirmed $i; done`, faults: { interrupt: { every: "5ms", upTo: "1ms" } } },
	},
	network: { latency: "150us", jitter: "300us", loss: 0.01, duplicate: 0.01, slow: { chance: 0.01, upTo: "3ms" }, links: { "client>server": { loss: 0.02 } } },
});
export const one = (): WorldSpec => ({ machines: { m: { files: { "/bin/kv": kv, "/bin/flaky.test": flakyTest, "/etc/app.conf": "x\n" }, run: "kv /data/log", disk: true, env: { GOMAXPROCS: "4" }, faults: { interrupt: { every: "2ms", upTo: "1ms" }, disk: { jitter: "100us" } } } } });
/** What happens to it in the tests below: commands, a power cut that is planned and one that is sudden, a partition. */
export async function drive(w: World, stops: () => number[] = () => []): Promise<World> {
	const server = w.machines[0]!, two = w.machines.length > 1;
	const to = async (t: number): Promise<void> => { for (const s of stops().map((x) => Math.floor(w.t + x * (t - w.t))).sort((a, b) => a - b)) await w.run({ until: s }); await w.run({ until: t }); };
	await to(whenUp(12e6));
	await w.exec(server, `for i in 1 2 3; do ${post("127.0.0.1", 8080, "/x$i", "x$i")}; done; flaky.test; true`);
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
	const b = kernel.whole?.files["programs.cpio"] ?? new Uint8Array(WebAssembly.Module.customSections(kernel.module, "unkernel.initrd")[0]!), dec = new TextDecoder(), hex = (o: number, i: number): number => parseInt(dec.decode(b.subarray(o + 6 + 8 * i, o + 14 + 8 * i)), 16);
	for (let o = 0; dec.decode(b.subarray(o, o + 5)) === "07070"; ) {
		const size = hex(o, 6), data = (o + 110 + hex(o, 11) + 3) & ~3;
		if (dec.decode(b.subarray(o + 110, o + 110 + hex(o, 11) - 1)).endsWith("bin/busybox") && size) return b.slice(data, data + size);
		o = (data + size + 3) & ~3;
	}
	throw new Error("no busybox");
}
/** A tar archive of files with mode 755. */
export const tar = (files: Record<string, string | Uint8Array>): Uint8Array => join([...Object.entries(files).flatMap(([name, x]) => {
	const data = typeof x === "string" ? new TextEncoder().encode(x) : x, h = new Uint8Array(512), put = (s: string, o: number): void => h.set(new TextEncoder().encode(s), o);
	put(name, 0); put("0000755", 100); put(data.length.toString(8).padStart(11, "0"), 124); put("0", 156); put("ustar", 257);
	return [h, data, new Uint8Array(-data.length & 511)];
}), new Uint8Array(1024)]);
/** A root file system of the user's own, with a shell that needs nothing else, and these files. */
export async function ownRoot(files: Record<string, string>): Promise<Uint8Array> {
	if (!FREEBSD) return tar({ "bin/sh": busybox(), ...files });
	// FreeBSD's shell has shared libraries. The machine packs them itself.
	await using w = await bootAny({ machines: { m: {} } });
	const { output } = await w.exec("m", "cd /; tar -cf - bin/sh $(ldd -f '%p ' bin/sh) libexec/ld-elf.so.1 2>/dev/null | base64", { for: "10min" });
	return join([tar(files).subarray(0, -1024), new Uint8Array(Buffer.from(output, "base64"))]);
}

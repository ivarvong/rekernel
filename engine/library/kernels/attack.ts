// SPDX-License-Identifier: MIT
// The disk that the library serves, against drivers that keep to Virtio and drivers that don't. The guest is the bare kernel of engine/multi-os/machine/attack,
// which finds its disk by itself. What a broken driver asks for must neither stop the host nor reach anything outside the guest's memory.
// Parts from 200 on are hostile.c: what the host itself does meanwhile, with its memory above all.
//   node attack.ts KERNEL-FOLDER k.bin h.bin [PART,...]       (attack.sh makes both)
import { readFileSync } from "node:fs";
import { WholeMachine } from "../../machine/src/whole.ts";
import { loadKernel } from "../src/node.ts";
const [folder, bin, bin2, parts] = process.argv.slice(2), kernel = await loadKernel(folder);
let bad = 0;
for (const part of parts ? parts.split(",").map(Number) : [100, 101, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 200, 201, 202, 203]) {
	const hostile = part >= 200, k = readFileSync(hostile ? bin2! : bin!), sent: [n: number, t: number][] = []; let most = 0;
	k.writeUInt16LE(part, 8);
	let said = ""; const says = (right: boolean, what: string): void => { said += `${right ? "" : "WRONG "}the host: ${what}\n`; if (right) console.log(`  the host: ${what}`); };
	const m: WholeMachine = await WholeMachine.boot({ seed: 1, faults: { disk: { readNs: hostile ? 1e6 : 1000, writeNs: hostile ? 1e5 : 1000, flushNs: 1000, jitterNs: 1 } }, onConsole: (s) => { said += s; }, ...(hostile ? { net: { mac: new Uint8Array([2, 0, 0, 0, 0, 1]), send: (f: Uint8Array, t: number) => { sent.push([f.length, t]); } }, onDevice: () => { most = Math.max(most, m!.queue.h.reduce((n, e) => n + ((e.data as Uint8Array | undefined)?.length ?? 0), 0)); } } : {}), image: {
		kernel: null, kernelId: "attack", hash: kernel.hash, exact: true, memoryMiB: 512, disks: [{ base: new Uint8Array(2 ** 20).fill(hostile ? 0x5a : 0), size: hostile ? 2 ** 26 : 2 ** 20 }],
		whole: { os: "none", name: "attack", machine: kernel.module, kernel: new Uint8Array(k), hooks: {}, args: [], uart: undefined, onPanic: undefined },
	} } as any);
	let why = "";
	try { why = await m.run({ until: Number(process.env.UNTIL ?? 60e9) }); } catch (e) { why = String(e); }
	if (part === 200) says(most <= 2 ** 29 && most > 2 ** 28, `${most} bytes of writes were under way`);
	// 64 MiB wait at most, and 64 bytes go each nanosecond.
	if (part === 201) { const all = sent.reduce((n, [b]) => n + b, 0), [first, last] = [sent[0]![1], sent.at(-2)![1]]; says(all > 2 ** 26 - 60000 && all <= 2 ** 26 + 64 * (last - first) + 100 && sent.at(-1)![0] === 100, `${all} bytes left in ${sent.length} frames`); }
	if (part === 202) says(String(sent.map(([n]) => n)) === "14,60,65549", `frames of ${sent.map(([n]) => n)} bytes left`);
	const total = /^total: .*$/m.exec(said)?.[0], wrong = said.match(/^WRONG.*$/gm) ?? [], ok = !!total && / 0 wrong/.test(total) && !wrong.length && (!m.exit || m.exit.kind === "halt");
	bad += ok ? 0 : 1;
	console.log(`part ${part}: ${total ?? "STOPPED BEFORE ITS END"}${ok ? "" : `\n${wrong.join("\n")}\n${why} ${JSON.stringify(m.exit)}\n${said.slice(-600)}`}`);
	m.dispose();
}
console.log(bad ? `${bad} parts are wrong` : "nothing wrong");
process.exitCode = bad ? 1 : 0;

// SPDX-License-Identifier: MIT
// FreeBSD's stock kernel and programs in the machine.   node freebsd.mjs [SEED] ['COMMAND']
import fs from "node:fs"; import { Machine, show } from "./host.mjs";
const dir = process.env.TRIAL ?? "/tmp/w"; let files;
const read = () => files ??= [process.env.KERNEL ?? `${dir}/r145/boot/kernel/kernel`, `${dir}/g.dtb`, process.env.DISK ?? `${dir}/fbsd.img`].map((f) => fs.readFileSync(f));
/** Boots with a command for the guest's /etc/rc, or without one: then it prints READY and waits for a line. */
export const boot = (seed, command, { ram = 256 << 20, env = [], disk } = {}) => {
	const short = command && command.length < 100, all = ["vfs.root.mountfrom=ufs:/dev/vtbd0", ...env, ...(short ? [`rekernel.run=${command}`] : [])];
	const m = Machine.boot(seed, { ram, files: [...read().slice(0, 2), disk ?? files[2], Buffer.from(`${all.join("\0")}\0\0`)] });
	if (command && !short) { m.until("READY"); type(m, command); } // the kernel's environment takes 128 bytes a line
	return m;
};
export const type = (m, line) => { for (const b of Buffer.from(`${line}\n`)) m.x.type_byte(b); };
/** What the command printed. */
export const said = (m) => m.console.replace(/\r/g, "").replace(/^[\s\S]*?(READY\n|unblocking device\.\n)/, "").replace(/\nWaiting \(max[\s\S]*/, "");
if (import.meta.filename === process.argv[1]) {
	const [seed = 1, command = "uname -a"] = process.argv.slice(2); const t0 = performance.now(), m = boot(Number(seed), command); m.run(1e13);
	console.log(said(m)); console.error(show(m.state()), m.why, `${((performance.now() - t0) / 1000).toFixed(1)} s`);
}

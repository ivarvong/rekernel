// SPDX-License-Identifier: MIT
// Rules for system calls: what a program may ask the kernel for, and what it is told instead. The program and the kernel don't change.   node examples/rules.ts
import { CALLS, boot, explain } from "rekernel";

const world = await boot({
	machines: {
		m: {
			files: { "/etc/app.conf": "port 80\n" },
			disk: true,
			rules: [
				{ name: "no network", call: CALLS.network, error: "EPERM" },
				{ name: "no such file", file: "/etc/app.conf", error: "ENOENT" },
				{ name: "bad disk", call: CALLS.sync, error: "EIO" },
				{ name: "keep out", file: "/etc/passwd", end: 77 },
			],
		},
	},
});
const show = async (command: string): Promise<void> => { const { code, output } = await world.exec("m", command); console.log(`$ ${command}\n${output}(${code})`); };
await show("wget -O - http://127.0.0.1/");
await show("cat /etc/app.conf");
await show("echo saved > /data/x; fsync /data/x");
await show("cat /etc/passwd");

for (const e of world.events) if (e.type === "call" && e.rule) console.log(explain(e));
console.table(world.rules("m"));
await world.dispose();

import { readFileSync } from "node:fs";
import { boot, replay } from "rekernel";

const spec = {
	machines: {
		m: {
			compiled: { "/bin/count": readFileSync("count.wasm") }, // made by rk-cc
			files: { "/words": "all work and no play\n" },
			disk: true,
			faults: { interrupt: { every: "50us" } }, // it can be interrupted at any loop or call
		},
	},
} as const;
const world = await boot({ ...spec, seed: 7 });
console.log((await world.exec("m", "count /data/n < /words")).output); // 5 words

// It is seen like any other program, and the run can be made again.
for (const e of world.events) if (e.type === "call" && e.program === "/bin/count" && e.file === "/data/n") console.log(e.name, e.ret);
const again = await replay(await world.recipe(), spec);
console.log((await again.digest()) === (await world.digest())); // true

// A copy goes on from here, and its power is cut. The number was on the disk.
const copy = await world.branch({ seed: "other" });
await copy.powerCut("m");
console.log((await copy.exec("m", "cat /data/n")).output); // 5

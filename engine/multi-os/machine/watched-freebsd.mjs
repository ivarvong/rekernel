// SPDX-License-Identifier: MIT
// Is a watched run of FreeBSD the same run? Nothing, system calls, and a stack every 200 us.   node watched-freebsd.mjs 'COMMAND' [SEED ...]
import { boot, type } from "./freebsd.mjs"; import { show } from "./host.mjs"; import { strace, table, watch } from "./watch.mjs";
const [command = "sh redis-test.sh", ...seeds] = process.argv.slice(2); let bad = 0;
for (const seed of seeds.length ? seeds : [1]) {
	const ends = ["nothing", "calls", "stacks"].map((how) => {
		const m = boot(Number(seed)); if (!m.until("READY")) throw new Error("no boot");
		let n = 0; if (how === "calls") watch(m, table()); type(m, command);
		if (how === "stacks") while (!m.run(Number(m.x.vtime()) + 200_000)) n += m.x.sample() > 0; else m.run(1e13);
		if (how === "calls") n = [...strace(m, table())].length;
		if (!/exit 0/.test(m.console)) throw new Error(`did not finish: ${m.why}`);
		const { time, instructions, path, console: text } = m.state(), end = show({ ram: m.ram(), time, instructions, path, console: text });
		console.log(`seed ${seed}, ${how}${n ? ` (${n})` : ""}: ${end}`); return end;
	});
	if (new Set(ends).size > 1) bad = 1;
}
console.log(bad ? "DIFFERENT" : "the same"); process.exit(bad);

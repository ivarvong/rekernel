// SPDX-License-Identifier: MIT
// Two programs add to the same counter, ten times each. Now and then one is interrupted between reading and writing, and an addition is lost.
//
//   npx rekernel explore counter.ts            finds seeds with which it happens
//   npx rekernel show counter.ts <seed>        shows how, as often as you like
//   LOCK=1 npx rekernel explore counter.ts     passes: with a lock around it
import { defineScenario } from "rekernel";

const add = `exec 9> /tmp/lock
for i in $(seq 10); do
	[ -z "$LOCK" ] || flock 9
	read n < /tmp/count
	echo $((n + 1)) > /tmp/count
	flock -u 9
done`;

export default defineScenario({
	machines: { m: { files: { "/add.sh": add }, env: { LOCK: process.env.LOCK ?? "" }, faults: { interrupt: { every: "1ms", upTo: "5ms" } } } },
	async test(world) {
		const { output } = await world.exec("m", "echo 0 > /tmp/count; sh /add.sh & sh /add.sh & wait; cat /tmp/count");
		if (output !== "20\n") throw new Error(`counted to ${output.trim()} and not to 20`);
	},
});

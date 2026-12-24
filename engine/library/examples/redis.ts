// SPDX-License-Identifier: MIT
// Unmodified Redis from its Docker image. Does it keep what it has confirmed when the power goes?
//
//   docker export $(docker create --platform linux/arm64 redis:7.4) > redis.tar
//   npx rekernel explore redis.ts --seeds 20                       fails: by default Redis flushes its log once a second
//   FSYNC=always npx rekernel explore redis.ts --seeds 20          passes: it flushes before it answers
import { readFileSync } from "node:fs";
import { printed, defineScenario, seeWrites, sometimes, unflushed, writes } from "rekernel";

const root = readFileSync(process.env.ROOT ?? new URL("redis.tar", import.meta.url)), log = "/data/appendonlydir/appendonly.aof.1.incr.aof";

export default defineScenario({
	machines: {
		server: { root, disk: true, run: `redis-server --dir /data --appendonly yes --appendfsync ${process.env.FSYNC ?? "everysec"} --save '' --protected-mode no` },
		client: { root, run: `until [ "$(redis-cli -h server ping 2>&1)" = PONG ]; do sleep 0.01; done; echo connected
			i=0; while i=$((i + 1)); do [ "$(redis-cli -h server set k$i v$i)" = OK ] && echo "confirmed $i"; sleep 0.002; done` },
	},
	properties: [
		sometimes("the power cut finds a write to the log that isn't flushed", { log: writes() }, (e, s) => {
			const open = e.type === "power" && unflushed(s.log, "server", log).length > 0;
			seeWrites(s.log, e);
			return open;
		}),
	],
	async setup(world) {
		await world.waitFor(printed("connected", "client"));
	},
	async test(world) {
		let confirmed = 0;
		world.on("output", (e) => { confirmed = Number(/^confirmed (\d+)$/.exec(e.text)?.[1] ?? confirmed); });
		await world.powerCut("server", { at: world.t + world.random(2_000_000_000) });
		await world.waitFor((e) => e.type === "power");
		const before = confirmed;
		await world.waitFor(printed(/Ready to accept connections/, "server"), { orFail: "Redis didn't come back" });
		// Keys are written one after the other, so their number says which are there.
		const kept = Number((await world.exec("server", "redis-cli dbsize")).output.match(/\d+/)?.[0]);
		if (!(kept >= before)) throw new Error(`${before} writes were confirmed, and ${kept} are there`);
	},
});

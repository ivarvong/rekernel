// SPDX-License-Identifier: MIT
import type { World, WorldSpec } from "../../library/src/node.ts";

/** Two machines whose programs are compiled ahead of time: a server and its client over a bad network, one that computes, one that writes to a disk, and shells between them that are not. */
export const story = (t: Uint8Array | object, jq: Uint8Array | object): WorldSpec => ({
	machines: {
		server: {
			compiled: { "/bin/t": t, "/bin/jq": { program: jq, memory: 128 } }, disk: true, run: "t serve 80 & while :; do t ledger 40 /data/ledger; done",
			faults: { interrupt: { every: "300us", upTo: "1ms" }, disk: { jitter: "100us", slow: { chance: 0.02, upTo: "5ms" } } },
		},
		client: { compiled: { "/bin/t": t }, run: "sleep 0.005; while :; do t ask 10.0.0.1 80 5; t nan 2000; done", faults: { interrupt: { every: "1ms", upTo: "1ms" } } },
	},
	network: { latency: "150us", jitter: "300us", loss: 0.02, duplicate: 0.01 },
});
export async function tell(w: World, stops: () => number[] = () => []): Promise<World> {
	const to = async (t: number): Promise<void> => { for (const s of stops().map((x) => Math.floor(w.t + x * (t - w.t))).sort((a, b) => a - b)) await w.run({ until: s }); await w.run({ until: t }); };
	await to(20e6);
	await w.exec("server", `jq -n '[range(20000) | sin] | add'; t spawn; t jump 20; t deep 100000000; t fault far; true`);
	await w.powerCut("server", { at: w.t + 7_345_678 });
	await to(w.t + 30e6);
	await w.exec("server", `cat /data/ledger | jq -s add; t random`);
	await to(w.t + 10e6);
	return w;
}
export const state = async (w: World): Promise<string> => JSON.stringify([w.t, await w.digests(), await w.digest()]);

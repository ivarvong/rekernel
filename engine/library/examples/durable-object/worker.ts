// SPDX-License-Identifier: MIT
// A Linux machine that runs until it is ready, once. After that every request gets a copy of it, in a Durable Object of its own,
// and goes on from there with other luck.
//
//   npx wrangler dev          then: curl 'localhost:8787/?seed=1'
import { DurableObject } from "cloudflare:workers";
import { Mismatch, type Snapshot, boot, loadSnapshot, printed, defineWorld } from "rekernel";
import { SnapshotStore } from "rekernel/cloudflare";

const spec = defineWorld({
	machines: {
		dice: {
			memory: 48, // an object has 128 MB for everything
			files: { "/bin/roll": "od -An -N1 -tu1 /dev/urandom | awk '{ print 1 + $1 % 6 }'" },
			run: "echo ready",
		},
	},
});

export class Machine extends DurableObject {
	#store = new SnapshotStore(this.ctx.storage.sql);

	/** The machine when it is ready, as bytes. Made for the first caller, and kept. */
	async base(): Promise<Uint8Array> {
		// What was kept is of no use to a new version with other files or another kernel. Then it is made again.
		try {
			const kept = await this.#store.get("ready");
			if (kept && (await loadSnapshot(kept, spec))) return kept;
		} catch (e) { if (!(e instanceof Mismatch)) throw e; }
		await using w = await boot(spec);
		await w.waitFor(printed("ready"));
		const s = await w.snapshot();
		await this.#store.put("ready", s);
		return s.encode();
	}
	async roll(seed: string): Promise<{ seed: string; rolled: string; calls: number; digest: string }> {
		const from = await loadSnapshot(await this.env.MACHINE.getByName("base").base(), spec);
		await using w = await from.branch({ seed });
		const { output } = await w.exec("dice", "roll; roll; roll");
		return { seed, rolled: output.trim().split(/\s+/).join(" "), calls: w.events.filter((e) => e.type === "call").length, digest: await w.digest() };
	}
}

interface Env { MACHINE: DurableObjectNamespace<Machine> }
export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const seed = new URL(request.url).searchParams.get("seed") ?? "1";
		return Response.json(await env.MACHINE.getByName(`seed ${seed}`).roll(seed));
	},
};

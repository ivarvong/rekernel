// SPDX-License-Identifier: MIT
// The Worker of worker.test.ts. Its programs were made fit for a machine before, by `rekernel prepare`: a Worker can't compile while it runs.
import { boot } from "rekernel";
import jq from "./jq.wasm";
import { state, story, tell } from "./story.ts";
import t from "./t.wasm";

export default {
	async fetch(r: Request): Promise<Response> {
		const u = new URL(r.url);
		if (u.pathname !== "/") return new Response("no such page", { status: 404 });
		try { return new Response(await state(await tell(await boot({ ...story(t, jq), seed: u.searchParams.get("seed")! })))); } catch (e) { return new Response(String((e as Error).stack), { status: 500 }); }
	},
};

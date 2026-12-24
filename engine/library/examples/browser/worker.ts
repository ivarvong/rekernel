// SPDX-License-Identifier: MIT
// The machine, in a Web Worker: the page stays usable while it computes. It runs a command, and then makes the same run again from its recipe.
import { type Event, type World, boot, explain, replay } from "rekernel";

export interface Ask { command: string; seed: string; files: Record<string, Uint8Array> }
export type Answer = { line: string } | { output: string; events: string[]; same: boolean; digest: string; took: Record<string, number> } | { error: string };
const say = (a: Answer): void => postMessage(a), shown = (e: Event): boolean => e.type === "start" || e.type === "exit" || (e.type === "call" && e.file !== undefined);

addEventListener("message", async ({ data }: MessageEvent<Ask>) => {
	const worlds: World[] = [];
	try {
		const spec = { machines: { m: { files: data.files } } }, took: Record<string, number> = {};
		let t = performance.now();
		const lap = (what: string): void => { const now = performance.now(); took[what] = Math.round(now - t); t = now; };
		const world = await boot({ ...spec, seed: data.seed });
		worlds.push(world);
		await world.exec("m", "true");
		lap("start");
		world.on("output", (e) => say({ line: e.text }));
		const { output } = await world.exec("m", data.command, { for: "24h" });
		lap("run");
		const recipe = await world.recipe(), events = world.events.filter(shown).map(explain);
		t = performance.now();
		const again = await replay(recipe, spec); // throws if it doesn't end in the same state
		worlds.push(again);
		lap("replay");
		say({ output, events, same: (await again.digest()) === recipe.digest && again.events.length === world.events.length, digest: recipe.digest, took });
	} catch (e) { say({ error: e instanceof Error ? e.message : String(e) }); }
	for (const w of worlds) await w.dispose();
});

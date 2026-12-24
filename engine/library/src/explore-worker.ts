// SPDX-License-Identifier: MIT
import { parentPort, workerData } from "node:worker_threads";
import { type Run, type Scenario, runner } from "./explore.ts";
import { boot } from "./node.ts";

const port = parentPort!, { url, stall } = workerData as { url: string; stall: number };
let at = { t: 0 };
setInterval(() => port.postMessage({ alive: at.t }), 1000);
const s = ((await import(url)) as { default?: Scenario }).default;
if (!s?.machines || !s.test) throw new Error(`${url} has no scenario as its default export`);
const { run, shared } = await runner(boot, s, (w) => (at = w), stall);
// A call that the test didn't wait for, and that failed. It belongs to the run that is going on.
let stray: string | undefined;
process.on("unhandledRejection", (e) => (stray ??= `something that the test didn't await failed: ${e instanceof Error ? e.message : e}`));
port.on("message", async (seed: string) => {
	stray = undefined;
	const r = await run(seed);
	await new Promise((r) => setImmediate(r)); // Node tells about such a call only after its own turn
	port.postMessage({ run: (stray !== undefined && r.result === "passed" ? { ...r, result: "inconclusive", message: stray } : r) satisfies Run });
});
port.postMessage({ ready: { names: (s.properties ?? []).filter((p) => p.kind === "sometimes").map((p) => p.name), shared } });

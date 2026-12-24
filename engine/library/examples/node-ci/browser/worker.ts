// SPDX-License-Identifier: MIT
// The machine, in a Web Worker: the page stays usable while it computes.
import type { Snapshot } from "rekernel";
import { type Result, runFile } from "../machine.ts";
import { type Index, open } from "../pack.ts";

/** `load`: dist/, as page.ts put it into the page. */
export type Ask = { load: { index: Index; parts: Uint8Array[] } } | { file: string; seed?: string };
export type Answer = { files: string[]; node: string; ms: number } | { result: Result; took: number } | { error: string };
const say = (a: Answer): void => postMessage(a);
let from: Snapshot | undefined;

/** Everything is unpacked at once, since a browser can't do that in the middle of a disk request: about 150 MB. */
async function load(index: Index, parts: Uint8Array[]): Promise<void> {
	const pieces = { disk: new Map<number, Uint8Array>(), memory: new Map<number, Uint8Array>() };
	for (const of of ["disk", "memory"] as const) await Promise.all(index[of].pieces.map(async ([n, part, at, size]) => {
		const packed = new Blob([parts[part]!.subarray(at, at + size) as Uint8Array<ArrayBuffer>]).stream();
		pieces[of].set(n, new Uint8Array(await new Response(packed.pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer()));
	}));
	from = await open(index, (of, n) => pieces[of].get(n)?.slice());
}
let last = Promise.resolve();
addEventListener("message", ({ data }: MessageEvent<Ask>) => {
	last = last.then(async () => {
		const t = performance.now();
		try {
			if ("load" in data) { const { index, parts } = data.load; await load(index, parts); say({ files: index.files, node: index.node, ms: performance.now() - t }); }
			else { if (!from) throw new Error("nothing is loaded"); say({ result: await runFile(from, data.file, data.seed), took: performance.now() - t }); }
		} catch (e) { say({ error: e instanceof Error ? e.message : String(e) }); }
	});
});

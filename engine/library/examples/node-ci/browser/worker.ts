// SPDX-License-Identifier: MIT
// The machine, in a Web Worker: the page stays usable while it computes. It says what it is doing all the time, since a phone that runs out of
// memory ends a worker without a word, and then the page has to notice.
import { type Kernel, type Snapshot, loadKernel } from "rekernel";
import { type Result, runFile } from "../machine.ts";
import { type Index, PIECE, inRows, open } from "../pack.ts";
import { inflate } from "./inflate.ts";

/** `load`: dist/, as page.ts made it: the parts as addresses, or as they are. `bytes`: all of them. `base`: where the page is, for the .wasm files beside it. */
export type Ask = { load: { index: Index; parts: (string | Blob)[]; bytes: number; base?: string } } | { file: string; seed?: string };
/** `step`: it is at `done` of `of` now. */
export type Answer = { step: string; done?: number; of?: number; unit?: string } | { beat: number } | { files: string[]; node: string } | { result: Result; took: number } | { error: string };
const say = (a: Answer): void => postMessage(a);
let from: Snapshot | undefined;

/** A part, where possible as a Blob: the browser keeps those outside of this worker's memory, maybe on its disk, and only a worker may read one at once. */
type Part = Blob | Uint8Array<ArrayBuffer>;
declare const FileReaderSync: undefined | (new () => { readAsArrayBuffer(b: Blob): ArrayBuffer });
const reader = typeof FileReaderSync === "undefined" ? undefined : new FileReaderSync();
const cut = (p: Part, at: number, size: number): Uint8Array<ArrayBuffer> => (p instanceof Uint8Array ? p.subarray(at, at + size) : new Uint8Array(reader!.readAsArrayBuffer(p.slice(at, at + size))));

async function load(index: Index, given: (string | Blob)[], bytes: number): Promise<void> {
	const parts: Part[] = [];
	let got = 0;
	const step = (): void => say({ step: "Downloading", done: got / 1e6, of: bytes / 1e6, unit: "MB" });
	step();
	for (const p of given) {
		let whole = p;
		if (typeof whole === "string") {
			const r = await fetch(whole), chunks: Uint8Array<ArrayBuffer>[] = [];
			if (!r.ok) throw new Error(`${p}: ${r.status}`);
			for (const b = r.body!.getReader();;) { const { done, value } = await b.read(); if (done) break; chunks.push(value); got += value.length; step(); }
			whole = new Blob(chunks);
		} else { got += whole.size; step(); }
		parts.push(reader ? whole : new Uint8Array(await whole.arrayBuffer()));
	}
	say({ step: "Getting and compiling Linux, 11 MB" });
	const kernel: Kernel = await loadKernel();
	// Everything stays packed until the machine asks for it. Its memory is read from one end to the other, so the part that is being read is kept.
	const at = { disk: new Map(index.disk.pieces.map((p) => [p[0], p])), memory: new Map(index.memory.pieces.map((p) => [p[0], p])) };
	let now = -1, held = new Uint8Array(0), read = 0, checking = true;
	const piece = (of: "disk" | "memory", n: number): Uint8Array | undefined => {
		const p = at[of].get(n);
		if (!p) return undefined;
		const [, part, o, size] = p;
		if (checking && of === "memory" && (read++ % 50 === 0 || read === at.memory.size)) say({ step: "Unpacking the started machine", done: Math.min(read, at.memory.size), of: at.memory.size, unit: "pieces" });
		if (of === "disk" || !reader) return inflate(cut(parts[part]!, o, size), PIECE);
		if (now !== part) { held = new Uint8Array(0); held = cut(parts[part]!, 0, (parts[part] as Blob).size); now = part; }
		return inflate(held.subarray(o, o + size), PIECE);
	};
	// What the machine writes, its swap too, is in memory here, but once and not three times.
	const rows = new Map<number, Uint8Array>(), written = inRows((n, b) => rows.set(n, b.slice()), (n) => rows.get(n)!.slice());
	from = await open(index, piece, written, kernel);
	checking = false;
	fresh = () => { written.reset(); rows.clear(); };
}
let fresh = (): void => {};
let last = Promise.resolve();
addEventListener("message", ({ data }: MessageEvent<Ask>) => {
	last = last.then(async () => {
		const t = performance.now();
		let beat: ReturnType<typeof setInterval> | undefined;
		try {
			if ("load" in data) { const { index, parts, bytes, base } = data.load; (globalThis as { base?: string }).base = base; await load(index, parts, bytes); say({ files: index.files, node: index.node }); }
			else {
				if (!from) throw new Error("nothing is loaded");
				fresh();
				const result = await runFile(from, data.file, data.seed, { look: (w) => { const began = w.t; say({ beat: 0 }); beat = setInterval(() => say({ beat: w.t - began }), 500); } });
				say({ result, took: performance.now() - t });
			}
		} catch (e) { say({ error: e instanceof Error ? `${e.message}${e.cause instanceof Error ? ` (${e.cause.message})` : ""}` : String(e) }); }
		clearInterval(beat);
	});
});
say({ step: "The worker has started" });

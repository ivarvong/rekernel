// SPDX-License-Identifier: MIT
// The machine's side of the page in a Web Worker. Its files lie beside it, compressed. If the page is all one file, the worker asks the page for each.
import { boot, replay } from "rekernel";
import type { Ask, Tell } from "./protocol.ts";
import { unpack } from "./pack.ts";
import { Session } from "./session.ts";

/** By name: compressed size, which tools/build.ts writes in. */
declare const SIZES: Record<string, number>;
type Bytes = Uint8Array<ArrayBuffer>;
const tell = (m: Tell | { want: string }): void => postMessage(m);
const real = globalThis.fetch.bind(globalThis), waiting = new Map<string, (b: Bytes) => void>();
let inside = false, got = 0, wanted = 0;
const came = (n: number): void => { got += n; tell({ say: "loading", got, of: wanted }); };

/** A file, unpacked. While it comes, the page hears how far it is. */
async function asset(name: string): Promise<Response> {
	let body: ReadableStream<Bytes>;
	wanted += SIZES[name] ?? 0;
	if (inside) { const b = await new Promise<Bytes>((ok) => { waiting.set(name, ok); tell({ want: name }); }); came(b.length); body = new Blob([b]).stream(); }
	else {
		const r = await real(new URL(`files/${name}`, self.location.href));
		if (!r.ok || !r.body) throw new Error(`${name} didn't come: ${r.status} ${r.statusText}`);
		// A server that says "content-encoding: gzip" has it unpacked already.
		if (r.headers.get("content-encoding")) return new Response(r.body.pipeThrough(new TransformStream({ flush() { came(SIZES[name] ?? 0); } })));
		body = r.body.pipeThrough(new TransformStream({ transform(b, c) { came(b.length); c.enqueue(b); } }));
	}
	return new Response(body.pipeThrough(new DecompressionStream("gzip")));
}
// tools/build.ts turns the library's own files into these names.
globalThis.fetch = ((u: RequestInfo | URL, o?: RequestInit) => (String(u).startsWith("asset:") ? asset(`${String(u).slice(6)}.gz`) : real(u, o))) as typeof fetch;

const packs = new Map<string, Promise<Uint8Array>>();
const session = new Session({
	boot, replay,
	pack: async (name) => { let p = packs.get(name); if (!p) { p = asset(`${name}.pack.gz`).then(async (r) => new Uint8Array(await r.arrayBuffer())); packs.set(name, p); p.catch(() => packs.delete(name)); } return unpack(await p); },
}, tell);
addEventListener("message", ({ data }: MessageEvent<Ask | { inside: true } | { file: string; bytes: Bytes }>) => {
	if ("inside" in data) inside = true;
	else if ("file" in data) { waiting.get(data.file)?.(data.bytes); waiting.delete(data.file); }
	else session.ask(data);
});
tell({ say: "state", state: "loading", why: "Loading" });

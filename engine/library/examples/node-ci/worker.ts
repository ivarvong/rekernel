// SPDX-License-Identifier: MIT
// The same runner in Durable Objects. Each has the disk and the started machine in its SQLite, and runs one test file at a time.
//
//   curl localhost:8787/                                          every file once, side by side
//   curl 'localhost:8787/?file=test/settings.test.js&seeds=20'    one file with 20 seeds
//   curl 'localhost:8787/?file=test/settings.test.js&seed=17&expect=<digest>'    that run again
import { DurableObject } from "cloudflare:workers";
import { inflateRawSync } from "node:zlib";
import type { Snapshot } from "rekernel";
import { type Result, runFile } from "./machine.ts";
import { type Index, PIECE, free, inRows, open, sha256 } from "./pack.ts";

/** So many objects share the work. */
const OBJECTS = 4;
/** Seconds for a file. Then it is given up, before Cloudflare ends the request after 300 of CPU and says nothing. */
const SECONDS = 240;
/** Objects can be in one isolate, and then they share its 128 MB. A machine takes half of that, so in each isolate there is one at a time. */
let busy = false;
interface Env { RUNNER: DurableObjectNamespace<Runner>; ASSETS: Fetcher }
const asset = async (env: Env, name: string): Promise<Response> => {
	const r = await env.ASSETS.fetch(`https://assets/${name}`);
	if (!r.ok) throw new Error(`${name}: ${r.status}. Make dist/ first: node image.ts`);
	return r;
};

export class Runner extends DurableObject<Env> {
	#from?: Snapshot;
	/** What the machine writes to its disk, swap included: in SQLite too, so that it isn't in memory. */
	#written = inRows((n, bytes) => { this.rows += this.ctx.storage.sql.exec("INSERT OR REPLACE INTO written VALUES (?, ?)", n, bytes.buffer).rowsWritten; }, (n) => new Uint8Array(this.ctx.storage.sql.exec<{ bytes: ArrayBuffer }>("SELECT bytes FROM written WHERE n = ?", n).one().bytes));
	/** Rows that the last run wrote. They are what costs. */
	rows = 0;

	/** Copies dist/ into this object's SQLite, once for each version of it, and opens it. */
	async #load(): Promise<Snapshot> {
		const { sql } = this.ctx.storage, index = (await (await asset(this.env, "index.json")).json()) as Index, version = index.parts.join();
		sql.exec("CREATE TABLE IF NOT EXISTS piece (of TEXT, n INTEGER, bytes BLOB, PRIMARY KEY (of, n)) WITHOUT ROWID; CREATE TABLE IF NOT EXISTS version (is_ TEXT); CREATE TABLE IF NOT EXISTS written (n INTEGER PRIMARY KEY, bytes BLOB)");
		if (sql.exec("SELECT is_ FROM version").toArray()[0]?.is_ !== version) {
			sql.exec("DELETE FROM version; DELETE FROM piece");
			for (const [i, sum] of index.parts.entries()) {
				const part = await (await asset(this.env, `part-${i}.bin`)).arrayBuffer();
				if ((await sha256(new Uint8Array(part))) !== sum) throw new Error(`part-${i}.bin isn't the one that index.json names`);
				for (const of of ["disk", "memory"] as const) for (const [n, p, at, size] of index[of].pieces) if (p === i) { const b = part.slice(at, at + size); sql.exec("INSERT INTO piece VALUES (?, ?, ?)", of, n, b); free(b); }
				free(part);
			}
			sql.exec("INSERT INTO version VALUES (?)", version);
		}
		return open(index, (of, n) => { const row = sql.exec<{ bytes: ArrayBuffer }>("SELECT bytes FROM piece WHERE of = ? AND n = ?", of, n).toArray()[0]; if (!row) return undefined; const b = inflateRawSync(new Uint8Array(row.bytes), { chunkSize: PIECE }); free(row.bytes); return b; }, this.#written);
	}
	async run(file: string, seed?: string): Promise<Result & { rows: number }> {
		while (busy) await scheduler.wait(20);
		busy = true;
		try {
			this.#from ??= await this.#load();
			this.#written.reset(); this.rows = 0;
			return { ...(await runFile(this.#from, file, seed, { seconds: SECONDS })), rows: this.rows };
		} finally { busy = false; }
	}
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const q = new URL(request.url).searchParams, file = q.get("file"), seed = q.get("seed") ?? undefined, seeds = Number(q.get("seeds") ?? 0), began = Date.now();
		const { files } = (await (await asset(env, "index.json")).json()) as Index;
		if (file && !files.includes(file)) return new Response(`There is no ${file}, but ${files.join(", ")}\n`, { status: 404 });
		if (q.has("seeds") && !(seeds >= 1)) return new Response("seeds is how many\n", { status: 400 }); // or nothing would run, and nothing fail
		const todo = (file ? [file] : files).flatMap((f): [string, string?][] => (seeds ? Array.from({ length: Math.min(seeds, 200) }, (_, i) => [f, String(i + 1)]) : [seed === undefined ? [f] : [f, seed]]));
		const results: (Result & { rows: number })[] = [];
		await Promise.all(Array.from({ length: Math.min(OBJECTS, todo.length) }, async (_, i) => {
			const runner = env.RUNNER.getByName(`runner ${i}`);
			for (let next; (next = todo.shift());) results.push(await runner.run(...next));
		}));
		const bad = results.filter((r) => !r.ok), expect = q.get("expect"), lines = results.map((r) => `${r.ok ? "passed" : "FAILED"}  ${r.file}${r.seed === undefined ? "" : `  seed ${r.seed}`}  ${r.ms} ms  digest ${r.digest}${r.rows ? `  ${r.rows} rows written` : ""}`);
		const again = bad.filter((r) => !r.late);
		if (bad[0]) lines.push("", bad[0].output);
		if (again[0]) lines.push("", "Again, on your own computer:", ...again.map((r) => `node ci.ts --replay ${r.file}${r.seed === undefined ? "" : ` --seed ${r.seed}`} --expect ${r.digest}`));
		if (expect) lines.push("", results[0]!.digest === expect ? "The same run, to the last byte of the machine's memory" : `This is ANOTHER run: its digest isn't ${expect}`);
		return new Response(`${lines.join("\n")}\n\n${results.length} runs, ${results.length - bad.length} passed, ${bad.length} failed, in ${((Date.now() - began) / 1000).toFixed(1)} s\n`, { status: bad.length ? 500 : 200 });
	},
};

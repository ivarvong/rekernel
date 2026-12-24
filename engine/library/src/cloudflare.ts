// SPDX-License-Identifier: MIT
// Snapshots in the SQLite of a Durable Object.
import { Mismatch, type Snapshot } from "./world.ts";

/** What this needs of `ctx.storage.sql`. */
export interface Sql { exec(query: string, ...values: any[]): Iterable<Record<string, any>> }
/** A row holds at most 2 MB. */
const PIECE = 1 << 20;

const through = async (b: Uint8Array, s: { readable: ReadableStream; writable: WritableStream }): Promise<Uint8Array> => new Uint8Array(await new Response(new Blob([b as Uint8Array<ArrayBuffer>]).stream().pipeThrough(s)).arrayBuffer());

/** Keeps snapshots by name, compressed, in a table of its own. The files of the machines aren't in them. */
export class SnapshotStore {
	#sql: Sql;
	constructor(sql: Sql) {
		this.#sql = sql;
		sql.exec("CREATE TABLE IF NOT EXISTS rekernel_snapshots (name TEXT, piece INTEGER, bytes BLOB, PRIMARY KEY (name, piece)) WITHOUT ROWID");
	}
	/** Answers with the size in bytes. A snapshot of that name is replaced. */
	async put(name: string, s: Snapshot): Promise<number> {
		const b = await through(s.encode(), new CompressionStream("deflate-raw"));
		// Under another name first: if there is no room for it, the old one is still whole.
		const fresh = `${name}\0`;
		this.delete(fresh);
		try { for (let i = 0; i * PIECE < b.length; i++) this.#sql.exec("INSERT INTO rekernel_snapshots VALUES (?, ?, ?)", fresh, i, b.slice(i * PIECE, (i + 1) * PIECE).buffer); } catch (e) { this.delete(fresh); throw e; }
		this.delete(name);
		this.#sql.exec("UPDATE rekernel_snapshots SET name = ? WHERE name = ?", name, fresh);
		return b.length;
	}
	/** For loadSnapshot(). Undefined if there is none. */
	async get(name: string): Promise<Uint8Array | undefined> {
		const rows = [...this.#sql.exec("SELECT bytes FROM rekernel_snapshots WHERE name = ? ORDER BY piece", name)].map((r) => new Uint8Array(r.bytes as ArrayBuffer));
		if (!rows.length) return undefined;
		try { return await through(new Uint8Array(await new Blob(rows).arrayBuffer()), new DecompressionStream("deflate-raw")); } catch (e) { throw new Mismatch(`the snapshot ${JSON.stringify(name)} is damaged`, { cause: e }); }
	}
	delete(name: string): void { this.#sql.exec("DELETE FROM rekernel_snapshots WHERE name = ?", name); }
	names(): string[] { return [...this.#sql.exec("SELECT DISTINCT name FROM rekernel_snapshots ORDER BY name")].map((r) => r.name as string); }
}

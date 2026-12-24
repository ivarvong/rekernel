// SPDX-License-Identifier: MIT
// A Durable Object that runs a list of steps on one machine (steps.ts).
//   POST /run?id=<object>   a Job as JSON; answers a JobResult
//   POST /world?id=<object>&place=here|apart   a WorldJob; "apart": each machine in a Durable Object of its own
//   GET  /info              what this runtime offers
// @ts-ignore: only workerd has it
import { DurableObject } from "cloudflare:workers";
// @ts-ignore: compiled by workerd
import kernel from "./unkernel.wasm";
// @ts-ignore: compiled by workerd
import hash from "./hash.wasm";
import data from "./data.js";
import { decodeSnapshot, encodeSnapshot } from "./codec.ts";
import { type Inbound, LocalMember, type Member, type MemberSnapshot, type NodeSpec, type Report, type Start } from "./member.ts";
import type { PowerMode } from "./machine.ts";
import { type Job, real, runJob } from "./steps.ts";
import { nodeOf, runWorld, type WorldJob, type WorldResult } from "./world-job.ts";

declare const Response: any, WebAssembly: any, navigator: any;

// In production the clock stands still while code runs, and moves to the present when an event is delivered. So to time a
// step, take a turn of the event loop first. The turn is also a test: the machine must not notice it.
const now = async (): Promise<number> => {
	await new Promise((r) => real.setTimeout.call(globalThis, r, 0));
	return real.now();
};

export class MachineDO extends DurableObject {
	async fetch(req: any): Promise<any> {
		const job = (await req.json()) as Job;
		try {
			return Response.json(await runJob(job, { kernel, hash, data, now }));
		} catch (e) {
			return Response.json({ error: String((e as Error)?.stack ?? e) }, { status: 500 });
		}
	}
}

const parts = { kernel, hash, data } as { kernel: any; hash: any; data: Record<string, Uint8Array> };
const CHUNK = 1 << 20;

/** One machine of a world. Its snapshots are rows in its own SQLite; a fork elsewhere asks it for them. */
export class MemberDO extends DurableObject {
	#m: LocalMember | null = null;
	#spec: NodeSpec | null = null;
	async start(job: WorldJob, i: number, s: { seed?: string; from?: { digest: string; owner: string } }): Promise<void> {
		await this.#m?.dispose();
		this.#spec = nodeOf(job, i, parts);
		let start: Start = { seed: s.seed! };
		if (s.from) {
			const mine = s.from.owner === this.ctx.id.toString();
			const from = mine ? this.#rows(s.from.digest) : await this.#fetch(s.from);
			start = { from: decodeSnapshot(from, this.#spec.image), seed: s.seed };
		}
		this.#m = await LocalMember.start(i, this.#spec, start);
	}
	window(until: number, frames: Inbound[]): Promise<Report> { return this.#m!.window(until, frames); }
	async snapshot(frames: Inbound[]): Promise<Report & { snapshot?: MemberSnapshot; refused?: string }> {
		const { snapshot, ...r } = await this.#m!.snapshot(frames);
		if (!snapshot) return r;
		const b = encodeSnapshot(snapshot), sql = this.ctx.storage.sql, d = snapshot.digest;
		sql.exec("create table if not exists snap(digest text, i integer, bytes blob, primary key(digest, i)) without rowid");
		for (let i = 0; i * CHUNK < b.length; i++) sql.exec("insert or replace into snap values (?, ?, ?)", d, i, b.slice(i * CHUNK, (i + 1) * CHUNK).buffer);
		return { ...r, snapshot: { digest: d, owner: this.ctx.id.toString() } as MemberSnapshot };
	}
	#rows(digest: string): Uint8Array {
		const rows = [...this.ctx.storage.sql.exec("select bytes from snap where digest = ? order by i", digest)].map((r: any) => new Uint8Array(r.bytes));
		const out = new Uint8Array(rows.reduce((n, r) => n + r.length, 0));
		rows.reduce((o, r) => (out.set(r, o), o + r.length), 0);
		return out;
	}
	/** In pieces: an RPC message holds 32 MiB. */
	readSnapshot(digest: string, i: number): Uint8Array | null {
		const r = [...this.ctx.storage.sql.exec("select bytes from snap where digest = ? and i = ?", digest, i)][0];
		return r ? new Uint8Array((r as any).bytes) : null;
	}
	async #fetch(f: { digest: string; owner: string }): Promise<Uint8Array> {
		const from = this.env.MEMBER.get(this.env.MEMBER.idFromString(f.owner)), parts: Uint8Array[] = [];
		for (let b: Uint8Array | null; (b = await from.readSnapshot(f.digest, parts.length)); ) parts.push(b);
		const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
		parts.reduce((o, p) => (out.set(p, o), o + p.length), 0);
		return out;
	}
	powerCut(at: number, mode: PowerMode): Promise<void> { return this.#m!.powerCut(at, mode); }
	crash(at: number, mode: PowerMode): Promise<Report> { return this.#m!.crash(at, mode); }
	digest(): Promise<any> { return this.#m!.digest(); }
	async dispose(): Promise<void> { await this.#m?.dispose(); this.#m = null; }
}

/** Runs a world: every machine here, or each in a MemberDO, all of a window's at once. */
export class WorldDO extends DurableObject {
	async world(job: WorldJob, apart: string | null): Promise<WorldResult> {
		let gen = 0;
		const place = async (i: number, _n: NodeSpec, s: Start): Promise<Member> => {
			// A new object for every start: a restored machine never sees the one it was copied from.
			const stub = this.env.MEMBER.get(this.env.MEMBER.idFromName(`${apart}/${i}/${gen++}`));
			await stub.start(job, i, s as any);
			return stub as Member;
		};
		return runWorld(job, Array.from({ length: job.nodes }, (_, i) => nodeOf(job, i, parts)), apart === null ? undefined : place);
	}
}

export default {
	async fetch(req: any, env: any): Promise<any> {
		const url = new URL(req.url);
		if (url.pathname === "/info") return Response.json({ jspi: "Suspending" in WebAssembly && "promising" in WebAssembly, runtime: navigator.userAgent, data: Object.keys(data) });
		if (url.pathname === "/world") {
			const id = url.searchParams.get("id") ?? "w";
			try {
				return Response.json(await env.WORLD.get(env.WORLD.idFromName(id)).world(await req.json(), url.searchParams.get("place") === "apart" ? id : null));
			} catch (e) {
				return Response.json({ error: String((e as Error)?.stack ?? e) }, { status: 500 });
			}
		}
		if (url.pathname !== "/run" || req.method !== "POST") return new Response("POST /run\n", { status: 404 });
		return env.MACHINE.get(env.MACHINE.idFromName(url.searchParams.get("id") ?? "m")).fetch(req);
	},
};

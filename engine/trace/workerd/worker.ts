// SPDX-License-Identifier: MIT
// @ts-ignore: only workerd has it
import { DurableObject } from "cloudflare:workers";
// @ts-ignore: compiled by workerd before any request
import kernel from "./unkernel.wasm";
// @ts-ignore
import hash from "./hash.wasm";
// @ts-ignore
import recorder from "./recorder.wasm";
// @ts-ignore
import initrd from "./initrd.bin";
import { job } from "./job.ts";
declare const Response: any;
export class Run extends DurableObject {
	async fetch(q: any): Promise<any> {
		try { return Response.json(await job(await q.json(), { kernel, hash, recorder, initrd: new Uint8Array(initrd) })); } catch (e) { return Response.json({ error: String((e as Error)?.stack ?? e) }, { status: 500 }); }
	}
}
export default { fetch: (q: any, env: any): any => env.RUN.get(env.RUN.idFromName(new URL(q.url).searchParams.get("id") ?? "a")).fetch(q) };

// SPDX-License-Identifier: MIT
// Snapshots as bytes. The images of the disks aren't in them, only what was written over them: decoding needs the same Image.
import { type Image, SNAPSHOT, type Snapshot, snapshotDigest } from "./machine.ts";
import { type WorldSnapshot, worldSnapshotDigest } from "./world.ts";
import { type Paged, checkDisks, disksOf } from "./disk.ts";
import { EventQueue, type HostEvent } from "./util.ts";
import { ownDisks } from "./whole.ts";

const MAGIC = 0x314d5644; // "DVM1"

/** A header of JSON in which every byte array is a [offset, length] into the body, and a bigint its digits. */
export function pack(v: unknown): Uint8Array {
	const parts: Uint8Array[] = [];
	let at = 0;
	const json = JSON.stringify(v, function (k, _x) {
		const x = (this as Record<string, unknown>)[k];
		if (x instanceof Uint8Array) {
			parts.push(x);
			const r = { $b: [at, x.length] };
			at += x.length;
			return r;
		}
		if (typeof x === "bigint") return { $n: String(x) };
		return x;
	});
	const head = new TextEncoder().encode(json), out = new Uint8Array(12 + head.length + at), dv = new DataView(out.buffer);
	dv.setUint32(0, MAGIC, true); dv.setUint32(4, head.length, true); dv.setUint32(8, at, true);
	out.set(head, 12);
	let o = 12 + head.length;
	for (const p of parts) { out.set(p, o); o += p.length; }
	return out;
}
export function unpack(b: Uint8Array): any {
	b = new Uint8Array(b.buffer, b.byteOffset, b.length); // not a Buffer: its slice() is a view
	const dv = new DataView(b.buffer, b.byteOffset);
	if (b.length < 12 || dv.getUint32(0, true) !== MAGIC) throw new Error("not a snapshot");
	const n = dv.getUint32(4, true), body = 12 + n;
	if (b.length !== body + dv.getUint32(8, true)) throw new Error("the snapshot is cut short");
	return JSON.parse(new TextDecoder().decode(b.subarray(12, body)), (_k, x) => (x && typeof x === "object" && Array.isArray(x.$b) ? b.slice(body + x.$b[0], body + x.$b[0] + x.$b[1]) : x && typeof x === "object" && typeof x.$n === "string" ? BigInt(x.$n) : x));
}

const all = (d: Uint8Array | Paged): Uint8Array => { if (d instanceof Uint8Array) return d; const b = new Uint8Array(d.length); d.read(0, b); return b; };
const NONE = new Uint8Array(0);
/** `apart`: without its memory. */
const plain = (s: Snapshot, apart = false): unknown => ({
	...s,
	data: apart ? NONE : all(s.data),
	pages: new Uint8Array(s.pages.buffer, s.pages.byteOffset, s.pages.byteLength),
	host: {
		...s.host,
		queue: { h: s.host.queue.sorted(), seq: s.host.queue.seq },
		disks: s.host.disks.map((d) => ({ id: d.id, size: d.size, readOnly: d.readOnly, cacheBytes: d.cacheBytes, ...d.written(), seq: d.seq, stats: d.stats })),
	},
});
function revive(x: any, image: Image): Snapshot {
	if (x.version !== SNAPSHOT) throw new Error(`snapshot: version ${x.version}, this host takes ${SNAPSHOT}`);
	const queue = new EventQueue();
	queue.h = x.host.queue.h as HostEvent[]; // sorted, so a heap
	queue.seq = x.host.queue.seq;
	const own = [...disksOf(image.disks, image.hash), ...(image.whole ? ownDisks(image.whole, image.hash) : [])];
	checkDisks(x.host.disks, own);
	const disks = x.host.disks.map((p: any, i: number) => {
		const d = own[i]!;
		d.view = new Map(p.view); d.durable = new Map(p.durable); d.cache = p.cache; d.seq = p.seq; d.stats = p.stats;
		return d;
	});
	const s: Snapshot = { ...x, pages: new Uint32Array(x.pages.buffer), host: { ...x.host, queue, disks } };
	const got = snapshotDigest(s);
	if (got !== s.digest) throw new Error(`snapshot: digest ${got}, expected ${s.digest}`);
	return s;
}

export const encodeSnapshot = (s: Snapshot): Uint8Array => pack(plain(s));
/** Checks the digest, and that the image has the disks that the snapshot was taken on. */
export const decodeSnapshot = (b: Uint8Array, image: Image): Snapshot => revive(unpack(b), image);
/** `apart`: without the machines' memories, which decodeWorld() then has to be given. */
export const encodeWorld = (s: WorldSnapshot, apart = false): Uint8Array => pack({ ...s, nodes: Object.fromEntries(Object.entries(s.nodes).map(([k, v]) => [k, plain(v as Snapshot, apart)])) });
export const decodeWorld = (b: Uint8Array, images: Record<string, Image>, memory?: Record<string, Uint8Array | Paged>): WorldSnapshot => {
	const x = unpack(b);
	if (x.version !== SNAPSHOT || !x.names) throw new Error(`world snapshot: version ${x.version}, this host takes ${SNAPSHOT}`);
	const s: WorldSnapshot = { ...x, nodes: Object.fromEntries(x.names.map((k: string) => { if (!images[k]) throw new Error(`no image for ${k}`); return [k, revive(memory ? { ...x.nodes[k], data: memory[k] } : x.nodes[k], images[k])]; })) };
	const got = worldSnapshotDigest(s);
	if (got !== s.digest) throw new Error(`world snapshot: digest ${got}, expected ${s.digest}`);
	return s;
};

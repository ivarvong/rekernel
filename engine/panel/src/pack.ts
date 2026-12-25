// SPDX-License-Identifier: MIT
// Files for a machine as one array of bytes: the length of a list as JSON, the list, and then the files one after the other.
import type { File } from "rekernel";
interface Entry { path: string; size: number }

export function pack(files: Record<string, Uint8Array>): Uint8Array<ArrayBuffer> {
	const list = new TextEncoder().encode(JSON.stringify(Object.entries(files).map(([path, b]): Entry => ({ path, size: b.length })))), all = [list, ...Object.values(files)];
	const out = new Uint8Array(4 + all.reduce((n, b) => n + b.length, 0));
	new DataView(out.buffer).setUint32(0, list.length, true);
	all.reduce((at, b) => (out.set(b, at), at + b.length), 4);
	return out;
}
export function unpack(b: Uint8Array): Record<string, File> {
	const n = new DataView(b.buffer, b.byteOffset, b.length).getUint32(0, true), files: Record<string, File> = {};
	let at = 4 + n;
	for (const { path, size } of JSON.parse(new TextDecoder().decode(b.subarray(4, at))) as Entry[]) files[path] = b.slice(at, (at += size));
	return files;
}

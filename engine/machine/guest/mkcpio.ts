// SPDX-License-Identifier: MIT
// mkcpio.ts <out> <path-in-guest>=<file>[:mode] ...    a newc archive with fixed times and owners. Directories are made as needed.
import { readFileSync, writeFileSync } from "node:fs";

export function cpio(files: { path: string; data?: Uint8Array; mode?: number }[]): Uint8Array {
	const out: Uint8Array[] = [], dirs = new Set<string>();
	let ino = 1000;
	const entry = (name: string, mode: number, data: Uint8Array): void => {
		const n = new TextEncoder().encode(`${name}\0`);
		const h = `070701${[ino++, mode, 0, 0, 1, 1_800_000_000, data.length, 0, 0, 0, 0, n.length, 0].map((x) => x.toString(16).padStart(8, "0")).join("")}`;
		const pad = (x: number): Uint8Array => new Uint8Array((4 - (x % 4)) % 4);
		out.push(new TextEncoder().encode(h), n, pad(110 + n.length), data, pad(data.length));
	};
	for (const f of files) {
		const parts = f.path.split("/");
		for (let i = 1; i < parts.length; i++) {
			const d = parts.slice(0, i).join("/");
			if (!dirs.has(d)) { dirs.add(d); entry(d, 0o40755, new Uint8Array()); }
		}
		entry(f.path, 0o100000 | (f.mode ?? 0o644), f.data ?? new Uint8Array());
	}
	entry("TRAILER!!!", 0, new Uint8Array());
	return new Uint8Array(Buffer.concat(out));
}
if (process.argv[1]?.endsWith("mkcpio.ts")) {
	const [out, ...rest] = process.argv.slice(2);
	writeFileSync(out!, cpio(rest.map((r) => {
		const [, path, file, mode] = /^([^=]+)=(.*?)(?::(\d+))?$/.exec(r)!;
		return { path: path!, data: new Uint8Array(readFileSync(file!)), mode: mode ? parseInt(mode, 8) : undefined };
	})));
}

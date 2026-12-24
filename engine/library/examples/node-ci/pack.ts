// SPDX-License-Identifier: MIT
// Large bytes in small compressed pieces, so that a Durable Object reads from its SQLite only what the machine asks for.
import { type Paged, type Snapshot, loadSnapshot } from "rekernel";
import { type Settings, machine } from "./machine.ts";

export const PIECE = 1 << 16;
/** `pieces`: which piece it is, its part, where it stands there and how long it is, compressed. A piece of zeros is left out. */
export interface Packed { length: number; id: string; pieces: [n: number, part: number, at: number, size: number][] }
export interface Index {
	/** SHA-256 of each part. */ parts: string[];
	disk: Packed; memory: Packed; head: string; settings: Settings;
	files: string[]; node: string; packages: number; /** Packages whose install script wasn't run. */ notRun: string[];
}

/** Gives memory back at once. A collector may let 64 MB of it pile up, and that is half of what a Durable Object has. */
export const free = (b: ArrayBufferLike | undefined): void => { if (b instanceof ArrayBuffer && !b.detached) b.transfer(0); };
/** `piece` answers with piece `n`, unpacked, in memory of its own, or with nothing if it is all zeros. The last few are kept. */
export function paged({ length, id }: Packed, piece: (n: number) => Uint8Array | undefined, keep = 16): Paged {
	const kept = new Map<number, Uint8Array | undefined>();
	const get = (n: number): Uint8Array | undefined => {
		const b = kept.has(n) ? kept.get(n) : piece(n);
		kept.delete(n); kept.set(n, b);
		if (kept.size > keep) { const [old, was] = kept.entries().next().value!; kept.delete(old); free(was?.buffer); }
		return b;
	};
	return {
		length, id,
		read(offset, into) {
			for (let done = 0; done < into.length;) {
				const at = offset + done, o = at % PIECE, n = Math.min(PIECE - o, into.length - done), b = get(Math.floor(at / PIECE));
				if (b) into.set(b.subarray(o, o + n), done); else into.fill(0, done, done + n);
				done += n;
			}
		},
	};
}
/** The started machine, from dist/. `piece`: piece `n` of the disk or of the machine's memory, unpacked. */
export const open = (x: Index, piece: (of: "disk" | "memory", n: number) => Uint8Array | undefined): Promise<Snapshot> =>
	loadSnapshot({ head: Uint8Array.from(atob(x.head), (c) => c.charCodeAt(0)), memory: [paged(x.memory, (n) => piece("memory", n))] }, machine(paged(x.disk, (n) => piece("disk", n)), x.settings));
export const sha256 = async (b: Uint8Array): Promise<string> => [...new Uint8Array(await crypto.subtle.digest("SHA-256", b as Uint8Array<ArrayBuffer>))].map((x) => x.toString(16).padStart(2, "0")).join("");

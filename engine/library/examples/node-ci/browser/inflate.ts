// SPDX-License-Identifier: MIT
// Unpacks raw deflate (RFC 1951) at once. A browser's own DecompressionStream answers later, and a disk request in the middle of a machine can't wait.

const LENGTH = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258], LENGTH_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const FAR = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577], FAR_BITS = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

const BAD = "this isn't deflate, or it is cut short";

/** From the next bits to a symbol and how many of them it takes: symbol << 4 | bits. */
interface Table { of: Uint16Array; bits: number }
function table(lengths: ArrayLike<number>): Table {
	const count = new Uint16Array(16), next = new Uint16Array(16);
	let bits = 0;
	for (let i = 0; i < lengths.length; i++) if (lengths[i]) { count[lengths[i]!]!++; bits = Math.max(bits, lengths[i]!); }
	for (let l = 1, code = 0; l < 16; l++) next[l] = code = (code + (l > 1 ? count[l - 1]! : 0)) << 1;
	const of = new Uint16Array(1 << bits);
	for (let s = 0; s < lengths.length; s++) {
		const l = lengths[s]!;
		if (!l) continue;
		let code = next[l]!++, back = 0;
		for (let i = 0; i < l; i++) { back = (back << 1) | (code & 1); code >>= 1; }
		for (let i = back; i < of.length; i += 1 << l) of[i] = (s << 4) | l;
	}
	return { of, bits };
}
const PLAIN = table(Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))), PLAIN_FAR = table(new Uint8Array(30).fill(5));

/** `size`: how many bytes come out. */
export function inflate(from: Uint8Array, size: number): Uint8Array<ArrayBuffer> {
	const out = new Uint8Array(size);
	let at = 0, to = 0, hold = 0, have = 0;
	const bits = (n: number): number => {
		while (have < n) { if (at >= from.length) throw new Error(BAD); hold |= from[at++]! << have; have += 8; }
		const v = hold & ((1 << n) - 1);
		hold >>>= n; have -= n;
		return v;
	};
	const symbol = (t: Table): number => {
		while (have < t.bits && at < from.length) { hold |= from[at++]! << have; have += 8; }
		const x = t.of[hold & ((1 << t.bits) - 1)]!, n = x & 15;
		if (!n || n > have) throw new Error(BAD);
		hold >>>= n; have -= n;
		return x >> 4;
	};
	for (let last = 0; !last;) {
		last = bits(1);
		const kind = bits(2);
		if (kind === 3) throw new Error(BAD);
		if (kind === 0) {
			at -= have >> 3; hold = have = 0;
			const n = from[at]! | (from[at + 1]! << 8);
			if (((from[at + 2]! | (from[at + 3]! << 8)) ^ n) !== 0xffff || to + n > size || at + 4 + n > from.length) throw new Error(BAD);
			out.set(from.subarray(at + 4, at + 4 + n), to);
			at += 4 + n; to += n;
			continue;
		}
		let text = PLAIN, far = PLAIN_FAR;
		if (kind === 2) {
			const texts = bits(5) + 257, fars = bits(5) + 1, n = bits(4) + 4, first = new Uint8Array(19), all = new Uint8Array(texts + fars);
			for (let i = 0; i < n; i++) first[ORDER[i]!] = bits(3);
			const t = table(first);
			for (let i = 0; i < all.length;) {
				const s = symbol(t);
				if (s < 16) { all[i++] = s; continue; }
				const was = s === 16 ? all[i - 1]! : 0, again = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7);
				all.fill(was, i, (i += again));
			}
			text = table(all.subarray(0, texts)); far = table(all.subarray(texts));
		}
		for (;;) {
			const s = symbol(text);
			if (s < 256) { out[to++] = s; continue; }
			if (s === 256) break;
			const n = LENGTH[s - 257]! + bits(LENGTH_BITS[s - 257]!), f = symbol(far), back = FAR[f]! + bits(FAR_BITS[f]!);
			if (back > to || to + n > size) throw new Error(BAD);
			for (let i = 0; i < n; i++, to++) out[to] = out[to - back]!;
		}
	}
	if (to !== size) throw new Error(`${to} bytes came out, not ${size}`);
	return out;
}

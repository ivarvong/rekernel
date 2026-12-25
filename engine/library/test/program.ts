// SPDX-License-Identifier: MIT
/** An arm64 program of a few functions, with a symbol table. A number is an instruction, a text a jump: "bl leaf". `pad`: where in the file it begins, a multiple of 0x10000. `writes`: it may change itself. */
export function program(code: Record<string, (number | string)[]>, { pad = 0, writes = false }: { pad?: number; writes?: boolean } = {}): Uint8Array {
	const at = new Map<string, number>(), words: number[] = [], names = Object.keys(code), base = 0x400000, start = 120 + pad, enc = new TextEncoder();
	for (const [name, list] of Object.entries(code)) { at.set(name, words.length); for (const x of list) if (typeof x === "string" && x.endsWith(":")) at.set(x.slice(0, -1), words.length); else words.push(0); }
	let i = 0;
	for (const list of Object.values(code)) for (const x of list) {
		if (typeof x === "number") { words[i++] = x; continue; }
		if (x.endsWith(":")) continue;
		const [op, to] = x.split(" ") as [string, string], d = at.get(to)! - i;
		words[i++] = (op === "bl" ? 0x94000000 | (d & 0x3ffffff) : op === "b.ne" ? 0x54000001 | (d & 0x7ffff) << 5 : op === "cbz" ? 0xb4000000 | (d & 0x7ffff) << 5 : /* adr x10 */ 0x1000000a | (d & 0x7ffff) << 5) >>> 0;
	}
	const text = start + 4 * words.length, strings = enc.encode(`\0${names.join("\0")}\0`), syms = text + (-text & 7), str = syms + 24 * (names.length + 1), sections = str + strings.length + (-(str + strings.length) & 7), b = new Uint8Array(sections + 3 * 64), dv = new DataView(b.buffer);
	const u = (o: number, ...v: number[]): void => v.forEach((x, k) => dv.setBigUint64(o + 8 * k, BigInt(x), true));
	b.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]); dv.setUint16(16, 2, true); dv.setUint16(18, 183, true); dv.setUint32(20, 1, true);
	u(24, base + start, 64, sections); [64, 56, 1, 64, 3, 0].forEach((x, k) => dv.setUint16(52 + 2 * k, x, true));
	dv.setUint32(64, 1, true); dv.setUint32(68, writes ? 7 : 5, true); u(72, pad, base + pad, base + pad, b.length - pad, b.length - pad, 0x10000);
	words.forEach((w, k) => dv.setUint32(start + 4 * k, w, true));
	names.forEach((n, k) => { const o = syms + 24 * (k + 1); dv.setUint32(o, names.slice(0, k).reduce((x, y) => x + enc.encode(y).length + 1, 1), true); b[o + 4] = 0x12; dv.setUint16(o + 6, 1, true); u(o + 8, base + start + 4 * at.get(n)!); });
	b.set(strings, str);
	dv.setUint32(sections + 64 + 4, 2, true); u(sections + 64 + 16, 0, syms, str - syms); dv.setUint32(sections + 64 + 40, 2, true); dv.setUint32(sections + 128 + 4, 3, true); u(sections + 128 + 16, 0, str, strings.length);
	return b;
}

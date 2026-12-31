// SPDX-License-Identifier: MIT
// Disk images with a FAT file system: makes them, writes files into them, reads files out of them. FAT12 and FAT16, short names.
const u16 = (b, o) => b[o] | (b[o + 1] << 8), u32 = (b, o) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;
const p16 = (b, o, v) => { b[o] = v; b[o + 1] = v >> 8; }, p32 = (b, o, v) => { p16(b, o, v & 0xffff); p16(b, o + 2, v >>> 16); };
/** Date and time as DOS writes them: 1 January 1990, before the clock that a run starts with, or make would build everything again. An image is a function of its files. */
const STAMP = [0, (1990 - 1980) << 9 | 1 << 5 | 1];

// The name is "MSDOS4.0" because MS-DOS 4 looks for it: without it, it guesses where the folders are, and loses files.
function format(b, o, { sectors, heads, track, hidden = 0, media, cluster, roots, fat, drive, label = "NO NAME    ", kind }) {
	b.set([0xeb, 0x3c, 0x90], o); b.set(Buffer.from("MSDOS4.0"), o + 3); p16(b, o + 11, 512); b[o + 13] = cluster; p16(b, o + 14, 1); b[o + 16] = 2; p16(b, o + 17, roots); if (sectors < 65536) p16(b, o + 19, sectors); else p32(b, o + 32, sectors);
	b[o + 21] = media; p16(b, o + 22, fat); p16(b, o + 24, track); p16(b, o + 26, heads); p32(b, o + 28, hidden); b[o + 36] = drive; b[o + 38] = 0x29; p32(b, o + 39, 0x20261231); b.set(Buffer.from(label.padEnd(11).slice(0, 11)), o + 43); b.set(Buffer.from(kind), o + 54); p16(b, o + 510, 0xaa55);
	for (let f = 0; f < 2; f++) { const at = o + 512 * (1 + f * fat); b[at] = media; b[at + 1] = 0xff; b[at + 2] = 0xff; if (kind === "FAT16   ") b[at + 3] = 0xff; }
}
/** An empty 1.44 MB diskette. */
export function floppy() { const b = new Uint8Array(1440 << 10); format(b, 0, { sectors: 2880, heads: 2, track: 18, media: 0xf0, cluster: 1, roots: 224, fat: 9, drive: 0, kind: "FAT12   " }); return b; }
/** An empty hard disk of `mb` megabytes (17 to 500) with one FAT16 partition. */
export function hard(mb = 32) {
	const cyl = Math.max(35, Math.round((mb * 2048) / (16 * 63))), b = new Uint8Array(cyl * 16 * 63 * 512), sectors = (cyl * 16 - 1) * 63; const cluster = [1, 2, 4, 8, 16, 32].find((c) => sectors / c < 65000), fat = Math.ceil(((sectors / cluster + 2) * 2) / 512);
	const e = 446; b[e] = 0x80; b.set([1, 1, 0], e + 1); b[e + 4] = sectors < 65536 ? 4 : 6; const last = cyl - 1; b.set([15, 63 | ((last >> 2) & 0xc0), last & 255], e + 5); p32(b, e + 8, 63); p32(b, e + 12, sectors); p16(b, 510, 0xaa55);
	b.set(MBR); format(b, 63 * 512, { sectors, heads: 16, track: 63, hidden: 63, media: 0xf8, cluster, roots: 512, fat, drive: 0x80, kind: "FAT16   " }); return b;
}
// Copies itself out of the way, loads the first sector of the first partition and jumps there: 16 bit code, written for this file.
const MBR = [0xfa, 0x31, 0xc0, 0x8e, 0xd8, 0x8e, 0xc0, 0x8e, 0xd0, 0xbc, 0, 0x7c, 0xfb, 0xfc, 0xbe, 0, 0x7c, 0xbf, 0, 6, 0xb9, 0, 1, 0xf3, 0xa5, 0xea, 0x1e, 6, 0, 0, 0xbe, 0xbe, 7, 0xb2, 0x80, 0x8a, 0x74, 1, 0x8b, 0x4c, 2, 0xbb, 0, 0x7c, 0xb8, 1, 2, 0xcd, 0x13, 0x72, 0xfe, 0xea, 0, 0x7c, 0, 0];

const short = (n) => { const [a, x = ""] = n.toUpperCase().split("."); if (!/^[^\s."*+,/:;<=>?[\\\]|]{1,8}$/.test(a) || x.length > 3 || n.split(".").length > 2) throw new Error(`${n} isn't a DOS file name (eight characters, a dot, three)`); return Buffer.from(a.padEnd(8) + x.padEnd(3), "latin1"); };
export class Fat {
	/** b: the image. It is changed in place. */
	constructor(b) {
		this.b = b; this.o = u16(b, 510) === 0xaa55 && b[0] !== 0xeb && b[0] !== 0xe9 && u32(b, 454) ? u32(b, 454) * 512 : 0; const o = this.o;
		this.cluster = b[o + 13] * 512; this.fat = o + u16(b, o + 14) * 512; this.fatSize = u16(b, o + 22) * 512; this.root = this.fat + b[o + 16] * this.fatSize; this.roots = u16(b, o + 17); this.data = this.root + this.roots * 32;
		const all = u16(b, o + 19) || u32(b, o + 32); this.count = Math.floor((all * 512 - (this.data - o)) / this.cluster); this.wide = this.count >= 4085; this.end = this.wide ? 0xfff8 : 0xff8;
	}
	next(c) { if (this.wide) return u16(this.b, this.fat + c * 2); const v = u16(this.b, this.fat + c + (c >> 1)); return c & 1 ? v >> 4 : v & 0xfff; }
	link(c, v) { for (let f = 0; f < 2; f++) { const at = this.fat + f * this.fatSize; if (this.wide) p16(this.b, at + c * 2, v); else { const k = at + c + (c >> 1), w = u16(this.b, k); p16(this.b, k, c & 1 ? (w & 15) | (v << 4) : (w & 0xf000) | v); } } }
	free() { for (let c = this.hint ?? 2; c < this.count + 2; c++) if (!this.next(c)) { this.hint = c; return c; } for (let c = 2; c < this.count + 2; c++) if (!this.next(c)) return c; throw new Error("the disk is full"); }
	at(c) { return this.data + (c - 2) * this.cluster; }
	chain(c) { const v = []; for (; c >= 2 && c < this.end && v.length <= this.count; c = this.next(c)) v.push(c); return v; }
	/** The places of a folder's entries. 0: the root. */
	slots(dir) { const v = []; if (!dir) for (let i = 0; i < this.roots; i++) v.push(this.root + i * 32); else for (const c of this.chain(dir)) for (let i = 0; i < this.cluster; i += 32) v.push(this.at(c) + i); return v; }
	*entries(dir) { for (const s of this.slots(dir)) { const f = this.b[s]; if (!f) return; if (f === 0xe5 || this.b[s + 11] & 8) continue; const t = Buffer.from(this.b.subarray(s, s + 11)).toString("latin1"); const n = (f === 5 ? "\xe5" + t.slice(1, 8) : t.slice(0, 8)).trimEnd() + (t.slice(8).trim() ? "." + t.slice(8).trimEnd() : ""); yield { name: n, folder: !!(this.b[s + 11] & 16), attributes: this.b[s + 11], first: u16(this.b, s + 26), size: u32(this.b, s + 28), slot: s }; } }
	find(path) { let dir = 0, e = null; for (const p of path.split(/[\\/]/).filter(Boolean)) { if (e && !e.folder) return null; e = [...this.entries(dir)].find((x) => x.name === p.toUpperCase()); if (!e) return null; dir = e.first; } return e ?? { folder: true, first: 0 }; }
	read(path) { const e = this.find(path); if (!e || e.folder) return null; return Buffer.concat(this.chain(e.first).map((c) => this.b.subarray(this.at(c), this.at(c) + this.cluster))).subarray(0, e.size); }
	entry(dir, name, attributes, first, size) {
		let s = this.slots(dir).find((s) => !this.b[s] || this.b[s] === 0xe5);
		if (s === undefined) { if (!dir) throw new Error("the root folder is full"); const c = this.free(); this.link(this.chain(dir).at(-1), c); this.link(c, this.end | 7); this.b.fill(0, this.at(c), this.at(c) + this.cluster); s = this.at(c); }
		this.b.fill(0, s, s + 32); this.b.set(name, s); this.b[s + 11] = attributes; p16(this.b, s + 22, STAMP[0]); p16(this.b, s + 24, STAMP[1]); p16(this.b, s + 26, first); p32(this.b, s + 28, size);
	}
	folder(path) { let dir = 0; for (const p of path.split(/[\\/]/).filter(Boolean)) { let e = [...this.entries(dir)].find((x) => x.name === p.toUpperCase()); if (!e) { const c = this.free(); this.link(c, this.end | 7); this.b.fill(0, this.at(c), this.at(c) + this.cluster); this.entry(dir, short(p), 16, c, 0); this.entry(c, Buffer.from(".          "), 16, c, 0); this.entry(c, Buffer.from("..         "), 16, dir, 0); e = { first: c }; } dir = e.first; } return dir; }
	remove(path) { const e = this.find(path); if (!e?.slot) return; for (const c of this.chain(e.first)) this.link(c, 0); this.hint = 2; this.b[e.slot] = 0xe5; }
	/** Writes a file, and the folders on its way. */
	write(path, data, attributes = 32) {
		const parts = path.split(/[\\/]/).filter(Boolean), name = parts.pop(), dir = this.folder(parts.join("/")); this.remove(path); let first = 0, last = 0;
		for (let i = 0; i < data.length; i += this.cluster) { const c = this.free(); this.link(c, this.end | 7); if (last) this.link(last, c); else first = c; last = c; const at = this.at(c); this.b.fill(0, at, at + this.cluster); this.b.set(data.subarray(i, i + this.cluster), at); } this.entry(dir, short(name), attributes, first, data.length);
	}
	/** Every file: [path, bytes]. */
	*files(dir = 0, path = "") { for (const e of this.entries(dir)) { if (e.name === "." || e.name === "..") continue; if (e.folder) yield* this.files(e.first, `${path}${e.name}/`); else yield [path + e.name, this.read(path + e.name)]; } }
}

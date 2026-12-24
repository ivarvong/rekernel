// SPDX-License-Identifier: MIT
// Which constants of guest/branches.c show in a trace of its stripped binary, in which class of record? The list is what the source says;
// the search looks only at recorded values, not at the code.   hidden.ts [prog=branches]
// Compilers write some of them another way: x < 777 as x <= 776, b > 5113 as (b >> 1) > 2556, x % 6421 as a multiplication by its inverse.
// Two constants have a second form, by compiler (Zig 0.17.1, gcc): the mask 0x30080 as two masks one after the other, and table[i] == 9 as i == 21, since only that entry is 9.
import { fileURLToPath } from "node:url";
import { type Class, Observer, type Rec } from "../src/observer.ts";
import { arg, run } from "../bin/run.ts";
const f64 = (x: number): bigint => new DataView(new Float64Array([x]).buffer).getBigUint64(0, true), here = fileURLToPath(new URL("..", import.meta.url));
const want: [string, string, bigint[]][] = [
	["x == 48611", "decisions", [48611n]], ["x < 777", "decisions", [777n, 776n]], ["x > 1999993", "decisions", [1999993n, 1999992n, 1999994n]], ["x == 31337 ? :", "decisions", [31337n]], ["a == 9241 && ...", "decisions", [9241n]], ["... && b > 5113, never reached", "decisions", [5113n, 5114n, 2556n]],
	["x & 0x4000", "decisions", [0x4000n]], ["x & 0x30080", "either", [0x30080n]], ["x < 0.8203125", "decisions", [f64(0.8203125)]], ["x == 3.0625", "decisions", [f64(3.0625)]], ["hash(x) == 0x5a5a5", "decisions", [0x5a5a5n]], ["compare and swap 4242", "decisions", [4242n]],
	["x % 6421 == 77, a multiplication by 1/6421", "arith", [6421n]], ["hash multiplier 2654435761", "arith", [2654435761n]], ["table[21] == 9: index 21, value 9", "load", [21n]], ["switch (x & 15), a table: its values", "load", []],
];
const { rec } = await run({ files: { "/bin/p": `${here}guest/build/${arg("prog", "branches")}` }, cmd: "/bin/p 7 600", observe: { programs: ["/bin/p"], code: "all", classes: ["branch", "select", "chain", "vector", "cas", "load", "jump", "arith"] as Class[], limit: 2000 } });
const by = { decisions: [] as Rec[], load: [] as Rec[], arith: [] as Rec[], jump: [] as Rec[] };
for (const r of (rec as Observer).records()) (r.kind === "load" || r.kind === "arith" || r.kind === "jump" ? by[r.kind] : by.decisions).push(r);
// A constant is a value that never changes at its place, seen at least three times beside others that do. (A counter passes any number once.)
const fixed = (l: Rec[], side: (r: Rec) => bigint, other: (r: Rec) => bigint, v: (x: bigint) => boolean, least = 3): string[] => {
	const t = new Map<number, [Set<bigint>, Set<bigint>]>();
	for (const r of l) { const e = t.get(r.offset) ?? [new Set(), new Set()]; t.set(r.offset, e); e[0].add(side(r)); e[1].add(other(r)); }
	return [...t].filter(([, [s, o]]) => s.size === 1 && o.size >= least && v([...s][0]!)).map(([o]) => o.toString(16));
};
const inverse = (x: bigint): bigint => { let y = x; for (let i = 0; i < 5; i++) y = BigInt.asUintN(32, y * (2n - x * y)); return y; };
const places = (l: Rec[]): Map<number, Rec[]> => { const t = new Map<number, Rec[]>(); for (const r of l) t.set(r.offset, [...(t.get(r.offset) ?? []), r]); return t; };
const other: Record<string, () => string[]> = {
	// The second AND works on what the first left, and the bits in both masks are the constant.
	"x & 0x30080": () => { const second = places(by.decisions.filter((r) => r.kind === "and")); return [...places(by.arith.filter((r) => r.op === 32))].flatMap(([p, l]) => {
		const m = l[0]!.b, left = new Set(l.map((r) => r.a & m));
		return l.length < 3 || l.some((r) => r.b !== m) ? [] : [...second].filter(([q, k]) => q > p && q <= p + 16 && k.length > 2 && k.every((r) => r.b === k[0]!.b && left.has(r.a)) && (m & k[0]!.b) === 0x30080n).map(([q]) => `${p.toString(16)}+${q.toString(16)} (two masks)`); }); },
	// Against an index: never above 63.
	"table[21] == 9: index 21, value 9": () => [...places(by.decisions)].filter(([, l]) => l.every((r) => r.b === 21n && r.a < 64n) && new Set(l.map((r) => r.a)).size > 2).map(([p]) => `${p.toString(16)} (index == 21)`),
};
let n = 0;
for (const [name, cls, vals] of want) {
	const l = cls === "either" ? [...by.decisions, ...by.arith] : by[cls as keyof typeof by], hit = (x: bigint): boolean => vals.includes(x) || (cls === "arith" && (x & 1n) === 1n && x < 1n << 32n && vals.includes(inverse(x)));
	let at: string[];
	if (cls === "load") {
		const t = new Map<number, Map<bigint, bigint>>(); for (const r of l) if (r.c < 64n) { const m = t.get(r.offset) ?? new Map(); t.set(r.offset, m); m.set(r.c, r.b); }
		at = [...t].filter(([, m]) => (vals.length ? m.get(21n) === 9n && m.get(7n) === 3n && m.get(40n) === 1n : m.get(3n) === 90n && m.get(6n) === 71n && m.get(9n) === 44n)).map(([o]) => o.toString(16));
	} else at = [...fixed(l, (r) => r.b, (r) => r.a, hit), ...fixed(l, (r) => r.a, (r) => r.b, hit), ...fixed(l.filter((r) => /ccmp/.test(r.use)), (r) => r.d, (r) => r.a, hit), ...fixed(l.filter((r) => r.kind === "cas"), (r) => r.a, (r) => r.b, hit, 2), ...fixed(l, (r) => r.b, (r) => r.a, (x) => x === 4242n && hit(x), 2)]; // that cell only ever holds two values
	if (!at.length) at = other[name]?.() ?? [];
	n += +(at.length > 0); console.log(`${at.length ? "ok  " : "no  "} ${name.padEnd(44)} ${cls.padEnd(9)} ${at.slice(0, 4).join(" ")}`);
}
console.log(`${n} of ${want.length}`); process.exit(n === want.length ? 0 : 1);

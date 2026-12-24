// SPDX-License-Identifier: MIT
// For what shapes of functions does the engine's stack overflow before the count does? Hand-made recursion: P params of type t, L locals, O operands standing on the stack during the call.
//   node [--liftoff-only | --no-liftoff] test/frames.ts [most locals]        fails if one overflows before a count of DEPTH, and some room
import { DEPTH } from "../src/native.ts";
import { prepare } from "../src/prepare.ts";
const leb = (x: number): number[] => { const o = []; for (;;) { const b = x % 128; x = Math.floor(x / 128); if (!x) { o.push(b); return o; } o.push(b + 128); } }, sleb = (x: number): number[] => { const o = []; for (;;) { const b = x & 127; x >>= 7; if ((x === 0 && !(b & 64)) || (x === -1 && b & 64)) { o.push(b); return o; } o.push(b + 128); } };
const str = (s: string) => [s.length, ...Buffer.from(s)], sec = (id: number, b: number[]) => [id, ...leb(b.length), ...b], vec = (a: number[][]) => [...leb(a.length), ...a.flat()], I = 0x7e;
const K: any = { i64: [0x7e, [0x42, 1], 0x7c], i32: [0x7f, [0x41, 1], 0x6a], f64: [0x7c, [0x44, 0, 0, 0, 0, 0, 0, 0xf0, 0x3f], 0xa0], f32: [0x7d, [0x43, 0, 0, 0x80, 0x3f], 0x92] };
function mod(t: string, P: number, L: number, O: number): Uint8Array {
	const [ty, one, add] = K[t]; const get = (i: number) => [0x20, ...leb(i)], set = (i: number) => [0x21, ...leb(i)];
	// f(p0.., ) -> t : g1++ ; locals from params; push O values; call f(locals...) ; add all; add locals
	const body: number[] = [...leb(L ? 1 : 0), ...(L ? [...leb(L), ty] : []), 0x23, 1, 0x42, 1, 0x7c, 0x24, 1];
	const n = P + L; for (let i = 0; i < L; i++) body.push(...get(n ? i % Math.max(1, P + i) : 0), ...one, add, ...set(P + i));
	for (let i = 0; i < O; i++) body.push(...(n ? get(i % n) : one), ...one, add);
	for (let i = 0; i < P; i++) body.push(...get((i + 1) % n), ...one, add);
	body.push(0x10, 2); for (let i = 0; i < O; i++) body.push(add); for (let i = 0; i < n; i++) body.push(...get(i), add); body.push(0x0b);
	const start = [0, ...Array.from({ length: P }, () => one).flat(), 0x10, 2, 0x1a, 0x0b];
	const bodies = [start, body];
	return Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...sec(1, vec([[0x60, 7, I, I, I, I, I, I, I, 1, I], [0x60, 1, I, 0], [0x60, ...leb(P), ...Array(P).fill(ty), 1, ty]])), ...sec(2, vec([[...str("kw"), ...str("syscall"), 0, 0]])), ...sec(3, [2, 1, 2]), ...sec(5, [1, 4, 1]), ...sec(6, vec([[I, 0, 0x42, ...sleb(9000), 0x0b], [I, 1, 0x42, 0, 0x0b]])), ...sec(7, vec([[...str("memory"), 2, 0], [...str("_start_c"), 0, 1], [...str("__heap_base"), 3, 0], [...str("n"), 3, 1]])), ...sec(10, vec(bodies.map((b) => [...leb(b.length), ...b])))]);
}
const go = async (b: Uint8Array): Promise<[number, number]> => { const x = new WebAssembly.Instance(new WebAssembly.Module(b as any), { kw: { syscall: new (WebAssembly as any).Suspending(async () => 0n) } } as any).exports as any; x.rk_fuel.value = 1n << 60n; x.rk_depth.value = 2 ** 31 - 1; x.rk_cap.value = 100n; let e: any; try { await (WebAssembly as any).promising(x._start_c)(0n); } catch (y) { e = y; } if (!/stack/.test(e?.message)) throw new Error(String(e)); return [Number(x.n.value), 2 ** 31 - 1 - x.rk_depth.value]; };
const rows: [number, string][] = [];
for (const t of ["i64", "f64", "f32"]) for (const P of [0, 1, 5, 8, 16, 30, 100, 400, 1000]) for (const L of [0, 3, 20, 200, 2000].filter((x) => x <= Number(process.argv[2] ?? 2000))) for (const O of [0, 3, 20, 200]) { if (P + L === 0 && O === 0) continue; const [n, c] = await go(await prepare(mod(t, P, L, O))); rows.push([c, `${t} P${P} L${L} O${O}: ${n} deep, ${(984 * 1024 / n).toFixed(0)} bytes each, counted ${(c / n).toFixed(0)}, overflow at a count of ${c}`]); }
rows.sort((a, b) => a[0] - b[0]); console.log(process.execArgv.join(" ") || "default", rows.length, "shapes"); console.log(rows.slice(0, 6).map((r) => r[1]).join("\n"));
process.exit(rows[0]![0] > DEPTH + 40_000 ? 0 : 1); // a function that calls nothing may add 4 KiB, and the engine's own part a little

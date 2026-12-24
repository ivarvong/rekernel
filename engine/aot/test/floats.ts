// SPDX-License-Identifier: MIT
// node [flags of V8] test/floats.ts COUNT raw|prepared: float expression trees over NaNs with other bits, all results stored; prints one hash per module
import { prepare } from "../src/prepare.ts"; import { exec } from "./fuzz.ts";
const leb = (x: number): number[] => (x < 128 ? [x] : [x % 128 + 128, ...leb(Math.floor(x / 128))]), sleb = (x: number): number[] => { const o = []; for (;;) { const b = x & 127; x >>= 7; if ((x === 0 && !(b & 64)) || (x === -1 && b & 64)) { o.push(b); return o; } o.push(b + 128); } };
const str = (s: string) => [s.length, ...Buffer.from(s)], sec = (id: number, b: number[]) => [id, ...leb(b.length), ...b], vec = (a: number[][]) => [...leb(a.length), ...a.flat()], I = 0x7e, f = 0x7d, d = 0x7c;
const mod = (seed: number) => { let x = seed * 7919 + 1; const R = (n: number) => Math.floor((x = (x * 48271) % 2147483647) / 2147483647 * n);
  const loc = (t: number) => (t === d ? 0 : 8) + R(8);
  const e = (t: number, k: number): number[] => { if (k <= 0) return [0x20, loc(t)]; const o = R(16), D = t === d;
    if (o < 7) return [...e(t, k - 1), ...e(t, k - 1 - R(2)), (D ? 0xa0 : 0x92) + R(7)];
    if (o === 7) return [...e(t, k - 1), (D ? 0x99 : 0x8b) + R(7)]; if (o === 8) return D ? [...e(f, k - 1), 0xbb] : [...e(d, k - 1), 0xb6];
    if (o === 9) return [...e(t, k - 1), ...e(t, k - 1), ...cond(k - 1), 0x1b]; if (o === 10) return [0x02, t, ...e(t, k - 1), ...cond(k - 1), 0x0d, 0, 0x1a, ...e(t, k - 1), 0x0b];
    if (o === 11) return [...cond(k - 1), 0x04, t, ...e(t, k - 1), 5, ...e(t, k - 1), 0x0b]; if (o === 12) return [...e(t, k - 1), 0x22, loc(t)]; if (o === 13) return [...e(t, k - 1), ...e(t, k - 1), 0x10, D ? 2 : 3];
    if (o === 14) return D ? [...e(t, k - 1), 0xbd, 0x42, 0, 0x7c, 0xbf] : [...e(t, k - 1), 0xbc, 0x41, 0, 0x6a, 0xbe]; return [0x20, loc(t)]; };
  const cond = (k: number): number[] => [...e(d, Math.min(k, 1)), 0xbd, 0xa7, 0x41, 1, 0x71];
  const body: number[] = []; for (let q = 0; q < 8; q++) { body.push(0x42, ...sleb(1024 + q * 8), 0x2b, 0, 0, 0x21, q, 0x42, ...sleb(1088 + q * 8), 0x2a, 0, 0, 0x21, 8 + q); }
  body.push(0x03, 0x40); for (let q = 0; q < 12; q++) { const t = R(2) ? d : f; body.push(...e(t, 4), 0x21, loc(t)); } for (let q = 0; q < 8; q++) body.push(0x20, 16, 0x42, ...sleb(2048 + q * 8), 0x7c, 0x20, q, 0x39, 0, 0, 0x20, 16, 0x42, ...sleb(2112 + q * 8), 0x7c, 0x20, 8 + q, 0x38, 0, 0);
  body.push(0x20, 16, 0x42, ...sleb(128), 0x7c, 0x22, 16, 0x42, ...sleb(6400), 0x53, 0x0d, 0, 0x0b, 0x0b);
  const data: number[] = []; for (let q = 0; q < 8; q++) { const b = Buffer.alloc(8); const z = R(4); if (z < 3) b.writeBigUInt64LE((z ? 0x7ff8000000000000n : 0xfff8000000000000n) + BigInt(1 + R(99))); else b.writeDoubleLE(R(100) - 50); data.push(...b); } for (let q = 0; q < 8; q++) { const b = Buffer.alloc(8); if (R(4)) b.writeUInt32LE((R(2) ? 0x7fc00000 : 0xffc00000) + 1 + R(99)); else b.writeFloatLE(R(9)); data.push(...b); }
  const bodies = [[3, 8, d, 8, f, 1, I, ...body].map((v) => v), [0, 0x20, 0, 0x20, 1, 0xa0, 0x0b], [0, 0x20, 0, 0x20, 1, 0x94, 0x0b]];
  // parameter 0 of _start_c shifts the locals: give it a body that calls function 4
  const start = [0, 0x10, 4, 0x0b];
  return Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...sec(1, vec([[0x60, 7, I, I, I, I, I, I, I, 1, I], [0x60, 1, I, 0], [0x60, 2, d, d, 1, d], [0x60, 2, f, f, 1, f], [0x60, 0, 0]])), ...sec(2, vec([[...str("kw"), ...str("syscall"), 0, 0]])), ...sec(3, [4, 1, 2, 3, 4]), ...sec(5, [1, 4, 1]), ...sec(6, vec([[I, 0, 0x42, ...sleb(9000), 0x0b]])), ...sec(7, vec([[...str("memory"), 2, 0], [...str("_start_c"), 0, 1], [...str("__heap_base"), 3, 0], [...str("c"), 3, 0]])), ...sec(10, vec([start, bodies[1]!, bodies[2]!, bodies[0]!].map((b) => [...leb(b.length), ...b]))), ...sec(11, vec([[0, 0x42, ...sleb(1024), 0x0b, ...leb(data.length), ...data]]))]); };
const p = process.argv[3] === "prepared"; for (let s = 1; s <= Number(process.argv[2]); s++) { let b = mod(s); if (p) b = await prepare(b); const r = exec(new WebAssembly.Module(b as any), p); console.log(s, r.how, r.memory, r.fuel); } process.exit(0);

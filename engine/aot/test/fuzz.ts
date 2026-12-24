// SPDX-License-Identifier: MIT
// node test/fuzz.ts FIRST COUNT: random valid wasm64 modules; the original and what prepare() makes of it must give the same results and memory
import { prepare } from "../src/prepare.ts";
import { createHash } from "node:crypto";
const I32 = 0x7f, I64 = 0x7e, F32 = 0x7d, F64 = 0x7c, TY = [I32, I64, F32, F64];
const leb = (x: number): number[] => { const o = []; for (;;) { const b = x % 128; x = Math.floor(x / 128); if (!x) { o.push(b); return o; } o.push(b + 128); } };
const sleb = (x: bigint | number): number[] => { let v = BigInt(x); const o = []; for (;;) { const b = Number(v & 127n); v >>= 7n; if ((v === 0n && !(b & 64)) || (v === -1n && b & 64)) { o.push(b); return o; } o.push(b + 128); } };
const str = (s: string) => [s.length, ...Buffer.from(s)], sec = (id: number, b: number[]) => [id, ...leb(b.length), ...b], vec = (a: number[][]) => [...leb(a.length), ...a.flat()];
export function gen(seed: number, nanfree: boolean): Uint8Array {
  let s = BigInt(seed) * 0x9e3779b97f4a7c15n & 0xffffffffffffffffn | 1n; const R = (n: number): number => { s ^= s << 13n & 0xffffffffffffffffn; s ^= s >> 7n; s ^= s << 17n & 0xffffffffffffffffn; return Number((s >> 11n) % BigInt(n)); };
  const T = () => TY[R(4)]!, some = (n: number) => Array.from({ length: R(n + 1) }, T);
  const types: { p: number[]; r: number[] }[] = [{ p: [I64, I64, I64, I64, I64, I64, I64], r: [I64] }]; const ty = (p: number[], r: number[]) => { const i = types.findIndex((t) => `${t.p}` === `${p}` && `${t.r}` === `${r}`); if (i >= 0) return i; types.push({ p, r }); return types.length - 1; };
  // functions: 0 import, 1 _start_c, 2 bits64, 3 bits32, 4.. random
  const NF = 2 + R(5), sig = [{ p: types[0]!.p, r: [I64] }, { p: [I64], r: [] }, { p: [F64], r: [I64] }, { p: [F32], r: [I32] }, ...Array.from({ length: NF }, () => ({ p: some(4), r: some(3) }))];
  const tags = [ty([], []), ty([I64], []), ty([F64, I32], [])]; const tagT = [[], [I64], [F64, I32]] as number[][];
  const K = (t: number): number[] => !nanfree && t === F32 && R(2) ? [0x43, 1 + R(9), 0, 0xc0 + R(16), R(2) ? 0x7f : 0xff] : !nanfree && t === F64 && R(2) ? [0x44, 1 + R(9), 0, 0, 0, 0, 0, 0xf8 + R(4), R(2) ? 0x7f : 0xff] : t === I32 ? [0x41, ...sleb(R(3) ? R(200) - 100 : R(2 ** 31) - 2 ** 30)] : t === I64 ? [0x42, ...sleb(R(3) ? R(200) - 100 : R(2 ** 50))] : t === F32 ? [0x43, ...Buffer.from(new Float32Array([[0, 1.5, -2, Infinity, -Infinity, NaN, 3e38, 1e-40][R(8)]!]).buffer)] : [0x44, ...Buffer.from(new Float64Array([[0, 1.5, -2, Infinity, -Infinity, NaN, 1e308, 5e-324][R(8)]!]).buffer)];
  const body = (fi: number): number[] => {
    const p = sig[fi]!.p, res = sig[fi]!.r, loc = [...p, ...Array.from({ length: R(8) }, T)], c: number[] = []; let left = 30 + R(170);
    type F = { base: number; label: number[]; end: number[]; dead: boolean; c?: boolean }; const fr: F[] = [{ base: 0, label: res, end: res, dead: false }]; const st: number[] = [];
    const top = () => fr.at(-1)!, push = (t: number) => st.push(t), avail = () => st.length - top().base;
    const value = (t: number): void => { const l = loc.map((x, i) => (x === t ? i : -1)).filter((x) => x >= 0); if (l.length && R(3)) c.push(0x20, l[R(l.length)]!); else if (R(3) === 0 && (t === I32 || t === I64)) c.push(0x23, t === I32 ? 1 : 2); else c.push(...K(t)); push(t); };
    const suffix = (w: number[]) => w.length <= avail() && w.every((t, i) => st[st.length - w.length + i] === t);
    const need = (w: number[]) => { if (!suffix(w)) for (const t of w) value(t); };
    const popn = (n: number) => { st.length -= Math.min(n, avail()); };
    /** operands: in live code push what's missing; in dead code rely on polymorphism if the known ones fit */
    const args = (w: number[]): void => { if (top().dead && R(2)) { let ok = true; for (let i = 0; i < Math.min(w.length, avail()); i++) if (st[st.length - 1 - i] !== w[w.length - 1 - i]) ok = false; if (ok) { popn(w.length); return; } } need(w); popn(w.length); };
    const bt = (p: number[], r: number[]): number[] => p.length || r.length > 1 || R(4) === 0 ? sleb(ty(p, r)) : r.length ? [r[0]!] : [0x40];
    const guard = () => { c.push(0x23, 1, 0x41, 1, 0x6b, 0x24, 1, 0x23, 1, 0x41, 0, 0x48, 0x04, 0x40); const at = st.length; for (const t of res) { c.push(...K(t)); } c.push(0x0f, 0x0b); st.length = at; };
    const bin: Record<number, [number, number][]> = { [I32]: [[0x46, 0x4f], [0x6a, 0x6c], [0x71, 0x78]], [I64]: [[0x51, 0x5a], [0x7c, 0x7e], [0x83, 0x8a]], [F32]: [[0x5b, 0x60], [0x92, nanfree ? 0x97 : 0x98]], [F64]: [[0x61, 0x66], [0xa0, nanfree ? 0xa5 : 0xa6]] };
    const un: [number, number, number][] = [[0x45, I32, I32], [0x50, I64, I32], [0x67, I32, I32], [0x79, I64, I64], [0xa7, I64, I32], [0xac, I32, I64], [0xad, I32, I64], [0xb2, I32, F32], [0xb5, I64, F32], [0xb6, F64, F32], [0xb7, I32, F64], [0xba, I64, F64], [0xbb, F32, F64], [0x9a, F64, F64], [0x99, F64, F64], [0x8b, F32, F32], [0x8c, F32, F32], [0x9f, F64, F64], [0x91, F32, F32], [0x9b, F64, F64], [0x9e, F64, F64], [0x8d, F32, F32], [0xbe, I32, F32], [0xbf, I64, F64], [0xc0, I32, I32], [0xc4, I64, I64], ...(nanfree ? [] : [[0xbc, F32, I32], [0xbd, F64, I64]] as [number, number, number][])];
    const jump = (): void => { top().dead = true; st.length = top().base; };
    const close = (): void => { const f = top(); if (f.dead && R(2) && avail() === 0) { /* polymorphic */ } else if (!(suffix(f.end) && avail() === f.end.length)) { while (avail()) { c.push(0x1a); st.pop(); } if (!f.dead || R(2)) for (const t of f.end) value(t); } };
    const inner = (depth: number): void => {
      for (let n = 2 + R(12); n && left > 0; n--) { left--; one(depth); }
      if (depth) close();
    };
    const one = (depth: number): void => {
      const k = R(38);
      if (k < 5) value(T());
      else if (k < 12) { const t = T(), g = bin[t]!, [a, b] = g[R(g.length)]!, op = a + R(b - a + 1); args([t, t]); c.push(op); push(a === g[0]![0] ? I32 : t); }
      else if (k < 16) { const [op, a, r] = un[R(un.length)]!; args([a]); c.push(op); push(r); }
      else if (k === 16 || k === 17) { if (loc.length) { const l = R(loc.length); args([loc[l]!]); if (R(2)) c.push(0x21, l); else { c.push(0x22, l); push(loc[l]!); } } }
      else if (k === 18) { if (avail()) { c.push(0x1a); st.pop(); } }
      else if (k === 19) { const t = T(); args([t, t, I32]); if (R(2)) c.push(0x1b); else c.push(0x1c, 1, t); push(t); }
      else if (k === 20) { // store: address masked
        const t = T(); if (nanfree && t >= F64 && t <= F32) { args([t]); c.push(0x10, t === F64 ? 2 : 3); push(t === F64 ? I64 : I32); const u = t === F64 ? I64 : I32; const l = loc.indexOf(u); if (l < 0) return; c.push(0x21, l); st.pop(); c.push(0x42, ...sleb(1024 + R(4000)), 0x20, l, u === I64 ? 0x37 : 0x36, 0, 0); }
        else { const l = loc.indexOf(t); if (l < 0) return; c.push(0x42, ...sleb(1024 + R(4000)), 0x20, l, t === I32 ? 0x36 : t === I64 ? 0x37 : t === F32 ? 0x38 : 0x39, 0, R(8)); } }
      else if (k === 21) { const t = T(); if (nanfree && (t === F32 || t === F64)) return; args([I64]); c.push(0x42, ...sleb(4095), 0x83, t === I32 ? 0x28 : t === I64 ? 0x29 : t === F32 ? 0x2a : 0x2b, 0, 0); push(t); }
      else if (k < 29 && depth < 7) {
        const kind = [2, 3, 4, 6][R(4)]!; if (kind === 4) args([I32]);
        let np = R(3); np = Math.min(np, avail()); const ps = np ? st.slice(-np) : [], r = some(2); popn(np); const dead = false;
        c.push(kind, ...bt(ps, r)); const outerDead = top().dead; fr.push({ base: st.length, label: kind === 3 ? ps : r, end: r, dead }); st.push(...ps); if (kind === 3) guard(); inner(depth + 1); st.length = top().base;
        if (kind === 4) { if (R(3) || `${ps}` !== `${r}`) { c.push(5); top().dead = false; st.push(...ps); inner(depth + 1); } }
        if (kind === 6) { let delegate = false; if (R(6) === 0) { c.push(0x18, R(fr.length - 1)); delegate = true; } else { top().c = true; for (let q = R(3); q; q--) { const g = R(3); st.length = top().base; top().dead = false; c.push(7, g); st.push(...tagT[g]!); inner(depth + 1); } if (R(2)) { st.length = top().base; top().dead = false; c.push(0x19); inner(depth + 1); } }
          if (delegate) { st.length = top().base; fr.pop(); st.push(...r); return; } }
        c.push(0x0b); st.length = top().base; fr.pop(); void outerDead; st.push(...r);
      }
      else if (k === 29 || k === 30) { const d = R(fr.length), l = fr[fr.length - 1 - d]!.label; need(l); if (top().dead) return; value(I32); st.pop(); c.push(0x0d, d); }
      else if (k === 31 && R(2)) { const d = R(fr.length), l = fr[fr.length - 1 - d]!.label; need(l); c.push(0x0c, d); jump(); }
      else if (k === 32) { const d = R(fr.length), l = fr[fr.length - 1 - d]!.label, same = fr.map((f, i) => (`${f.label}` === `${l}` ? fr.length - 1 - i : -1)).filter((x) => x >= 0); need(l); if (top().dead) return; value(I32); c.push(0x0e, ...vec(Array.from({ length: R(5) }, () => [same[R(same.length)]!])), d); jump(); }
      else if (k === 33) { if (R(3) === 0) { need(res); c.push(0x0f); jump(); } else if (R(6) === 0) { c.push(0); jump(); } }
      else if (k === 34) { const g = R(3); if (R(2)) { need(tagT[g]!); c.push(8, g); jump(); } else { const h = fr.map((f, i) => (f.c ? fr.length - 1 - i : -1)).filter((x) => x >= 0); if (h.length) { c.push(9, h[R(h.length)]!); jump(); } } }
      else if (k === 35) { const j = 4 + R(NF); need(sig[j]!.p); popn(sig[j]!.p.length); c.push(0x10, j); st.push(...sig[j]!.r); }
      else if (k === 36) { const j = 4 + R(NF); if (top().dead) return; need(sig[j]!.p); c.push(0x42, ...sleb(R(12) ? j : R(NF + 6)), 0x11, ...leb(ty(sig[j]!.p, sig[j]!.r)), 0); popn(sig[j]!.p.length); st.push(...sig[j]!.r); }
      else if (k === 37) { const z = R(4); if (z === 0) { c.push(0x42, R(3), 0x40, 0); push(I64); } else if (z === 1) { c.push(0x3f, 0); push(I64); } else { c.push(0x42, ...sleb(1024 + R(4000)), 0x42, ...sleb(z === 2 ? 1024 + R(4000) : 0), ...(z === 2 ? [] : [0xa7]), 0x42, ...sleb(R(300)), 0xfc, ...(z === 2 ? [10, 0, 0] : [11, 0])); } }
    };
    // recursion is bounded by the counter
    guard(); inner(0); while (left > 0 && !top().dead) { left--; one(0); } close(); c.push(0x0b);
    return [...vec(loc.slice(p.length).map((t) => [1, t])), ...c];
  };
  const rnd = sig.slice(4).map((_, i) => body(i + 4));
  // _start_c calls each random function with constants and stores the results
  const start: number[] = []; const sl: number[] = [];
  let out = 8192;
  for (let j = 4; j < sig.length; j++) for (let q = 0; q < 2; q++) { for (const t of sig[j]!.p) start.push(...K(t)); start.push(0x10, j); for (const t of [...sig[j]!.r].reverse()) { const l = 1 + TY.indexOf(t); start.push(0x21, l); if (t === F64 || t === F32) start.push(0x42, ...sleb(out), 0x20, l, 0x10, t === F64 ? 2 : 3, t === F64 ? 0x37 : 0x36, 0, 0); else start.push(0x42, ...sleb(out), 0x20, l, t === I32 ? 0x36 : 0x37, 0, 0); out += 8; } }
  start.push(0x0b); void sl;
  const bodies = [[...vec(TY.map((t) => [1, t])), ...start], [0, 0x20, 0, 0x20, 0, 0x61, 0x04, I64, 0x20, 0, 0xbd, 5, 0x42, ...sleb(77), 0x0b, 0x0b], [0, 0x20, 0, 0x20, 0, 0x5b, 0x04, I32, 0x20, 0, 0xbc, 5, 0x41, ...sleb(77), 0x0b, 0x0b], ...rnd];
  const fs = sig.slice(1).map((x) => leb(ty(x.p, x.r)));
  return Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...sec(1, vec(types.map((t) => [0x60, ...vec(t.p.map((x) => [x])), ...vec(t.r.map((x) => [x]))]))), ...sec(2, vec([[...str("kw"), ...str("syscall"), 0, 0]])), ...sec(3, vec(fs)), ...sec(4, [1, 0x70, 4, ...leb(sig.length + 3)]), ...sec(5, [1, 4, 1]), ...sec(13, vec(tags.map((t) => [0, ...leb(t)]))), ...sec(6, vec([[I64, 0, 0x42, ...sleb(9000), 0x0b], [I32, 1, 0x41, ...sleb(400), 0x0b], [I64, 1, 0x42, 5, 0x0b]])), ...sec(7, vec([[...str("memory"), 2, 0], [...str("_start_c"), 0, 1], [...str("__heap_base"), 3, 0], [...str("c"), 3, 1]])), ...sec(9, vec([[0, 0x42, 0, 0x0b, ...vec(sig.map((_, i) => leb(i)))]])), ...sec(10, vec(bodies.map((b) => [...leb(b.length), ...b])))]);
}
export function exec(m: any, prepared: boolean): { how: string; memory: string; fuel: string; depth: number } {
  const x: any = new WebAssembly.Instance(m, { kw: { syscall: () => 0n } }).exports; let how = "ok";
  if (prepared) { x.rk_fuel.value = 1n << 60n; x.rk_depth.value = 900000; x.rk_cap.value = 1n << 20n; }
  try { x._start_c(0n); } catch (e: any) { how = e instanceof (WebAssembly as any).Exception ? "exception" : `${e.name}: ${e.message}`; }
  return { how, memory: createHash("sha1").update(new Uint8Array(x.memory.buffer)).digest("hex") + x.memory.buffer.byteLength + "/" + x.c.value, fuel: prepared ? String((1n << 60n) - x.rk_fuel.value) : "", depth: prepared ? x.rk_depth.value : 0 };
}
if (process.argv[1]!.endsWith("fuzz.ts")) {
  const [first, count, mode] = [Number(process.argv[2]), Number(process.argv[3]), process.argv[4]]; const n: Record<string, number> = {}; const all = createHash("sha256"); const ex: Record<string, number[]> = {};
  const add = (k: string, s: number) => { n[k] = (n[k] ?? 0) + 1; if ((ex[k] ??= []).length < 4) ex[k].push(s); };
  for (let s = first; s < first + count; s++) {
    const b = gen(s, mode !== "nan"); let m: any; if (!WebAssembly.validate(b as BufferSource)) { add("generator made an invalid module", s); continue; }
    m = new WebAssembly.Module(b as BufferSource); let q: Uint8Array;
    try { q = await prepare(b); } catch (e: any) { add(`prepare: ${e.name} ${e.message}`, s); continue; }
    let pm: any; try { pm = new WebAssembly.Module(q as BufferSource); } catch (e: any) { add(`INVALID AFTER prepare: ${e.message.slice(0, 120)}`, s); continue; }
    const y = exec(pm, true); all.update(JSON.stringify([s, y])); 
    if (mode === "nan") { add(y.how, s); if (process.argv[5]) console.log(s, JSON.stringify(y)); continue; }
    const x = exec(m, false);
    if (x.how !== y.how || x.memory !== y.memory) add(`DIFFERENT (${x.how} / ${y.how})`, s); else add(`same: ${x.how}`, s);
    if (y.how === "ok" && y.depth !== 900000) add("DEPTH IS NOT RESTORED", s);
  }
  for (const k in n) console.log(n[k], k, k.startsWith("same") ? "" : ex[k]!.join(",")); console.log(all.digest("hex").slice(0, 16)); process.exit(Object.keys(n).every((k) => k.startsWith("same")) ? 0 : 1);
}

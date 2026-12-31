// SPDX-License-Identifier: MIT
//! Holds the coprocessor against the one in this computer (x86-64 only). See x87.sh.
//!   x87 make COUNT SEED > IN        x87 compare IN OUT
use pc::{bus::Bus, cpu::*, f80::F};
use std::io::Write;
const N: usize = 128;
struct Rng(u64);
impl Rng { fn next(&mut self) -> u64 { self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15); let mut z = self.0; z = (z ^ z >> 30).wrapping_mul(0xbf58_476d_1ce4_e5b9); z = (z ^ z >> 27).wrapping_mul(0x94d0_49bb_1331_11eb); z ^ z >> 31 } fn below(&mut self, n: u64) -> u64 { self.next() % n } }
fn man(r: &mut Rng) -> u64 { let v = r.next() | 1 << 63; match r.below(6) { 0 => 1 << 63, 1 => !0, 2 => v & !0 << r.below(63), 3 => v & !0 << 40 | r.below(3) << 39, 4 => v & !0 << 11 | r.below(4) << 9, _ => v } }
fn value(r: &mut Rng) -> F {
    let s = (r.next() as u16) & 0x8000;
    match r.below(20) {
        0 => F { se: s, m: 0 }, 1 => F { se: s | 0x7fff, m: 1 << 63 }, 2 => F { se: s | 0x7fff, m: man(r) | 3 << 62 }, 3 => F { se: s | 0x7fff, m: (man(r) & !(1 << 62)) | 1 }, 4 => F { se: s, m: man(r) >> r.below(64) }, 5 => F { se: s | r.below(0x8000) as u16, m: r.next() },
        6 => F { se: s | (1 + r.below(80)) as u16, m: man(r) }, 7 => F { se: s | (0x7ffe - r.below(80)) as u16, m: man(r) }, 8 => F { se: s | (1 + r.below(0x7ffe)) as u16, m: man(r) },
        9 | 10 => { let n = r.below(20); let f = F::from_int(r.below(1 << n) as i64); F { se: f.se | s, m: f.m } }
        11 | 12 => F { se: s | (0x3fff - 70 + r.below(140)) as u16, m: man(r) }, _ => F { se: s | (0x3fff - 6 + r.below(12)) as u16, m: man(r) },
    }
}
fn make(n: usize, seed: u64) -> Vec<u8> {
    let r = &mut Rng(seed); let mut o = Vec::with_capacity(n * N);
    for _ in 0..n {
        let (a, mut b) = (0xd8 + r.below(8) as u8, r.next() as u8); if r.below(4) == 0 { b &= 0x38 } let fp = r.below(3) == 0; let a = if fp { b = 0xe0 + r.below(32) as u8; 0xd9 } else { a }; let b = if b < 0xc0 { b & 0x38 } else { b };
        // Left out: 486 and later instructions, what changes the environment, empty encodings.
        let k = b >> 3 & 7; let skip = match (a, b >= 0xc0) { (0xd9, false) => k == 1 || k == 4 || k == 6, (0xdd, false) => k == 4 || k == 6 || k == 5 || k == 1, (0xdb, false) => k == 4 || k == 6 || k == 1, (0xdf, false) => k == 1, (0xda, true) => b != 0xe9, (0xdb, true) => b != 0xe2 && b != 0xe3, (0xdf, true) => b != 0xe0 && b >= 0xe0, (0xd9, true) => (0xd1..0xd8).contains(&b) || matches!(b, 0xe2 | 0xe3 | 0xe6 | 0xe7 | 0xef), (0xdd, true) => b >= 0xf0, (0xde, true) => (0xd8..0xe0).contains(&b) && b != 0xd9, _ => false };
        if skip { let mut z = vec![0; N]; z[108] = 0xd9; z[109] = 0xd0; z[0] = 0x7f; z[1] = 3; z[8] = 0xff; z[9] = 0xff; o.extend(z); continue; }
        let masks = match r.below(4) { 0 => r.next() as u32 & 63, _ => 63 }; let cw = masks | 0x40 | [0u32, 2, 3, 3][r.below(4) as usize] << 8 | (r.below(4) as u32) << 10; let top = r.below(8) as u32; let sw = top << 11 | r.next() as u32 & 0x4700 | (if r.below(4) == 0 { r.next() as u32 & masks } else { 0 });
        let used = match r.below(4) { 0 => r.next() as u8, 1 => 0xff, _ => 0x0fu8.rotate_left(top) };
        let mut regs: Vec<F> = (0..8).map(|_| value(r)).collect(); if a == 0xd9 && b == 0xf9 && (0x3ffd..0x7fff).contains(&(regs[0].se & 0x7fff)) { regs[0].se = regs[0].se & 0x8000 | 0x3ffc } // Intel defines FYL2XP1 for small numbers only
        let mut f = pc::fpu::Fpu::new(true); f.top = top as usize; f.used = used; for i in 0..8 { f.r[top as usize + i & 7] = regs[i]; }
        for v in [cw, sw, f.tags(), 0, 0, 0, 0] { o.extend(v.to_le_bytes()); } for v in &regs { o.extend(v.m.to_le_bytes()); o.extend(v.se.to_le_bytes()); }
        o.push(a); o.push(b); o.extend([0, 0]);
        let mut mem = [0u8; 16]; for x in mem.iter_mut() { *x = r.next() as u8; }
        let v = value(r); let u = F { m: v.m | 1 << 63, ..v }; let m = pc::f80::Round { bits: 64, mode: 0, masks: 63 };
        match (a, k) { (0xd8, _) | (0xd9, 0) if r.below(4) != 0 => { if let (Some(x), ..) = pc::f80::narrow(u, 24, 127, m) { mem[..4].copy_from_slice(&(x as u32).to_le_bytes()) } } (0xdc, _) | (0xdd, 0) if r.below(4) != 0 => { if let (Some(x), ..) = pc::f80::narrow(u, 53, 1023, m) { mem[..8].copy_from_slice(&x.to_le_bytes()) } }
            (0xdb, 5) => { mem[..8].copy_from_slice(&v.m.to_le_bytes()); mem[8..10].copy_from_slice(&v.se.to_le_bytes()); } (0xdf, 4) => for x in &mut mem[..9] { *x = (r.below(10) << 4 | r.below(10)) as u8; }, (0xd9, 5) => { mem[1] &= 0x1f; mem[0] |= 63; } _ => {} }
        o.extend(mem);
    }
    o
}
fn u32_at(b: &[u8], p: usize) -> u32 { u32::from_le_bytes(b[p..p + 4].try_into().unwrap()) }
fn reg_at(b: &[u8], i: usize) -> F { let p = 28 + 10 * i; F { m: u64::from_le_bytes(b[p..p + 8].try_into().unwrap()), se: u16::from_le_bytes([b[p + 8], b[p + 9]]) } }
fn name(a: u8, b: u8) -> String { if b < 0xc0 { format!("{a:02x} /{}", b >> 3 & 7) } else if a == 0xd9 && b >= 0xe0 { format!("{a:02x} {b:02x}") } else { format!("{a:02x} {:02x}+i", b & 0xf8) } }
fn ulps(a: F, b: F) -> u64 { let v = |f: F| ((f.se & 0x7fff) as i128) << 63 | (f.m & !(1 << 63)) as i128; if a.se >> 15 != b.se >> 15 { return u64::MAX; } (v(a) - v(b)).unsigned_abs().min(u64::MAX as u128) as u64 }
fn main() {
    let a: Vec<String> = std::env::args().collect(); if a[1] == "make" { std::io::stdout().write_all(&make(a[2].parse().unwrap(), a[3].parse().unwrap())).unwrap(); return; }
    let (x, y) = (std::fs::read(&a[2]).unwrap(), std::fs::read(&a[3]).unwrap()); let show = std::env::var("SHOW").ok(); let mut c = Cpu::new(Bus::new(), true); c.bus.flat = true;
    let mut t: std::collections::BTreeMap<String, [u64; 6]> = Default::default(); // tests, wrong, wrong only in condition bits that the 387 leaves undefined, off by one in the last place, by more
    for (i, o) in x.chunks(N).zip(y.chunks(N)) {
        let (p, q) = (i[108], i[109]); if p == 0xd9 && q == 0xd0 { continue; } let n = name(p, q); let e = t.entry(n.clone()).or_default(); e[0] += 1; let f = &mut c.fpu;
        f.init(); f.set_control(u32_at(i, 0)); f.set_status(u32_at(i, 4)); f.set_tags(u32_at(i, 8)); for k in 0..8 { let j = f.top + k & 7; f.r[j] = reg_at(i, k); }
        c.bus.ram[0x1000] = p; c.bus.ram[0x1001] = if q < 0xc0 { q | 7 } else { q }; c.bus.ram[0x2000..0x2010].copy_from_slice(&i[112..128]); for s in 0..6 { c.set_seg(s, 0); } c.ip = 0x1000; c.r[BX] = 0x2000; c.r[AX] = 0; c.deadline = u64::MAX; c.step();
        let f = &c.fpu; let functions = p == 0xd9 && matches!(q, 0xf0..=0xf3 | 0xf9 | 0xfb | 0xfe | 0xff); let mut why = String::new(); let (sw, want) = (f.status(), u32_at(o, 4) & 0xffff); let mut off = 0;
        if f.cw != u32_at(o, 0) & 0xffff { why += &format!(" cw {:x} not {:x}", f.cw, u32_at(o, 0) & 0xffff); }
        for k in 0..8 { let (g, w) = (f.st(k), reg_at(o, k)); if u32_at(o, 8) >> (2 * (f.top + k & 7)) & 3 == 3 { continue; } if g != w { let u = ulps(g, w); if functions && u <= 2 { off = off.max(u); } else { why += &format!(" st{k} {:04x}:{:016x} not {:04x}:{:016x}", g.se, g.m, w.se, w.m); } } }
        let hard = if functions { 0xfdff } else { 0xffff }; if (sw ^ want) & hard & !0x4500 != 0 { why += &format!(" sw {sw:04x} not {want:04x}"); } else if (sw ^ want) & 0x4500 != 0 { if matches!((p, q >> 3 & 7), (0xd8 | 0xda | 0xdc | 0xde, 2 | 3)) || matches!((p, q), (0xd9, 0xe4 | 0xe5 | 0xf5 | 0xf8 | 0xf2 | 0xfb | 0xfe | 0xff) | (0xda, 0xe9) | (0xdd, 0xe0..=0xef)) { why += &format!(" sw {sw:04x} not {want:04x}"); } else if why.is_empty() { e[2] += 1; } }
        if f.tags() != u32_at(o, 8) & 0xffff { why += &format!(" tags {:04x} not {:04x}", f.tags(), u32_at(o, 8) & 0xffff); }
        if c.bus.ram[0x2000..0x2010] != o[112..128] { why += &format!(" memory {:02x?} not {:02x?}", &c.bus.ram[0x2000..0x200a], &o[112..122]); }
        if q >= 0xc0 && c.r[AX] & 0xffff != u16::from_le_bytes([o[110], o[111]]) as u32 && p == 0xdf && q == 0xe0 { why += " ax"; }
        if why.is_empty() { if off == 1 { e[3] += 1 } else if off > 1 { e[4] += 1 } } else { e[1] += 1; if show.as_deref() == Some(&n) || show.as_deref() == Some("all") && e[1] < 3 { println!("{n}: cw {:04x} sw {:04x} st0 {:04x}:{:016x} st1 {:04x}:{:016x} mem {:02x?}:{why}", u32_at(i, 0), u32_at(i, 4), reg_at(i, 0).se, reg_at(i, 0).m, reg_at(i, 1).se, reg_at(i, 1).m, &i[112..122]); } }
    }
    let mut s = [0; 5]; for (n, e) in &t { for k in 0..5 { s[k] += e[k]; } if e[1] + e[3] + e[4] > 0 { println!("{n:10} {:7} tests  {:6} differ  {:6} off by one in the last place  {:5} by two", e[0], e[1], e[3], e[4]); } }
    println!("{} tests: {} differ, {} only in condition bits that Intel leaves undefined, {} functions off by one in the last place, {} by two", s[0], s[1], s[2], s[3], s[4]);
}

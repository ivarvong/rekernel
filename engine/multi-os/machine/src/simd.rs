// SPDX-License-Identifier: MIT
//! ARMv8.0's floating point and SIMD instructions, all but the optional AES and SHA ones.
use crate::cpu::{bits, sext, undef, Acc, Cpu, R};
use crate::fp::{recip_estimate, root_estimate, Fmt, Fp, Rm, D, H, S};

// A lane has 8 << e bits.
#[inline(always)] fn mask(e: u32) -> u64 { u64::MAX >> (64 - (8 << e)) }
#[inline(always)] fn el(v: u128, e: u32, k: u32) -> u64 { (v >> (k << (3 + e))) as u64 & mask(e) }
#[inline(always)] fn sx(v: u64, e: u32) -> i64 { sext(v, 8 << e) as i64 }
#[inline(always)] fn lanes(n: u32, e: u32, mut f: impl FnMut(u32) -> u64) -> u128 { let mut d = 0; let mut k = 0; while k < n { d |= ((f(k) & mask(e)) as u128) << (k << (3 + e)); k += 1; } d }
#[inline(always)] fn wide(v: u64, e: u32, u: bool) -> i128 { if u { v as i128 } else { sx(v, e) as i128 } }
#[inline(always)] fn all(b: bool) -> u64 { if b { u64::MAX } else { 0 } }
fn fmt(e: u32) -> Fmt { match e { 1 => H, 2 => S, _ => D } }

const QC: u32 = 1 << 27;
/// Clips to the lane and says whether it had to.
fn clip(v: i128, e: u32, u: bool, qc: &mut u32) -> u64 {
    let (lo, hi) = if u { (0, mask(e) as i128) } else { (-(1i128 << ((8 << e) - 1)), (1i128 << ((8 << e) - 1)) - 1) };
    if v < lo { *qc |= QC; lo as u64 } else if v > hi { *qc |= QC; hi as u64 } else { v as u64 }
}
/// Left by sh, or right if it is negative.
fn shift(v: i128, sh: i32, round: bool) -> i128 {
    if sh >= 0 { return if sh < 62 { v << sh } else { v.clamp(-(1 << 62), 1 << 62) << sh.min(64) }; }
    let n = (-sh).min(100); (if round { v + (1 << (n - 1)) } else { v }) >> n
}
/// The register shifts: SSHL, USHL and their rounding and saturating forms.
fn shl(a: u64, b: u64, e: u32, u: bool, sat: bool, round: bool, qc: &mut u32) -> u64 {
    let (v, sh) = (wide(a, e, u), b as i8 as i32);
    if !sat && sh >= 0 { return if sh >= 8 << e { 0 } else { a << sh }; }
    let r = shift(v, sh, round); if sat && sh > 0 { clip(r, e, u, qc) } else { r as u64 }
}
fn dmulh(a: u64, b: u64, e: u32, round: bool, qc: &mut u32) -> u64 {
    let p = 2 * sx(a, e) as i128 * sx(b, e) as i128 + if round { 1 << ((8 << e) - 1) } else { 0 }; clip(p >> (8 << e), e, false, qc)
}
fn imm8(v: u32, f: Fmt) -> u64 { // aBbbbbbb bbcdefgh
    let (a, b, r) = ((v >> 7) as u64, v >> 6 & 1, (v & 63) as u64); let e = if b == 1 { ((1u64 << (f.e - 3)) - 1) << 2 } else { 1 << (f.e - 1) };
    a << (f.e + f.m) | (e << f.m) + (r << (f.m - 4))
}

impl Cpu {
    #[inline(always)] fn fp(&self) -> Fp { Fp { cr: self.fpcr, sr: self.fpsr } }
    #[inline(always)] fn done(&mut self, f: Fp) { self.fpsr = f.sr; }

    #[inline(never)]
    pub(crate) fn simd(&mut self, i: u32) -> R<()> {
        self.fp_ok()?;
        match i >> 24 & 0x5f { 0x1e => return self.scalar_fp(i), 0x1f => return self.fp3(i), _ => {} }
        let scalar = i >> 30 & 1 == 1 && i >> 28 & 1 == 1;
        if i >> 31 == 1 || (i >> 28 & 1 == 1 && !scalar) { return Err(undef()) }
        let (rd, rn, rm) = ((i & 31) as usize, (i >> 5 & 31) as usize, (i >> 16 & 31) as usize);
        let q = !scalar && i >> 30 & 1 == 1; let u = i >> 29 & 1 == 1; let size = i >> 22 & 3;
        let b10 = i >> 10 & 3;
        let v = if i >> 24 & 1 == 0 {
            if i >> 21 & 1 == 1 {
                match b10 {
                    1 | 3 => self.same(i, rd, rn, rm, scalar, q, u, size)?,
                    0 => self.different(i, rd, rn, rm, scalar, q, u, size)?,
                    _ => match i >> 17 & 15 { 0 => self.misc(i, rd, rn, scalar, q, u, size)?, 8 => self.across(i, rn, scalar, q, u, size)?, _ => return Err(undef()) },
                }
            } else if i >> 15 & 1 == 0 && b10 & 1 == 1 && size == 0 { return self.copy(i, rd, rn, scalar, q, u) }
            else if scalar || i >> 15 & 1 == 1 || b10 & 1 == 1 { return Err(undef()) }
            else { self.permute(i, rd, rn, rm, q, u, size)? }
        } else if b10 & 1 == 0 { self.indexed(i, rd, rn, scalar, q, u, size)? }
        else if i >> 23 & 1 == 1 { return Err(undef()) }
        else if i >> 19 & 15 == 0 { if scalar { return Err(undef()) } self.immediate(i, rd, q, u)? }
        else { self.shift_imm(i, rd, rn, scalar, q, u)? };
        self.q[rd] = v;
        Ok(())
    }

    // ---- scalar floating point
    fn ptype(i: u32) -> R<(Fmt, u32)> { match i >> 22 & 3 { 0 => Ok((S, 2)), 1 => Ok((D, 3)), 3 => Ok((H, 1)), _ => Err(undef()) } }
    fn scalar_fp(&mut self, i: u32) -> R<()> {
        if i >> 29 & 1 == 1 { return Err(undef()) }
        let (rd, rn, rm) = ((i & 31) as usize, (i >> 5 & 31) as usize, (i >> 16 & 31) as usize); let sf = i >> 31 == 1;
        let t = i >> 22 & 3; let mut p = self.fp();
        if i >> 21 & 1 == 0 || i >> 10 & 63 == 0 { // to and from general registers
            let fixed = i >> 21 & 1 == 0; let (mode, op) = (i >> 19 & 3, i >> 16 & 7); let ib = if sf { 64 } else { 32 };
            let fb = if fixed { 64 - (i >> 10 & 63) } else { 0 };
            if fixed && !sf && i >> 15 & 1 == 0 { return Err(undef()) }
            if !fixed && op >= 6 { // bits as they are
                let ok = match (sf, t, mode) { (false, 0, 0) | (true, 1, 0) | (true, 2, 1) => true, _ => false }; if !ok { return Err(undef()) }
                if op == 6 { let v = if mode == 1 { (self.q[rn] >> 64) as u64 } else { self.q[rn] as u64 }; self.w(rd as u32, v, sf) }
                else { let v = self.r(rn as u32); if mode == 1 { self.q[rd] = self.q[rd] as u64 as u128 | (v as u128) << 64 } else { self.q[rd] = if sf { v as u128 } else { v as u32 as u128 } } }
                return Ok(());
            }
            let (f, e) = Self::ptype(i)?; if f == H { return Err(undef()) } // half precision arithmetic came with ARMv8.2
            match (op, mode) {
                (2 | 3, 0) => { let v = self.r(rn as u32); self.q[rd] = p.from_int(v, ib, op == 2, fb, f) as u128; }
                (0 | 1, _) if !fixed || mode == 3 => { let v = p.to_int(el(self.q[rn], e, 0), f, ib, op == 0, fb, [Rm::Even, Rm::Up, Rm::Down, Rm::Zero][mode as usize]); self.w(rd as u32, v, sf); }
                (4 | 5, 0) if !fixed => { let v = p.to_int(el(self.q[rn], e, 0), f, ib, op == 4, 0, Rm::Away); self.w(rd as u32, v, sf); }
                _ => return Err(undef()),
            }
            self.done(p); return Ok(());
        }
        if sf { return Err(undef()) }
        let (f, e) = Self::ptype(i)?; let a = el(self.q[rn], e, 0); let b = el(self.q[rm], e, 0);
        if i >> 10 & 31 == 16 { // one source
            let op = i >> 15 & 63;
            let v = match op {
                4 | 5 | 7 if op & 3 != t => { let to = [S, D, S, H][op as usize & 3]; p.cvt(a, f, to, p.mode()) }
                _ if f == H => return Err(undef()),
                0 => a, 1 => a & !f.sign(), 2 => a ^ f.sign(), 3 => p.sqrt(a, f),
                8..=11 => p.rint(a, f, [Rm::Even, Rm::Up, Rm::Down, Rm::Zero][op as usize & 3], false), 12 => p.rint(a, f, Rm::Away, false),
                14 => p.rint(a, f, p.mode(), true), 15 => p.rint(a, f, p.mode(), false),
                _ => return Err(undef()),
            };
            self.q[rd] = v as u128; self.done(p); return Ok(());
        }
        if f == H { return Err(undef()) }
        match i >> 10 & 3 {
            0 if i >> 10 & 15 == 8 => { // compare
                if i >> 14 & 3 != 0 || i & 7 != 0 { return Err(undef()) }
                let c = p.cmp(a, if i >> 3 & 1 == 1 { 0 } else { b }, f, i >> 4 & 1 == 1); self.set_nzcv(c << 28);
            }
            0 if i >> 10 & 7 == 4 => { if i >> 5 & 31 != 0 { return Err(undef()) } self.q[rd] = imm8(i >> 13 & 0xff, f) as u128 }
            1 => { if self.cond(i >> 12 & 15) { let c = p.cmp(a, b, f, i >> 4 & 1 == 1); self.set_nzcv(c << 28); } else { self.set_nzcv(i << 28); } }
            2 => { self.q[rd] = (match i >> 12 & 15 {
                0 => p.mul(a, b, f, false), 1 => p.div(a, b, f), 2 => p.add(a, b, f), 3 => p.sub(a, b, f), 4 => p.minmax(a, b, f, true, false), 5 => p.minmax(a, b, f, false, false),
                6 => p.minmax(a, b, f, true, true), 7 => p.minmax(a, b, f, false, true), 8 => p.mul(a, b, f, false) ^ f.sign(), _ => return Err(undef()) }) as u128 }
            3 => self.q[rd] = if self.cond(i >> 12 & 15) { a } else { b } as u128,
            _ => return Err(undef()),
        }
        self.done(p); Ok(())
    }
    fn fp3(&mut self, i: u32) -> R<()> {
        if i >> 31 == 1 || i >> 29 & 1 == 1 { return Err(undef()) }
        let (f, e) = Self::ptype(i)?; if f == H { return Err(undef()) }
        let g = |c: &Cpu, r: u32| el(c.q[r as usize], e, 0); let mut p = self.fp();
        let (n, m, a) = (g(self, i >> 5 & 31), g(self, i >> 16 & 31), g(self, i >> 10 & 31)); let (o1, o0) = (i >> 21 & 1, i >> 15 & 1);
        let a = if o1 == 1 { a ^ f.sign() } else { a }; let n = if o1 != o0 { n ^ f.sign() } else { n };
        self.q[(i & 31) as usize] = p.fma(a, n, m, f) as u128; self.done(p); Ok(())
    }

    // ---- moving lanes
    fn copy(&mut self, i: u32, rd: usize, rn: usize, scalar: bool, q: bool, u: bool) -> R<()> {
        let imm5 = i >> 16 & 31; let imm4 = i >> 11 & 15; let e = imm5.trailing_zeros(); if e > 3 { return Err(undef()) } let k = imm5 >> (e + 1);
        if u { if scalar || !q { return Err(undef()) } // INS, from a lane
            let v = el(self.q[rn], e, imm4 >> e); self.put(rd, e, k, v); return Ok(()); }
        if scalar { if imm4 != 0 { return Err(undef()) } self.q[rd] = el(self.q[rn], e, k) as u128; return Ok(()); }
        match imm4 {
            0 | 1 => { if e == 3 && !q { return Err(undef()) } let v = if imm4 == 0 { el(self.q[rn], e, k) } else { self.r(rn as u32) }; self.q[rd] = lanes((if q { 16 } else { 8 }) >> e, e, |_| v); }
            3 => { if !q { return Err(undef()) } let v = self.r(rn as u32); self.put(rd, e, k, v); }
            5 => { if e == 3 || (e == 2 && !q) { return Err(undef()) } let v = sx(el(self.q[rn], e, k), e) as u64; self.w(rd as u32, v, q); }
            7 => { if (e == 3) != q { return Err(undef()) } let v = el(self.q[rn], e, k); self.w(rd as u32, v, q); }
            _ => return Err(undef()),
        }
        Ok(())
    }
    #[inline(always)] fn put(&mut self, r: usize, e: u32, k: u32, v: u64) { let s = k << (3 + e); self.q[r] = self.q[r] & !((mask(e) as u128) << s) | ((v & mask(e)) as u128) << s; }
    fn permute(&mut self, i: u32, rd: usize, rn: usize, rm: usize, q: bool, u: bool, size: u32) -> R<u128> {
        let (a, b) = (self.q[rn], self.q[rm]); let bytes = if q { 16 } else { 8 };
        if u { // EXT
            let n = i >> 11 & 15; if size != 0 || i >> 10 & 1 == 1 || (!q && n > 7) { return Err(undef()) }
            return Ok(if q { if n == 0 { a } else { a >> (8 * n) | b << (128 - 8 * n) } } else { ((a as u64 as u128 | b << 64) >> (8 * n)) as u64 as u128 });
        }
        if i >> 11 & 1 == 0 { // TBL and TBX
            if size != 0 { return Err(undef()) }
            let n = (i >> 13 & 3) + 1; let old = self.q[rd]; let x = i >> 12 & 1 == 1;
            return Ok(lanes(bytes, 0, |k| { let at = el(b, 0, k) as u32; if at < 16 * n { el(self.q[(rn + at as usize / 16) & 31], 0, at & 15) } else if x { el(old, 0, k) } else { 0 } }));
        }
        let e = size; if e == 3 && !q { return Err(undef()) }
        let n = bytes >> e; let two = i >> 14 & 1;
        Ok(match i >> 12 & 3 {
            1 => lanes(n, e, |k| { let at = 2 * k + two; if at < n { el(a, e, at) } else { el(b, e, at - n) } }),
            2 => lanes(n, e, |k| { let at = (k & !1) + two; if k & 1 == 0 { el(a, e, at) } else { el(b, e, at) } }),
            3 => lanes(n, e, |k| { let at = k / 2 + two * n / 2; if k & 1 == 0 { el(a, e, at) } else { el(b, e, at) } }),
            _ => return Err(undef()),
        })
    }
    fn immediate(&mut self, i: u32, rd: usize, q: bool, op: bool) -> R<u128> {
        if i >> 11 & 1 == 1 { return Err(undef()) }
        let v = bits(i, 18, 16) << 5 | bits(i, 9, 5); let imm = v as u64; let cm = bits(i, 15, 12);
        let twice = |x: u64| x as u128 | if q { (x as u128) << 64 } else { 0 };
        let e = match cm {
            0..=7 => (imm << (4 * (cm & 6))) * 0x1_0000_0001, 8..=11 => (imm << (4 * (cm & 2))) * 0x0001_0001_0001_0001,
            12 => (imm << 8 | 0xff) * 0x1_0000_0001, 13 => (imm << 16 | 0xffff) * 0x1_0000_0001,
            14 if !op => imm * 0x0101_0101_0101_0101,
            14 => return Ok(twice((0..8).fold(0, |a, b| a | if imm >> b & 1 == 1 { 0xff << (8 * b) } else { 0 }))),
            _ => { if op && !q { return Err(undef()) } return Ok(twice(if op { imm8(v, D) } else { imm8(v, S) * 0x1_0000_0001 })); }
        };
        let e = if op { !e } else { e };
        Ok(if cm < 12 && cm & 1 == 1 { let d = self.q[rd]; if op { d & twice(e) } else { d | twice(e) } } else { twice(e) } & if q { u128::MAX } else { u64::MAX as u128 })
    }

    // ---- arithmetic
    fn same(&mut self, i: u32, rd: usize, rn: usize, rm: usize, scalar: bool, q: bool, u: bool, size: u32) -> R<u128> {
        let (a, b, d) = (self.q[rn], self.q[rm], self.q[rd]); let op = i >> 11 & 31; let e = size;
        let low = if q { u128::MAX } else { u64::MAX as u128 };
        if op == 3 { if scalar { return Err(undef()) }
            return Ok(low & match (u, size) { (false, 0) => a & b, (false, 1) => a & !b, (false, 2) => a | b, (false, _) => a | !b, (true, 0) => a ^ b, (true, 1) => d & a | !d & b, (true, 2) => a & b | d & !b, _ => a & !b | d & b }); }
        if op >= 24 { return self.same_fp(op, a, b, d, scalar, q, u, size); }
        let ok = if scalar { match op { 1 | 5 | 9 | 11 => true, 6 | 7 | 8 | 10 | 16 | 17 => size == 3, 22 => size == 1 || size == 2, _ => false } }
            else { match op { 0 | 2 | 4 | 12..=15 | 18 | 20 | 21 => size < 3, 19 => size < 3 && (!u || size == 0), 22 => size == 1 || size == 2, 23 => !u && (size < 3 || q), _ => size < 3 || q } };
        if !ok { return Err(undef()) }
        let n = if scalar { 1 } else { (if q { 16 } else { 8 }) >> e }; let mut qc = 0;
        let c = |v: u64| wide(v, e, u);
        macro_rules! each { ($f:expr) => { lanes(n, e, |k| { #[allow(clippy::redundant_closure_call)] $f(el(a, e, k), el(b, e, k), k) }) } }
        let pair = |k: u32| { let at = 2 * k; if at < n { (el(a, e, at), el(a, e, at + 1)) } else { (el(b, e, at - n), el(b, e, at - n + 1)) } };
        let r = match op {
            0 => each!(|x, y, _| ((c(x) + c(y)) >> 1) as u64), 2 => each!(|x, y, _| ((c(x) + c(y) + 1) >> 1) as u64), 4 => each!(|x, y, _| ((c(x) - c(y)) >> 1) as u64),
            1 => each!(|x, y, _| clip(c(x) + c(y), e, u, &mut qc)), 5 => each!(|x, y, _| clip(c(x) - c(y), e, u, &mut qc)),
            6 => each!(|x, y, _| all(c(x) > c(y))), 7 => each!(|x, y, _| all(c(x) >= c(y))),
            8..=11 => each!(|x, y, _| shl(x, y, e, u, op & 1 == 1, op & 2 == 2, &mut qc)),
            12 => each!(|x, y, _| c(x).max(c(y)) as u64), 13 => each!(|x, y, _| c(x).min(c(y)) as u64),
            14 => each!(|x, y, _| (c(x) - c(y)).unsigned_abs() as u64), 15 => each!(|x, y, k| ((c(x) - c(y)).unsigned_abs() as u64).wrapping_add(el(d, e, k))),
            16 => if u { each!(|x: u64, y, _| x.wrapping_sub(y)) } else { each!(|x: u64, y, _| x.wrapping_add(y)) },
            17 => if u { each!(|x, y, _| all(x == y)) } else { each!(|x, y, _| all(x & y != 0)) },
            18 => each!(|x: u64, y, k| { let p = x.wrapping_mul(y); let d = el(d, e, k); if u { d.wrapping_sub(p) } else { d.wrapping_add(p) } }),
            19 => if u { each!(|x, y, _| poly(x, y)) } else { each!(|x: u64, y, _| x.wrapping_mul(y)) },
            20 => lanes(n, e, |k| { let (x, y) = pair(k); c(x).max(c(y)) as u64 }), 21 => lanes(n, e, |k| { let (x, y) = pair(k); c(x).min(c(y)) as u64 }),
            22 => each!(|x, y, _| dmulh(x, y, e, u, &mut qc)),
            _ => lanes(n, e, |k| { let (x, y) = pair(k); x.wrapping_add(y) }),
        };
        self.fpsr |= qc; Ok(r)
    }
    fn same_fp(&mut self, op: u32, a: u128, b: u128, d: u128, scalar: bool, q: bool, u: bool, size: u32) -> R<u128> {
        let hi = size >> 1 == 1; let e = 2 + (size & 1); let f = fmt(e); if e == 3 && !q && !scalar { return Err(undef()) }
        let n = if scalar { 1 } else { (if q { 16 } else { 8 }) >> e }; let mut p = self.fp();
        if scalar && !matches!((op, u, hi), (27, false, false) | (28, _, false) | (28, true, true) | (29, true, _) | (31, false, _) | (26, true, true)) { return Err(undef()) }
        let pair = |k: u32| { let at = 2 * k; if at < n { (el(a, e, at), el(a, e, at + 1)) } else { (el(b, e, at - n), el(b, e, at - n + 1)) } };
        let ab = |k| (el(a, e, k), el(b, e, k)); let s = f.sign();
        let r = match (op, u, hi) {
            (24, false, _) => lanes(n, e, |k| { let (x, y) = ab(k); p.minmax(x, y, f, !hi, true) }), (24, true, _) => lanes(n, e, |k| { let (x, y) = pair(k); p.minmax(x, y, f, !hi, true) }),
            (30, false, _) => lanes(n, e, |k| { let (x, y) = ab(k); p.minmax(x, y, f, !hi, false) }), (30, true, _) => lanes(n, e, |k| { let (x, y) = pair(k); p.minmax(x, y, f, !hi, false) }),
            (25, false, _) => lanes(n, e, |k| { let (x, y) = ab(k); p.fma(el(d, e, k), if hi { x ^ s } else { x }, y, f) }),
            (26, false, false) => lanes(n, e, |k| { let (x, y) = ab(k); p.add(x, y, f) }), (26, false, true) => lanes(n, e, |k| { let (x, y) = ab(k); p.sub(x, y, f) }),
            (26, true, false) => lanes(n, e, |k| { let (x, y) = pair(k); p.add(x, y, f) }), (26, true, true) => lanes(n, e, |k| { let (x, y) = ab(k); p.abd(x, y, f) }),
            (27, _, false) => lanes(n, e, |k| { let (x, y) = ab(k); p.mul(x, y, f, !u) }),
            (28, false, false) => lanes(n, e, |k| { let (x, y) = ab(k); all(p.eq(x, y, f)) }), (28, true, false) => lanes(n, e, |k| { let (x, y) = ab(k); all(p.ge(x, y, f)) }), (28, true, true) => lanes(n, e, |k| { let (x, y) = ab(k); all(p.gt(x, y, f)) }),
            (29, true, false) => lanes(n, e, |k| { let (x, y) = ab(k); all(p.ge(x & !s, y & !s, f)) }), (29, true, true) => lanes(n, e, |k| { let (x, y) = ab(k); all(p.gt(x & !s, y & !s, f)) }),
            (31, false, _) => lanes(n, e, |k| { let (x, y) = ab(k); p.step(x, y, f, hi) }), (31, true, false) => lanes(n, e, |k| { let (x, y) = ab(k); p.div(x, y, f) }),
            _ => return Err(undef()),
        };
        self.done(p); Ok(r)
    }
    fn different(&mut self, i: u32, rd: usize, rn: usize, rm: usize, scalar: bool, q: bool, u: bool, e: u32) -> R<u128> {
        let op = i >> 12 & 15; if e == 3 || (matches!(op, 9 | 11 | 13) && (u || e == 0)) || (scalar && !matches!(op, 9 | 11 | 13)) || (op == 14 && (u || e != 0)) || op == 15 { return Err(undef()) }
        let (a, b, d) = (self.q[rn], self.q[rm], self.q[rd]); let part = if q { 64 } else { 0 }; let (an, bn) = (a >> part, b >> part);
        let n = if scalar { 1 } else { 8 >> e }; let w = e + 1; let mut qc = 0;
        let r = match op {
            4 | 6 => { let half = lanes(n, e, |k| { let (x, y) = (el(a, w, k), el(b, w, k)); let s = if op == 4 { x.wrapping_add(y) } else { x.wrapping_sub(y) }; (s.wrapping_add(if u { 1 << ((8 << e) - 1) } else { 0 })) >> (8 << e) });
                if q { d as u64 as u128 | half << 64 } else { half } }
            _ => lanes(n, w, |k| { let (x, y) = (wide(el(an, e, k), e, u), wide(el(bn, e, k), e, u)); let (dk, xw) = (el(d, w, k), el(a, w, k));
                match op {
                    0 => (x + y) as u64, 1 => xw.wrapping_add(y as u64), 2 => (x - y) as u64, 3 => xw.wrapping_sub(y as u64),
                    5 => dk.wrapping_add((x - y).unsigned_abs() as u64), 7 => (x - y).unsigned_abs() as u64,
                    14 => poly(x as u64 & 0xff, y as u64 & 0xff), _ => long(op, x, y, dk, w, &mut qc),
                } }),
        };
        self.fpsr |= qc; Ok(r)
    }
    fn indexed(&mut self, i: u32, rd: usize, rn: usize, scalar: bool, q: bool, u: bool, size: u32) -> R<u128> {
        let op = i >> 12 & 15; let (h, l, m) = (i >> 11 & 1, i >> 21 & 1, i >> 20 & 1); let (a, d) = (self.q[rn], self.q[rd]);
        let float = matches!((op, u), (1 | 5 | 9, false) | (9, true));
        if float {
            if size < 2 || (size == 3 && (l == 1 || (!q && !scalar))) { return Err(undef()) }
            let e = size; let f = fmt(e); let y = el(self.q[(i >> 16 & 31) as usize], e, if e == 2 { h << 1 | l } else { h }); let n = if scalar { 1 } else { (if q { 16 } else { 8 }) >> e }; let mut p = self.fp();
            let r = lanes(n, e, |k| { let x = el(a, e, k); match op { 1 => p.fma(el(d, e, k), x, y, f), 5 => p.fma(el(d, e, k), x ^ f.sign(), y, f), _ => p.mul(x, y, f, u) } });
            self.done(p); return Ok(r);
        }
        let (r, k) = match size { 1 => (i >> 16 & 15, h << 2 | l << 1 | m), 2 => (i >> 16 & 31, h << 1 | l), _ => return Err(undef()) };
        let e = size; let y = el(self.q[r as usize], e, k); let mut qc = 0;
        if scalar && !(matches!(op, 3 | 7 | 11 | 12 | 13) && !u) { return Err(undef()) }
        let out = match (op, u) {
            (2 | 6 | 10, _) | (3 | 7 | 11, false) => { let a = if q { a >> 64 } else { a }; let y = wide(y, e, u); let op = match op { 2 => 8, 6 => 10, 10 => 12, 3 => 9, 7 => 11, _ => 13 };
                lanes(if scalar { 1 } else { 8 >> e }, e + 1, |k| long(op, wide(el(a, e, k), e, u), y, el(d, e + 1, k), e + 1, &mut qc)) }
            (0, true) | (4, true) | (8, false) | (12 | 13, false) => lanes(if scalar { 1 } else { (if q { 16 } else { 8 }) >> e }, e, |k| { let x = el(a, e, k); let dk = el(d, e, k);
                match op { 0 => dk.wrapping_add(x.wrapping_mul(y)), 4 => dk.wrapping_sub(x.wrapping_mul(y)), 8 => x.wrapping_mul(y), _ => dmulh(x, y, e, op == 13, &mut qc) } }),
            _ => return Err(undef()),
        };
        self.fpsr |= qc; Ok(out)
    }
    fn shift_imm(&mut self, i: u32, rd: usize, rn: usize, scalar: bool, q: bool, u: bool) -> R<u128> {
        let hb = i >> 16 & 127; let op = i >> 11 & 31; let e = 31 - (hb >> 3).leading_zeros(); let eb = 8 << e;
        let (a, d) = (self.q[rn], self.q[rd]); let right = 2 * eb - hb; let left = hb - eb; let mut qc = 0; // right is 1 to eb
        let n = if scalar { 1 } else { (if q { 16 } else { 8 }) >> e }; let c = |v: u64| wide(v, e, u);
        let r = match op {
            0 | 2 | 4 | 6 | 8 | 10 => {
                if (e == 3 && !q && !scalar) || (scalar && e != 3) || (op == 8 && !u) { return Err(undef()) }
                lanes(n, e, |k| { let x = el(a, e, k); let dk = el(d, e, k); match op {
                    0 => shift(c(x), -(right as i32), false) as u64, 2 => (shift(c(x), -(right as i32), false) as u64).wrapping_add(dk),
                    4 => shift(c(x), -(right as i32), true) as u64, 6 => (shift(c(x), -(right as i32), true) as u64).wrapping_add(dk),
                    8 => { let keep = if right == 64 { 0 } else { x >> right }; let m = if right >= 64 { 0 } else { mask(e) >> right }; dk & !m | keep }
                    _ => if u { dk & !(mask(e) << left) | x << left } else { x << left } } })
            }
            12 | 14 => {
                if (e == 3 && !q && !scalar) || (op == 12 && !u) { return Err(undef()) }
                lanes(n, e, |k| { let x = el(a, e, k); let v = if op == 12 { sx(x, e) as i128 } else { c(x) }; clip(v << left, e, u, &mut qc) })
            }
            16..=19 => { // narrowing
                if e == 3 || (scalar && op < 18 && !u) { return Err(undef()) }
                let w = e + 1; let round = op & 1 == 1;
                let half = lanes(if scalar { 1 } else { 8 >> e }, e, |k| { let x = el(a, w, k);
                    if op < 18 && !u { shift(x as i128, -(right as i32), round) as u64 }
                    else if op < 18 { clip(shift(sx(x, w) as i128, -(right as i32), round), e, true, &mut qc) } else { clip(shift(wide(x, w, u), -(right as i32), round), e, u, &mut qc) } });
                if q { d as u64 as u128 | half << 64 } else { half }
            }
            20 => { if e == 3 || scalar { return Err(undef()) } let a = if q { a >> 64 } else { a }; lanes(8 >> e, e + 1, |k| (c(el(a, e, k)) << left) as u64) }
            28 | 31 => {
                if e < 2 || (e == 3 && !q && !scalar) { return Err(undef()) } let f = fmt(e); let mut p = self.fp();
                let r = lanes(n, e, |k| { let x = el(a, e, k); if op == 28 { p.from_int(x, eb, !u, right, f) } else { p.to_int(x, f, eb, !u, right, Rm::Zero) } }); self.done(p); r
            }
            _ => return Err(undef()),
        };
        self.fpsr |= qc; Ok(r)
    }
    fn misc(&mut self, i: u32, rd: usize, rn: usize, scalar: bool, q: bool, u: bool, size: u32) -> R<u128> {
        let (a, d) = (self.q[rn], self.q[rd]); let op = i >> 12 & 31; let e = size; let bytes = if q { 16 } else { 8 }; let mut qc = 0;
        if (12..=15).contains(&op) || op >= 22 { return self.misc_fp(op, a, d, scalar, q, u, size); }
        let ok = if scalar { match op { 3 | 7 => true, 8 | 9 => e == 3, 10 => e == 3 && !u, 11 => e == 3, 20 => e < 3, 18 => u && e < 3, _ => false } }
            else { match (op, u) { (0, false) => e < 3, (0, true) => e < 2, (1, false) => e == 0, (2 | 4 | 6, _) => e < 3, (5, false) => e == 0, (5, true) => e < 2, (18 | 20, _) => e < 3, (19, true) => e < 3, (3 | 7 | 8 | 9 | 11, _) | (10, false) => e < 3 || q, _ => false } };
        if !ok { return Err(undef()) }
        let n = if scalar { 1 } else { bytes >> e }; let s = |v: u64| sx(v, e) as i128;
        let r = match op {
            0 | 1 => { let group = if op == 1 { 1 } else if u { 2 } else { 3 }; let per = 1 << (group - e.min(group)); lanes(n, e, |k| el(a, e, k ^ (per - 1))) }
            2 | 6 => lanes(n / 2, e + 1, |k| { let v = (wide(el(a, e, 2 * k), e, u) + wide(el(a, e, 2 * k + 1), e, u)) as u64; if op == 6 { v.wrapping_add(el(d, e + 1, k)) } else { v } }),
            3 => lanes(n, e, |k| clip(wide(el(d, e, k), e, u) + wide(el(a, e, k), e, !u), e, u, &mut qc)),
            4 => lanes(n, e, |k| { let v = el(a, e, k); let v = if u { v } else { let x = s(v) as i64; (x ^ (x << 1)) as u64 & mask(e) }; let z = v.leading_zeros() - (64 - (8 << e)); (if u { z } else { z.min((8 << e) - 1) }) as u64 }),
            5 => if !u { lanes(n, 0, |k| el(a, 0, k).count_ones() as u64) } else if e == 0 { !a & if q { u128::MAX } else { u64::MAX as u128 } } else { lanes(bytes, 0, |k| (el(a, 0, k) as u8).reverse_bits() as u64) },
            7 => lanes(n, e, |k| { let v = s(el(a, e, k)); clip(if u { -v } else { v.abs() }, e, false, &mut qc) }),
            8 => lanes(n, e, |k| { let v = s(el(a, e, k)); all(if u { v >= 0 } else { v > 0 }) }), 9 => lanes(n, e, |k| { let v = s(el(a, e, k)); all(if u { v <= 0 } else { v == 0 }) }), 10 => lanes(n, e, |k| all(s(el(a, e, k)) < 0)),
            11 => lanes(n, e, |k| { let v = s(el(a, e, k)); (if u { -v } else { v.abs() }) as u64 }),
            19 => { let a = if q { a >> 64 } else { a }; lanes(8 >> e, e + 1, |k| el(a, e, k) << (8 << e)) }
            _ => { let half = lanes(if scalar { 1 } else { 8 >> e }, e, |k| { let v = el(a, e + 1, k); match (op, u) { (18, false) => v, (18, true) => clip(sx(v, e + 1) as i128, e, true, &mut qc), _ => clip(wide(v, e + 1, u), e, u, &mut qc) } });
                if q { d as u64 as u128 | half << 64 } else { half } }
        };
        self.fpsr |= qc; Ok(r)
    }
    fn misc_fp(&mut self, op: u32, a: u128, d: u128, scalar: bool, q: bool, u: bool, size: u32) -> R<u128> {
        let hi = size >> 1 == 1; let e = 2 + (size & 1); let f = fmt(e); let mut p = self.fp(); let n = if scalar { 1 } else { (if q { 16 } else { 8 }) >> e };
        if op == 22 || op == 23 { // between precisions
            if hi || (scalar && !(op == 22 && u && e == 3)) { return Err(undef()) }
            let (nf, ne) = if e == 2 { (H, 1) } else { (S, 2) };
            let r = match (op, u) {
                (22, _) if !u || e == 3 => { let rm = if u { Rm::Odd } else { p.mode() }; let half = lanes(if scalar { 1 } else { 16 >> e }, ne, |k| p.cvt(el(a, e, k), f, nf, rm)); if q { d as u64 as u128 | half << 64 } else { half } }
                (23, false) => { let a = if q { a >> 64 } else { a }; lanes(16 >> e, e, |k| p.cvt(el(a, ne, k), nf, f, Rm::Even)) }
                _ => return Err(undef()),
            };
            self.done(p); return Ok(r);
        }
        if e == 3 && !q && !scalar { return Err(undef()) }
        let cvt = |p: &mut Fp, x: u64, rm: Rm| p.to_int(x, f, 8 << e, !u, 0, rm);
        if scalar && !match (op, hi) { (12 | 13, true) => true, (14, true) => !u, (26 | 27, _) => true, (28, false) => true, (29, _) => true, (31, true) => !u, _ => false } { return Err(undef()) }
        let one: &mut dyn FnMut(&mut Fp, u64) -> u64 = &mut |p, x| match (op, hi, u) {
            (12, true, false) => all(p.gt(x, 0, f)), (12, true, true) => all(p.ge(x, 0, f)), (13, true, false) => all(p.eq(x, 0, f)), (13, true, true) => all(p.ge(0, x, f)), (14, true, false) => all(p.gt(0, x, f)),
            (15, true, false) => x & !f.sign(), (15, true, true) => x ^ f.sign(),
            (24, false, false) => p.rint(x, f, Rm::Even, false), (24, true, false) => p.rint(x, f, Rm::Up, false), (25, false, false) => p.rint(x, f, Rm::Down, false), (25, true, false) => p.rint(x, f, Rm::Zero, false),
            (24, false, true) => p.rint(x, f, Rm::Away, false), (25, false, true) => p.rint(x, f, p.mode(), true), (25, true, true) => p.rint(x, f, p.mode(), false),
            (26, false, _) => cvt(p, x, Rm::Even), (26, true, _) => cvt(p, x, Rm::Up), (27, false, _) => cvt(p, x, Rm::Down), (27, true, _) => cvt(p, x, Rm::Zero), (28, false, _) => cvt(p, x, Rm::Away),
            (28, true, false) => if x >> 31 == 0 { 0xffff_ffff } else { (recip_estimate((x >> 23) as u32 & 0x1ff) as u64) << 23 },
            (28, true, true) => if x >> 30 == 0 { 0xffff_ffff } else { (root_estimate((x >> 23) as u32 & 0x1ff) as u64) << 23 },
            (29, false, _) => p.from_int(x, 8 << e, !u, 0, f), (29, true, false) => p.recpe(x, f), (29, true, true) => p.rsqrte(x, f),
            (31, true, false) => p.recpx(x, f), (31, true, true) => p.sqrt(x, f), _ => 0,
        };
        let ok = match (op, hi, u) { (12 | 13 | 15 | 29, _, _) if op == 29 || hi => true, (14, true, false) => true, (24, true, true) => false, (24..=27, _, _) => true, (28, false, _) => true, (28, true, _) => e == 2, (31, true, true) => !scalar, (31, true, false) => scalar, _ => false };
        if !ok { return Err(undef()) }
        let r = lanes(n, e, |k| one(&mut p, el(a, e, k))); self.done(p); Ok(r)
    }
    /// Across lanes, and the scalar pairwise ones.
    fn across(&mut self, i: u32, rn: usize, scalar: bool, q: bool, u: bool, e: u32) -> R<u128> {
        let a = self.q[rn]; let op = i >> 12 & 31;
        if op == 12 || op == 15 || (scalar && op == 13) {
            let fe = 2 + (e & 1); let f = fmt(fe); if !u || (!scalar && (!q || fe == 3)) || (op == 13 && e >> 1 == 1) { return Err(undef()) }
            let max = e >> 1 == 0; let mut p = self.fp();
            let mut two = |x, y| if op == 13 { p.add(x, y, f) } else { p.minmax(x, y, f, max, op == 12) };
            let r = if scalar { two(el(a, fe, 0), el(a, fe, 1)) } else { let (x, y) = (two(el(a, 2, 0), el(a, 2, 1)), two(el(a, 2, 2), el(a, 2, 3))); two(x, y) };
            self.done(p); return Ok(r as u128);
        }
        if scalar { return if op == 27 && !u && e == 3 { Ok((a as u64).wrapping_add((a >> 64) as u64) as u128) } else { Err(undef()) } }
        if e == 3 || (e == 2 && !q) { return Err(undef()) }
        let n = (if q { 16 } else { 8 }) >> e; let v = (0..n).map(|k| wide(el(a, e, k), e, u));
        Ok(match op {
            3 => v.sum::<i128>() as u64 & mask(e + 1), 10 => v.max().unwrap() as u64 & mask(e), 26 => v.min().unwrap() as u64 & mask(e),
            27 if !u => v.sum::<i128>() as u64 & mask(e), _ => return Err(undef()),
        } as u128)
    }

    // ---- LD1 to LD4, ST1 to ST4 and LD1R to LD4R
    #[inline(never)]
    pub(crate) fn ldst_simd(&mut self, i: u32) -> R<()> {
        let (rt, rn, rm) = (i & 31, i >> 5 & 31, i >> 16 & 31); let q = i >> 30 & 1 == 1; let load = i >> 22 & 1 == 1; let post = i >> 23 & 1 == 1; let b = self.rsp(rn);
        let single = i >> 24 & 1 == 1; let bytes;
        if !post && rm != 0 { return Err(undef()) }
        if !single {
            if i >> 21 & 1 == 1 { return Err(undef()) }
            let (rpt, sel) = match i >> 12 & 15 { 0 => (1, 4), 2 => (4, 1), 4 => (1, 3), 6 => (3, 1), 7 => (1, 1), 8 => (1, 2), 10 => (2, 1), _ => return Err(undef()) };
            let e = i >> 10 & 3; if e == 3 && !q && sel != 1 { return Err(undef()) }
            let reg = if q { 16 } else { 8 }; bytes = reg * rpt * sel;
            self.touch(b, bytes, load)?;
            if sel == 1 { for k in 0..rpt { let r = (rt + k & 31) as usize; let at = b.wrapping_add((k * reg) as u64); let sz = if q { 4 } else { 3 }; if load { self.q[r] = self.loadq(at, sz)?; } else { self.storeq(at, sz, self.q[r])?; } } }
            else {
                let mut new = [0u128; 4]; let n = reg >> e;
                for k in 0..n { for s in 0..sel { let at = b.wrapping_add(((k * sel + s) << e) as u64); let r = (rt + s & 31) as usize;
                    if load { new[s as usize] |= (self.load(at, e, self.el)? as u128) << (k << (3 + e)); } else { let v = el(self.q[r], e, k); self.store(at, e, v, self.el)?; } } }
                if load { for s in 0..sel { self.q[(rt + s & 31) as usize] = new[s as usize]; } }
            }
        } else {
            let op = i >> 13 & 7; let s = i >> 12 & 1; let size = i >> 10 & 3; let sel = ((op & 1) << 1 | i >> 21 & 1) + 1;
            let (e, k, rep) = match op >> 1 { 0 => (0, (q as u32) << 3 | s << 2 | size, false), 1 if size & 1 == 0 => (1, (q as u32) << 2 | s << 1 | size >> 1, false),
                2 if size == 0 => (2, (q as u32) << 1 | s, false), 2 if size == 1 && s == 0 => (3, q as u32, false), 3 if load && s == 0 => (size, 0, true), _ => return Err(undef()) };
            bytes = sel << e; self.touch(b, bytes, load)?; let mut new = [0u64; 4];
            for x in 0..sel { let at = b.wrapping_add((x << e) as u64); if load { new[x as usize] = self.load(at, e, self.el)?; } else { let v = el(self.q[(rt + x & 31) as usize], e, k); self.store(at, e, v, self.el)?; } }
            if load { for x in 0..sel { let r = (rt + x & 31) as usize; if rep { self.q[r] = lanes((if q { 16 } else { 8 }) >> e, e, |_| new[x as usize]); } else { self.put(r, e, k, new[x as usize]); } } }
        }
        if post { let by = if rm == 31 { bytes as u64 } else { self.r(rm) }; self.wsp(rn, b.wrapping_add(by), true); }
        Ok(())
    }
    /// Faults before anything has changed if the last byte can't be reached.
    fn touch(&mut self, at: u64, bytes: u32, load: bool) -> R<()> { let el = self.el; let a = if load { Acc::R } else { Acc::W }; self.lookup(at, a, el)?; if (at & 4095) + bytes as u64 > 4096 { self.lookup(at.wrapping_add(bytes as u64) & !4095, a, el)?; } Ok(()) }
}

fn poly(a: u64, b: u64) -> u64 { (0..8).fold(0, |r, k| if b >> k & 1 == 1 { r ^ a << k } else { r }) }
/// The widening multiplications, by the opcodes of the three-different group.
fn long(op: u32, x: i128, y: i128, d: u64, w: u32, qc: &mut u32) -> u64 {
    match op {
        8 => d.wrapping_add((x * y) as u64), 10 => d.wrapping_sub((x * y) as u64), 12 => (x * y) as u64,
        _ => { let p = clip(2 * x * y, w, false, qc); let (p, d) = (sx(p, w) as i128, sx(d, w) as i128); match op { 9 => clip(d + p, w, false, qc), 11 => clip(d - p, w, false, qc), _ => p as u64 } }
    }
}

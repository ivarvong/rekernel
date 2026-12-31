// SPDX-License-Identifier: MIT
//! 80-bit floating point in software, as an 80387 has it: the numbers, rounding, and the arithmetic behind each instruction.
//! No `f64` anywhere, so the results don't depend on what this runs on.

/// Exceptions, by their bits in the status word.
pub const IE: u32 = 1; pub const DE: u32 = 2; pub const ZE: u32 = 4; pub const OE: u32 = 8; pub const UE: u32 = 16; pub const PE: u32 = 32;

/// The 80 bits as they are in a register.
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct F { pub se: u16, pub m: u64 }
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind { Zero, Normal, Denormal, Inf, Quiet, Signal, Bad }
use Kind::*;
const TOP: u64 = 1 << 63; const TOP128: u128 = 1 << 127;
pub const NAN: F = F { se: 0xffff, m: 0xc000_0000_0000_0000 };
pub const ONE: F = F { se: 0x3fff, m: TOP };

/// A finite number that isn't zero: m / 2^127 * 2^e, with the top bit of m set. The lowest bit stands for everything below it.
#[derive(Clone, Copy, Debug)]
pub struct X { pub neg: bool, pub e: i32, pub m: u128 }
/// How to round: the bits that stay (24, 53 or 64) and the mode (0 nearest, 1 down, 2 up, 3 to zero), and which exceptions are masked.
#[derive(Clone, Copy)]
pub struct Round { pub bits: u32, pub mode: u32, pub masks: u32 }
/// A result, its exceptions, and whether it was rounded away from zero.
pub type Res = (F, u32, bool);

fn sticky(m: u128, n: u32) -> u128 { if n == 0 { m } else if n > 127 { (m != 0) as u128 } else { m >> n | (m << (128 - n) != 0) as u128 } }

impl F {
    pub fn neg(self) -> bool { self.se >> 15 != 0 }
    pub fn exp(self) -> i32 { (self.se & 0x7fff) as i32 }
    pub fn kind(self) -> Kind {
        match self.exp() {
            0x7fff => if self.m & TOP == 0 { Bad } else if self.m << 1 == 0 { Inf } else if self.m >> 62 & 1 == 1 { Quiet } else { Signal },
            0 => if self.m == 0 { Zero } else { Denormal },
            _ => if self.m & TOP != 0 { Normal } else { Bad },
        }
    }
    pub fn is_nan(self) -> bool { matches!(self.kind(), Quiet | Signal) }
    pub fn zero(neg: bool) -> F { F { se: (neg as u16) << 15, m: 0 } }
    pub fn inf(neg: bool) -> F { F { se: (neg as u16) << 15 | 0x7fff, m: TOP } }
    pub fn flip(self) -> F { F { se: self.se ^ 0x8000, m: self.m } }
    pub fn quiet(self) -> F { F { se: self.se, m: self.m | 1 << 62 } }
    /// Of a normal number or a denormal.
    pub fn x(self) -> X { let z = self.m.leading_zeros(); X { neg: self.neg(), e: self.exp().max(1) - 16383 - z as i32, m: ((self.m << z) as u128) << 64 } }
    pub fn from_int(v: i64) -> F { if v == 0 { return F::zero(false); } let a = v.unsigned_abs(); let z = a.leading_zeros(); F { se: ((v < 0) as u16) << 15 | (16383 + 63 - z) as u16, m: a << z } }
    pub fn from_f32(v: u32) -> F { F::widen((v >> 31) as u16, v >> 23 & 0xff, 0xff, 127, ((v & 0x7f_ffff) as u64) << 40) }
    pub fn from_f64(v: u64) -> F { F::widen((v >> 63) as u16, (v >> 52) as u32 & 0x7ff, 0x7ff, 1023, (v & 0xf_ffff_ffff_ffff) << 11) }
    /// `frac` has its top bit at bit 62. A denormal of the short format is an ordinary number here.
    fn widen(s: u16, e: u32, max: u32, bias: i32, frac: u64) -> F {
        let s = s << 15; if e == max { return F { se: s | 0x7fff, m: TOP | frac }; }
        if e != 0 { return F { se: s | (e as i32 - bias + 16383) as u16, m: TOP | frac }; } if frac == 0 { return F { se: s, m: 0 }; }
        let z = frac.leading_zeros(); F { se: s | (1 - bias + 16383 - z as i32) as u16, m: frac << z }
    }
}

/// Rounds `m`, whose lowest `drop` bits go (1 to 127): the rest, whether something was lost, and whether it went up.
fn cut(neg: bool, m: u128, drop: u32, mode: u32) -> (u128, bool, bool) {
    let low = m & ((1u128 << drop) - 1); let keep = m >> drop; let half = 1u128 << (drop - 1);
    let up = match mode { 0 => low > half || low == half && keep & 1 == 1, 1 => neg && low != 0, 2 => !neg && low != 0, _ => false };
    (keep + up as u128, low != 0, up)
}

impl X {
    pub fn pack(self, r: Round) -> Res {
        let sign = (self.neg as u16) << 15; let drop = 128 - r.bits; let mut e = self.e;
        let (mut k, mut lost, mut up) = cut(self.neg, self.m, drop, r.mode); if k >> r.bits != 0 { k >>= 1; e += 1; }
        if e + 24576 < -16382 && r.masks & UE == 0 { return (F::zero(self.neg), UE | PE, false); }
        if e - 24576 > 16383 && r.masks & OE == 0 { return (F::inf(self.neg), OE | PE, true); }
        if e < -16382 { // tiny, also after rounding
            if r.masks & UE != 0 {
                let m = sticky(self.m, (-16382 - self.e) as u32); (k, lost, up) = cut(self.neg, m, drop, r.mode); let m = (k << (64 - r.bits)) as u64;
                return (F { se: sign | (m >> 63) as u16, m }, if lost { UE | PE } else { 0 }, up);
            }
            return (F { se: sign | (e + 24576 + 16383) as u16 & 0x7fff, m: (k << (64 - r.bits)) as u64 }, UE | if lost { PE } else { 0 }, up);
        }
        if e > 16383 {
            if r.masks & OE != 0 {
                let away = match r.mode { 0 => true, 1 => self.neg, 2 => !self.neg, _ => false };
                return if away { (F::inf(self.neg), OE | PE, true) } else { (F { se: sign | 0x7ffe, m: !0u64 << (64 - r.bits) }, OE | PE, false) };
            }
            return (F { se: sign | (e - 24576 + 16383) as u16 & 0x7fff, m: (k << (64 - r.bits)) as u64 }, OE | if lost { PE } else { 0 }, up);
        }
        (F { se: sign | (e + 16383) as u16, m: (k << (64 - r.bits)) as u64 }, if lost { PE } else { 0 }, up)
    }
    fn norm(neg: bool, e: i32, m: u128) -> X { let z = m.leading_zeros(); X { neg, e: e - z as i32, m: m << z } }

    // Arithmetic to 128 bits, cut off below: for the functions further down, never where a result has to be exact.
    pub fn mul(self, o: X) -> X { let (hi, lo) = wide(self.m, o.m); let neg = self.neg != o.neg; let e = self.e + o.e + 1; if hi & TOP128 != 0 { X { neg, e, m: hi } } else { X { neg, e: e - 1, m: hi << 1 | lo >> 127 } } }
    /// None if they cancel out.
    pub fn plus(self, o: X) -> Option<X> {
        let (a, b) = if (self.e, self.m) >= (o.e, o.m) { (self, o) } else { (o, self) }; let d = (a.e - b.e) as u32; let y = if d > 127 { 0 } else { b.m >> d };
        if a.neg == b.neg { let (s, c) = a.m.overflowing_add(y); Some(if c { X { neg: a.neg, e: a.e + 1, m: s >> 1 | TOP128 } } else { X { m: s, ..a } }) }
        else { let s = a.m - y; if s == 0 { None } else { Some(X::norm(a.neg, a.e, s)) } }
    }
    pub fn over(self, o: X) -> X { // bit by bit
        let (mut r, mut e) = (self.m, self.e - o.e); let mut high = false; if r < o.m { high = r >> 127 != 0; r <<= 1; e -= 1; } let mut q = 0u128;
        for _ in 0..128 { q <<= 1; if high || r >= o.m { r = r.wrapping_sub(o.m); q |= 1; } high = r >> 127 != 0; r <<= 1; }
        X { neg: self.neg != o.neg, e, m: q }
    }
    pub fn over_int(self, n: u64) -> X { let q = self.m / n as u128; let r = self.m % n as u128; let z = q.leading_zeros(); let low = if z == 0 { 0 } else { (r << z) / n as u128 }; X { neg: self.neg, e: self.e - z as i32, m: q << z | low } }
    pub fn int(n: i64) -> X { X::norm(n < 0, 127, n.unsigned_abs() as u128) }
    /// A value that came out exact, from a function that always says it isn't.
    fn nearly(self, r: Round) -> Res { let p = self.pack(r); let p = if p.0.kind() == Denormal { self.inexact(r) } else { p }; (p.0, p.1 | PE, p.2) }
    /// The value of a function that is never exact.
    fn inexact(self, r: Round) -> Res { X { m: self.m | 1, ..self }.pack(r) }
}
fn wide(a: u128, b: u128) -> (u128, u128) {
    let l = !0u64 as u128; let (ah, al, bh, bl) = (a >> 64, a & l, b >> 64, b & l); let (hh, hl, lh, ll) = (ah * bh, ah * bl, al * bh, al * bl);
    let mid = (ll >> 64) + (hl & l) + (lh & l); (hh + (hl >> 64) + (lh >> 64) + (mid >> 64), mid << 64 | ll & l)
}

/// The answer when an operand isn't a number: the quieter one, then the one with the larger significand, as on the 387.
pub fn nan2(a: F, b: F) -> Res {
    if a.kind() == Bad || b.kind() == Bad { return (NAN, IE, false); }
    let f = if a.kind() == Signal || b.kind() == Signal { IE } else { 0 };
    let r = if !b.is_nan() { a } else if !a.is_nan() { b } else if a.kind() == Signal && b.kind() == Quiet { b } else if a.kind() == Quiet && b.kind() == Signal { a }
        else { match a.m.cmp(&b.m) { std::cmp::Ordering::Greater => a, std::cmp::Ordering::Less => b, _ => if a.neg() { b } else { a } } };
    (r.quiet(), f, false)
}
pub fn nan1(a: F) -> Res { if a.kind() == Bad { (NAN, IE, false) } else { (a.quiet(), if a.kind() == Signal { IE } else { 0 }, false) } }
fn odd(k: Kind) -> bool { matches!(k, Quiet | Signal | Bad) }
fn den(a: F, b: F) -> u32 { if a.kind() == Denormal || b.kind() == Denormal { DE } else { 0 } }
/// Exceptions of the operands that keep the operation from being done at all, if they aren't masked.
fn stop(f: u32, r: Round) -> bool { f & !r.masks & (IE | DE | ZE) != 0 }

pub fn add(a: F, b: F, r: Round) -> Res {
    let (k, l) = (a.kind(), b.kind()); if odd(k) || odd(l) { return nan2(a, b); } let d = den(a, b);
    match (k, l) { (Inf, Inf) => return if a.neg() == b.neg() { (a, 0, false) } else { (NAN, IE, false) }, (Inf, _) => return (a, d, false), (_, Inf) => return (b, d, false), _ => {} }
    if stop(d, r) { return (a, d, false); }
    if k == Zero && l == Zero { return (F::zero(if a.neg() == b.neg() { a.neg() } else { r.mode == 1 }), 0, false); }
    if k == Zero { let x = b.x().pack(r); return (x.0, x.1 | d, x.2); } if l == Zero { let x = a.x().pack(r); return (x.0, x.1 | d, x.2); }
    let (x, y) = (a.x(), b.x()); let (x, y) = if (x.e, x.m) >= (y.e, y.m) { (x, y) } else { (y, x) }; let s = (x.e - y.e) as u32;
    let (p, q) = (x.m >> 1, sticky(y.m >> 1, s)); let m = if x.neg == y.neg { p + q } else { p - q };
    if m == 0 { return (F::zero(r.mode == 1), d, false); }
    let z = X::norm(x.neg, x.e + 1, m).pack(r); (z.0, z.1 | d, z.2)
}
pub fn sub(a: F, b: F, r: Round) -> Res { if odd(a.kind()) || odd(b.kind()) { nan2(a, b) } else { add(a, b.flip(), r) } }
pub fn mul(a: F, b: F, r: Round) -> Res {
    let (k, l) = (a.kind(), b.kind()); if odd(k) || odd(l) { return nan2(a, b); } let (neg, d) = (a.neg() != b.neg(), den(a, b));
    match (k, l) { (Inf, Zero) | (Zero, Inf) => return (NAN, IE, false), (Inf, _) | (_, Inf) => return (F::inf(neg), d, false), (Zero, _) | (_, Zero) => return (F::zero(neg), d, false), _ => {} }
    if stop(d, r) { return (a, d, false); }
    let (x, y) = (a.x(), b.x()); let z = X::norm(neg, x.e + y.e + 1, (x.m >> 64) * (y.m >> 64)).pack(r); (z.0, z.1 | d, z.2)
}
pub fn div(a: F, b: F, r: Round) -> Res {
    let (k, l) = (a.kind(), b.kind()); if odd(k) || odd(l) { return nan2(a, b); } let (neg, d) = (a.neg() != b.neg(), den(a, b));
    match (k, l) { (Inf, Inf) | (Zero, Zero) => return (NAN, IE, false), (Inf, _) => return (F::inf(neg), d, false), (_, Inf) | (Zero, _) => return (F::zero(neg), d, false), (_, Zero) => return (F::inf(neg), ZE, false), _ => {} }
    if stop(d, r) { return (a, d, false); }
    let (x, y) = (a.x(), b.x()); let v = y.m >> 64; let n = x.m >> 1; // below 2^127, so the quotient is below 2^64
    let (q, m) = (n / v, n % v); let (q2, m2) = ((m << 63) / v, (m << 63) % v); let z = X::norm(neg, x.e - y.e, (q << 63 | q2) << 1 | (m2 != 0) as u128).pack(r); (z.0, z.1 | d, z.2)
}
pub fn sqrt(a: F, r: Round) -> Res {
    match a.kind() { Quiet | Signal | Bad => return nan1(a), Zero => return (a, 0, false), Inf if !a.neg() => return (a, 0, false), _ => {} }
    if a.neg() { return (NAN, IE, false); } let d = den(a, ONE); if stop(d, r) { return (a, d, false); }
    let x = a.x(); let (n, e) = if x.e & 1 == 0 { (x.m >> 1, x.e / 2) } else { (x.m, (x.e - 1) / 2) };
    let mut root = 0u128; let mut rem = 0u128; for i in (0..64).rev() { rem = rem << 2 | n >> (2 * i) & 3; let t = root << 2 | 1; root <<= 1; if rem >= t { rem -= t; root |= 1; } }
    let m = root << 64 | ((rem > root) as u128) << 63 | (rem != 0) as u128; let z = X::norm(false, e, m).pack(r); (z.0, z.1 | d, z.2)
}
/// Less, equal, greater, or None if they can't be compared, with the exceptions. `calm`: a quiet NaN is no exception.
pub fn compare(a: F, b: F, calm: bool) -> (Option<std::cmp::Ordering>, u32) {
    let (k, l) = (a.kind(), b.kind()); if odd(k) || odd(l) { return (None, if calm && !matches!(k, Signal | Bad) && !matches!(l, Signal | Bad) { 0 } else { IE }); } let d = den(a, b);
    if k == Zero && l == Zero { return (Some(std::cmp::Ordering::Equal), 0); }
    let v = |f: F| -> (i32, u64) { if f.kind() == Zero { (-99999, 0) } else if f.kind() == Inf { (99999, 0) } else { let x = f.x(); (x.e, (x.m >> 64) as u64) } }; let (p, q) = (v(a), v(b));
    let o = if a.neg() != b.neg() { if a.neg() { std::cmp::Ordering::Less } else { std::cmp::Ordering::Greater } } else if a.neg() { q.cmp(&p) } else { p.cmp(&q) }; (Some(o), d)
}
pub fn round_int(a: F, r: Round) -> Res {
    match a.kind() { Quiet | Signal | Bad => return nan1(a), Zero | Inf => return (a, 0, false), _ => {} } let d = den(a, ONE); if stop(d, r) { return (a, d, false); }
    let x = a.x(); if x.e >= 63 { return (a, 0, false); }
    let (k, lost, up) = whole(x, r.mode); let f = if lost { PE } else { 0 } | d; if k == 0 { return (F::zero(a.neg()), f, up); }
    let z = k.leading_zeros(); (F { se: a.se & 0x8000 | (16383 + 63 - z) as u16, m: k << z }, f, up)
}
/// The number as an integer, for exponents below 64.
fn whole(x: X, mode: u32) -> (u64, bool, bool) {
    if x.e >= 63 { return ((x.m >> 64) as u64, false, false); }
    let m = sticky(x.m, (63 - x.e).min(127) as u32 ); let (k, l, u) = cut(x.neg, m, 64, mode); (k as u64, l, u)
}
/// For FIST: None if it doesn't fit in `bits`.
pub fn to_int(a: F, bits: u32, mode: u32) -> (Option<i64>, u32, bool) {
    match a.kind() { Zero => return (Some(0), 0, false), Normal | Denormal => {}, _ => return (None, IE, false) } let x = a.x(); if x.e > 63 { return (None, IE, false); }
    let (k, l, u) = whole(x, mode); let max = 1u64 << (bits - 1); if if x.neg { k > max } else { k >= max } { return (None, IE, false); } (Some(if x.neg { (k as i64).wrapping_neg() } else { k as i64 }), if l { PE } else { 0 }, u)
}
/// To a short format: `p` bits with the hidden one, the largest exponent, and the bits as they go to memory.
pub fn narrow(a: F, p: u32, bias: i32, r: Round) -> (Option<u64>, u32, bool) {
    let total = p + if p == 24 { 8 } else { 11 }; let s = (a.neg() as u64) << (total - 1); let top = ((2 * bias + 1) as u64) << (p - 1); let frac = (1u64 << (p - 1)) - 1;
    match a.kind() {
        Zero => return (Some(s), 0, false), Inf => return (Some(s | top), 0, false), Bad => return (Some(1 << (total - 1) | top | 1 << (p - 2)), IE, false),
        Quiet | Signal => return (Some(s | top | 1 << (p - 2) | a.m >> (64 - p) & frac), if a.kind() == Signal { IE } else { 0 }, false), _ => {}
    }
    let d = 0; let x = a.x(); let mut e = x.e; let (mut k, mut lost, mut up) = cut(x.neg, x.m, 128 - p, r.mode); if k >> p != 0 { k >>= 1; e += 1; }
    if e < 1 - bias {
        if r.masks & UE == 0 { return (None, UE | d, false); }
        (k, lost, up) = cut(x.neg, sticky(x.m, (1 - bias - x.e) as u32), 128 - p, r.mode); return (Some(s | k as u64), d | if lost { UE | PE } else { 0 }, up);
    }
    if e > bias {
        if r.masks & OE == 0 { return (None, OE | d, false); }
        let away = match r.mode { 0 => true, 1 => x.neg, 2 => !x.neg, _ => false }; return (Some(if away { s | top } else { s | top - 1 }), OE | PE | d, away);
    }
    (Some(s | ((e + bias) as u64) << (p - 1) | k as u64 & frac), d | if lost { PE } else { 0 }, up)
}
pub fn scale(a: F, b: F, r: Round) -> Res {
    let (k, l) = (a.kind(), b.kind()); if odd(k) || odd(l) { return nan2(a, b); } let d = den(a, b);
    match (k, l) { (Zero, Inf) if !b.neg() => return (NAN, IE, false), (Inf, Inf) if b.neg() => return (NAN, IE, false), (_, Inf) => return (if b.neg() { F::zero(a.neg()) } else { F::inf(a.neg()) }, d, false), (Inf, _) | (Zero, _) => return (a, d, false), _ => {} }
    if stop(d, r) { return (a, d, false); } if l == Zero { return (a, d, false); }
    let y = b.x(); let n = if y.e > 16 { 1 << 17 } else if y.e < 0 { 0 } else { (y.m >> (127 - y.e)) as i32 }; let mut x = a.x(); x.e += if y.neg { -n } else { n };
    let z = x.pack(Round { bits: 64, ..r }); (z.0, z.1 | d, z.2)
}
/// Exponent and significand.
pub fn extract(a: F) -> (F, F, u32) {
    match a.kind() { Quiet | Signal | Bad => { let n = nan1(a); (n.0, n.0, n.1) } Zero => (F::inf(true), a, ZE), Inf => (F::inf(false), a, 0), k => { let x = a.x(); (F::from_int(x.e as i64), F { se: a.se & 0x8000 | 0x3fff, m: (x.m >> 64) as u64 }, if k == Denormal { DE } else { 0 }) } }
}
/// FPREM and FPREM1: the remainder, the three lowest bits of the quotient, or None if this is only a part of the way.
pub fn rem(a: F, b: F, nearest: bool, r: Round) -> (F, u32, Option<u32>) {
    let (k, l) = (a.kind(), b.kind()); if odd(k) || odd(l) { let n = nan2(a, b); return (n.0, n.1, Some(0)); } let d = den(a, b);
    match (k, l) { (Inf, _) | (_, Zero) => return (NAN, IE, Some(0)), (Zero, _) => return (a, d, Some(0)), (_, Inf) => return (a, d, Some(0)), _ => {} }
    if stop(d, r) { return (a, d, Some(0)); }
    let (x, y) = (a.x(), b.x()); let (p, v) = (x.m >> 64, y.m >> 64); let n = x.e - y.e;
    let back = |m: u128, neg: bool, e: i32| if m == 0 { F::zero(neg) } else { X::norm(neg, e + 64, m).pack(Round { bits: 64, mode: 0, masks: r.masks }).0 };
    let tiny = |f: F| if f.kind() == Denormal && r.masks & UE == 0 { UE } else { 0 };
    if n >= 64 { // the processor takes 32 to 63 bits of the quotient at a time
        let n = 32 + (n & 31); let mut m = p; for _ in 0..n { if m >= v { m -= v; } m <<= 1; } if m >= v { m -= v; }
        let left = x.e - n; let f = back(m, a.neg(), left); return (f, d | tiny(f), None);
    }
    if n < -1 || n < 0 && !nearest { let z = x.pack(Round { bits: 64, ..r }); return (z.0, d | z.1, Some(0)); }
    let (mut m, mut q, mut neg) = (p, 0u64, a.neg());
    if n < 0 { m = p; if 2 * v < 2 * p && nearest { /* more than half of b */ } }
    if n >= 0 { for i in 0..=n { if i > 0 { m <<= 1; } q <<= 1; if m >= v { m -= v; q |= 1; } } }
    let mut e = y.e;
    if nearest { let (m2, v2) = if n < 0 { (m, v) } else { (2 * m, v) }; if m2 > v2 || m2 == v2 && q & 1 == 1 { if n < 0 { m = 2 * v - m; e = x.e; } else { m = v - m; } neg = !neg; q = q.wrapping_add(1); } else if n < 0 { e = x.e; } }
    if m == 0 { neg = a.neg(); } let f = back(m, neg, e); (f, d | tiny(f), Some(q as u32 & 7))
}

// ---- The functions: worked out to about 120 bits, then rounded once.
const LN2: X = X { neg: false, e: -1, m: 0xb172_17f7_d1cf_79ab_c9e3_b398_03f2_f6af };
const PI: X = X { neg: false, e: 1, m: 0xc90f_daa2_2168_c234_c4c6_628b_80dc_1cd1 };
/// Half of pi, as the 387 has it for its reductions: 66 bits.
const HALF_PI: u128 = 0x3_243f_6a88_85a3_08d3;
const UNIT: X = X { neg: false, e: 0, m: TOP128 };
fn half_pi(times: i32) -> X { X { e: PI.e - 1 + times, ..PI } } // half_pi(-1): a quarter, 0: a half, 1: pi
fn or(a: Option<X>) -> X { a.unwrap_or(X { neg: false, e: -30000, m: TOP128 }) }

/// The constants of FLD1 to FLDZ. The mode of rounding counts, but there is no exception.
pub fn constant(i: usize, mode: u32) -> F {
    let r = Round { bits: 64, mode, masks: 63 };
    match i { 0 => ONE, 1 => X { neg: false, e: 1, m: 0xd49a_784b_cd1b_8afe_492b_f6ff_4daf_db4c }.pack(r).0, 2 => X { neg: false, e: 0, m: 0xb8aa_3b29_5c17_f0bb_be87_fed0_691d_3e88 }.pack(r).0, 3 => PI.pack(r).0,
        4 => X { neg: false, e: -2, m: 0x9a20_9a84_fbcf_f798_8f89_59ac_0b7c_9178 }.pack(r).0, 5 => LN2.pack(r).0, _ => F::zero(false) }
}
/// 2^x - 1.
pub fn f2xm1(a: F, r: Round) -> Res {
    match a.kind() { Quiet | Signal | Bad => return nan1(a), Zero => return (a, 0, false), Inf => return (if a.neg() { ONE.flip() } else { a }, 0, false), _ => {} }
    let d = den(a, ONE); if stop(d, r) { return (a, d, false); } let x = a.x(); if x.e > 0 || x.e == 0 && x.m != TOP128 { return (a, d | PE, false); } // outside -1 to 1 Intel promises nothing: newer chips leave it
    if x.e == 0 { return (if x.neg { F { se: 0xbffe, m: TOP } } else { ONE }, d | PE, false); }
    let t = x.mul(LN2); if x.e < -130 { let z = t.inexact(r); return (z.0, z.1 | d, z.2); }
    let mut s = UNIT; for n in (2..=36).rev() { s = or(t.mul(s).over_int(n).plus(UNIT)); } let z = t.mul(s).inexact(r); (z.0, z.1 | d, z.2)
}
/// ln((1+s)/(1-s)) / s, for |s| up to 0.18.
fn atanh2(s: X) -> X { let q = s.mul(s); let mut t = X::int(1).over_int(63); if s.e > -70 { for n in (0..31).rev() { t = or(t.mul(q).plus(UNIT.over_int(2 * n + 1))); } } else { t = UNIT; } X { e: t.e + 1, ..t } }
fn log2(x: X) -> Option<(X, bool)> { // and if it is exact. None: zero
    let (mut e, mut m) = (x.e, X { neg: false, e: 0, m: x.m }); if m.m == TOP128 { return if e == 0 { None } else { Some((X::int(e as i64), true)) }; }
    if m.m > 0xb504_f333_f9de_6484 << 64 { m.e = -1; e += 1; }
    let s = or(m.plus(X { neg: true, ..UNIT })).over(or(m.plus(UNIT))); let l = s.mul(atanh2(s)).over(LN2); Some((if e == 0 { l } else { or(l.plus(X::int(e as i64))) }, false))
}
/// b * log2(a).
pub fn fyl2x(a: F, b: F, r: Round) -> Res {
    let (k, l) = (a.kind(), b.kind()); if odd(k) || odd(l) { return nan2(a, b); } let d = den(a, b);
    if a.neg() && k != Zero { return (NAN, IE, false); }
    if k == Zero { return if l == Zero { (NAN, IE, false) } else if l == Inf { (b.flip(), d, false) } else { (F::inf(!b.neg()), ZE, false) }; }
    if k == Inf { return if l == Zero { (NAN, IE, false) } else { (F::inf(b.neg()), d, false) }; }
    if stop(d, r) { return (a, d, false); } let g = log2(a.x());
    if l == Inf { return match g { None => (NAN, IE, false), Some((g, _)) => (F::inf(b.neg() != g.neg), d, false) }; }
    let Some((g, exact)) = g else { return (F::zero(b.neg()), d, false) }; if l == Zero { return (F::zero(b.neg() != g.neg), d, false); }
    let p = b.x().mul(g); let z = if exact { p.nearly(r) } else { p.inexact(r) }; (z.0, z.1 | d, z.2)
}
/// b * log2(a + 1), for a between sqrt(1/2) - 1 and sqrt(2) - 1.
pub fn fyl2xp1(a: F, b: F, r: Round) -> Res {
    let (k, l) = (a.kind(), b.kind()); if odd(k) || odd(l) { return nan2(a, b); } let d = den(a, b);
    if k == Inf { return if a.neg() || l == Zero { (NAN, IE, false) } else { (F::inf(b.neg()), d, false) }; }
    if k == Zero { return if l == Inf { (NAN, IE, false) } else { (F::zero(a.neg() != b.neg()), d, false) }; }
    if l == Inf { return (F::inf(a.neg() != b.neg()), d, false); } if stop(d, r) { return (a, d, false); } if l == Zero { return (F::zero(a.neg() != b.neg()), d, false); }
    let x = a.x(); if x.neg && x.e >= 0 { return (a, d | PE, false); }
    let g = if x.e >= -1 && x.m > 0xd413_cccf_e779_9211 << 64 || x.e >= 0 { match log2(or(x.plus(UNIT))) { Some((g, _)) => g, None => return (F::zero(b.neg()), d, false) } } else { let s = x.over(or(x.plus(X { e: 1, ..UNIT }))); s.mul(atanh2(s)).over(LN2) };
    let z = b.x().mul(g).inexact(r); (z.0, z.1 | d, z.2)
}
fn atan(t: X) -> X { // of 0 < t <= 1
    if t.e < -66 { return t; } // t - t^3 / 3: the difference is below what counts, and the result is marked as inexact
    if (t.e, t.m) > (-2, 0xd413_cccf_e779_9211_65f6_26cd_d52a_fa7c) { let u = t.plus(X { neg: true, ..UNIT }).map(|u| u.over(or(t.plus(UNIT)))); return match u { None => half_pi(-1), Some(u) => or(half_pi(-1).plus(X { neg: true, ..atan(X { neg: false, ..u }) })) }; }
    let q = t.mul(t); let q = X { neg: true, ..q }; let mut s = UNIT.over_int(113); for n in (0..56).rev() { s = or(s.mul(q).plus(UNIT.over_int(2 * n + 1))); } t.mul(s)
}
/// If the quotient of two 64-bit significands has no more than 128 bits. (Then its remainder is zero.)
fn divides(a: X, b: X) -> bool { let (n, v) = (a.m >> 1, b.m >> 64); (n % v) << 63 == 0 || ((n % v) << 63) % v == 0 }
/// The angle of the point (x, y).
pub fn fpatan(x: F, y: F, r: Round) -> Res {
    let (k, l) = (x.kind(), y.kind()); if odd(k) || odd(l) { return nan2(x, y); } let d = den(x, y);
    let give = |v: X| { let z = X { neg: y.neg(), ..v }.inexact(r); (z.0, z.1 | d, z.2) }; let three = or(half_pi(0).plus(half_pi(-1))); if stop(d, r) { return (x, d, false); }
    match (k, l) {
        (Inf, Inf) => return give(if x.neg() { three } else { half_pi(-1) }), (_, Inf) => return give(half_pi(0)), (Inf, _) => return if x.neg() { give(half_pi(1)) } else { (F::zero(y.neg()), d, false) },
        (_, Zero) => return if x.neg() { give(half_pi(1)) } else { (F::zero(y.neg()), d, false) }, (Zero, _) => return give(half_pi(0)), _ => {}
    }
    let (p, q) = (X { neg: false, ..x.x() }, X { neg: false, ..y.x() }); let flat = (p.e, p.m) >= (q.e, q.m); let t = if flat { q.over(p) } else { p.over(q) };
    if flat && !x.neg() { if t.e >= -66 { return give(atan(t)); } let z = X { neg: y.neg(), m: t.m | !divides(q, p) as u128, ..t }; let p = z.nearly(r); return (p.0, p.1 | d, p.2); }
    let a = X { neg: true, ..atan(t) };
    give(match (flat, x.neg()) { (true, _) => or(half_pi(1).plus(a)), (false, false) => or(half_pi(0).plus(a)), (false, true) => or(half_pi(0).plus(X { neg: false, ..a })) })
}
/// Sine and cosine of a finite number below 2^63, by the 387's 66 bits of pi.
fn sincos(a: F) -> (Option<X>, Option<X>) {
    let x = a.x(); let mut m = x.m >> 64; let mut q = 0u32; let mut unit = x.e - 63; // the angle is m * 2^unit
    // HALF_PI stands for HALF_PI * 2^-65
    if unit >= -65 { for _ in 0..=(unit + 65) { q = q << 1 | (m >= HALF_PI) as u32; if m >= HALF_PI { m -= HALF_PI; } m <<= 1; } m >>= 1; unit = -65; }
    let mut neg = false; if unit == -65 && m > HALF_PI / 2 { m = HALF_PI - m; q = q.wrapping_add(1); neg = true; }
    let (s, c) = if m == 0 { (None, Some(UNIT)) } else {
        let t = X::norm(false, unit + 127, m); let y = t.mul(t); let y = X { neg: true, ..y }; let (mut s, mut c) = (UNIT, UNIT);
        if t.e > -70 { for n in (1..=17u64).rev() { s = or(s.mul(y).over_int(2 * n * (2 * n + 1)).plus(UNIT)); c = or(c.mul(y).over_int(2 * n * (2 * n - 1)).plus(UNIT)); } }
        else { c = X { neg: false, e: -1, m: !0 }; } (Some(X { neg, ..t.mul(s) }), Some(c))
    };
    let turn = |v: Option<X>, n: bool| v.map(|v| X { neg: v.neg != n, ..v }); let (s, c) = match q & 3 { 0 => (s, c), 1 => (c, turn(s, true)), 2 => (turn(s, true), turn(c, true)), _ => (turn(c, true), s) }; (turn(s, a.neg()), c)
}
fn trig(a: F, r: Round) -> Result<(Option<X>, Option<X>, u32), Res> {
    match a.kind() { Quiet | Signal | Bad => return Err(nan1(a)), Inf => return Err((NAN, IE, false)), _ => {} } let d = den(a, ONE); if stop(d, r) { return Err((a, d, false)); } let (s, c) = sincos(a); Ok((s, c, d))
}
fn done(v: Option<X>, r: Round, d: u32) -> Res { match v { Some(v) => { let z = v.inexact(r); (z.0, z.1 | d, z.2) } None => (F::zero(false), d, false) } }
/// None: the angle is too large, 2^63 or more.
pub fn sin(a: F, r: Round) -> Option<Res> { if a.kind() == Zero { return Some((a, 0, false)); } if a.kind() == Normal && a.exp() >= 16383 + 63 { return None; } Some(match trig(a, r) { Err(e) => e, Ok((s, _, d)) => done(s, r, d) }) }
pub fn cos(a: F, r: Round) -> Option<Res> { if a.kind() == Zero { return Some((ONE, 0, false)); } if a.kind() == Normal && a.exp() >= 16383 + 63 { return None; } Some(match trig(a, r) { Err(e) => e, Ok((_, c, d)) => done(c, r, d) }) }
pub fn tan(a: F, r: Round) -> Option<Res> { if a.kind() == Zero { return Some((a, 0, false)); } if a.kind() == Normal && a.exp() >= 16383 + 63 { return None; } Some(match trig(a, r) { Err(e) => e, Ok((s, c, d)) => done(match (s, c) { (Some(s), Some(c)) => Some(s.over(c)), (None, _) => None, (Some(s), None) => return Some((F::inf(s.neg), ZE | d, false)) }, r, d) }) }

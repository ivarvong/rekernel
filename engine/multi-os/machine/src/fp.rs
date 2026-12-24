// SPDX-License-Identifier: MIT
//! Floating point as an ARMv8.0 processor does it, in integers: rounding modes, flushing, NaNs and
//! the cumulative flags. WebAssembly leaves the bits of a NaN open, so a host operation is used only
//! where neither its operands nor its result can be one (`fast`).

#[derive(Clone, Copy, PartialEq)]
pub struct Fmt { pub e: u32, pub m: u32 }
pub const H: Fmt = Fmt { e: 5, m: 10 };
pub const S: Fmt = Fmt { e: 8, m: 23 };
pub const D: Fmt = Fmt { e: 11, m: 52 };
impl Fmt {
    pub fn bits(self) -> u32 { 1 + self.e + self.m }
    fn bias(self) -> i32 { (1 << (self.e - 1)) - 1 }
    pub fn sign(self) -> u64 { 1 << (self.e + self.m) }
    pub fn inf(self) -> u64 { ((1 << self.e) - 1) << self.m }
    pub fn nan(self) -> u64 { self.inf() | 1 << (self.m - 1) }
    fn max(self) -> u64 { self.inf() - 1 }
    pub fn one(self) -> u64 { (self.bias() as u64) << self.m }
}

const IOC: u32 = 1; const DZC: u32 = 2; const OFC: u32 = 4; const UFC: u32 = 8; const IXC: u32 = 16; const IDC: u32 = 128;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Rm { Even, Up, Down, Zero, Away, Odd }

#[derive(Clone, Copy, PartialEq)]
enum K { Zero, Fin, Inf, Quiet, Signal }
/// A number: sig * 2^exp, and the highest bit of sig is set if it is finite and not zero.
#[derive(Clone, Copy)]
struct N { s: bool, k: K, exp: i32, sig: u64 }

/// The control register, and the flags that an operation adds.
pub struct Fp { pub cr: u32, pub sr: u32 }

impl Fp {
    fn fz(&self) -> bool { self.cr >> 24 & 1 == 1 }
    fn dn(&self) -> bool { self.cr >> 25 & 1 == 1 }
    fn ahp(&self) -> bool { self.cr >> 26 & 1 == 1 }
    pub fn mode(&self) -> Rm { match self.cr >> 22 & 3 { 0 => Rm::Even, 1 => Rm::Up, 2 => Rm::Down, _ => Rm::Zero } }

    fn un(&mut self, v: u64, f: Fmt) -> N {
        let s = v & f.sign() != 0; let e = (v >> f.m) as i32 & ((1 << f.e) - 1); let m = v & ((1 << f.m) - 1);
        if e == (1 << f.e) - 1 && !(f == H && self.ahp()) { return N { s, k: if m == 0 { K::Inf } else if m >> (f.m - 1) & 1 == 1 { K::Quiet } else { K::Signal }, exp: 0, sig: 0 }; }
        if e == 0 {
            if m == 0 { return N { s, k: K::Zero, exp: 0, sig: 0 }; }
            if self.fz() && f != H { self.sr |= IDC; return N { s, k: K::Zero, exp: 0, sig: 0 }; }
            let z = m.leading_zeros(); return N { s, k: K::Fin, exp: 1 - f.bias() - f.m as i32 - z as i32, sig: m << z };
        }
        N { s, k: K::Fin, exp: e - f.bias() - 63, sig: (m | 1 << f.m) << (63 - f.m) }
    }
    fn invalid(&mut self, f: Fmt) -> u64 { self.sr |= IOC; f.nan() }
    fn quiet(&mut self, v: u64, k: K, f: Fmt) -> u64 { if k == K::Signal { self.sr |= IOC; } if self.dn() { f.nan() } else { v | 1 << (f.m - 1) } }
    /// The NaN that comes out if one goes in.
    fn nans(&mut self, v: &[(u64, N)], f: Fmt) -> Option<u64> {
        for want in [K::Signal, K::Quiet] { for &(b, n) in v { if n.k == want { return Some(self.quiet(b, want, f)); } } }
        None
    }

    /// Rounds sig * 2^exp, sig not 0. The lowest bit of sig may stand for all below it.
    fn round(&mut self, s: bool, exp: i32, sig: u128, f: Fmt, rm: Rm) -> u64 {
        let z = sig.leading_zeros(); let sig = sig << z; let exp = exp - z as i32; // 1.x * 2^(exp + 127)
        let sign = if s { f.sign() } else { 0 };
        let mut e = exp + 127 + f.bias(); // the biased exponent if it is normal
        let tiny = e < 1;
        if tiny && self.fz() && f != H { self.sr |= UFC; return sign; }
        let mut drop = 127 - f.m; if tiny { drop = drop.saturating_add((1 - e) as u32); e = 0; }
        let (mut m, rest, half) = if drop >= 129 { (0, 1u128, 2u128) } else if drop == 128 { (0, sig >> 1 | sig & 1, 1u128 << 126) } else { ((sig >> drop) as u64, sig & ((1u128 << drop) - 1), 1u128 << (drop - 1)) };
        let inexact = rest != 0;
        let up = match rm { Rm::Even => rest > half || (rest == half && m & 1 == 1), Rm::Away => rest >= half, Rm::Up => inexact && !s, Rm::Down => inexact && s, _ => false };
        if rm == Rm::Odd && inexact { m |= 1; }
        if up { m += 1; }
        // a carry out of the significand goes into the exponent by itself
        let v = if tiny { m } else { ((e as u64) << f.m).wrapping_add(m - (1 << f.m)) };
        let top = if f == H && self.ahp() { (1u64 << (f.e + f.m)) - 1 } else { f.max() };
        if !tiny && (e >= (1 << f.e) || v > top) {
            if f == H && self.ahp() { self.sr |= IOC; return sign | top; }
            self.sr |= OFC | IXC;
            let inf = match rm { Rm::Even | Rm::Away => true, Rm::Up => !s, Rm::Down => s, _ => false };
            return sign | if inf { f.inf() } else { f.max() };
        }
        if inexact { self.sr |= IXC; if tiny { self.sr |= UFC; } }
        sign | v
    }
    /// The exact sum of two numbers with the highest bit of sig set and at least two zeros at its end, then rounded.
    fn sum(&mut self, a: (bool, i32, u128), b: (bool, i32, u128), f: Fmt, scale: i32) -> u64 {
        let rm = self.mode();
        let (a, b) = if a.1 > b.1 || (a.1 == b.1 && a.2 >= b.2) { (a, b) } else { (b, a) };
        let (x, y) = (a.2 >> 1, b.2 >> 1); let d = (a.1 - b.1) as u32;
        let y = if d == 0 { y } else if d > 127 { 1 } else { y >> d | (y & ((1u128 << d) - 1) != 0) as u128 };
        let r = if a.0 == b.0 { x + y } else { x - y };
        if r == 0 { return if rm == Rm::Down { f.sign() } else { 0 }; }
        self.round(a.0, a.1 + 1 + scale, r, f, rm)
    }

    /// Whether a host operation gives the same bits and the same flags: the usual rounding, and inexact is set already.
    #[inline(always)] fn plain(&self) -> bool { self.cr & 0x00c0_0000 == 0 && self.sr & IXC != 0 }
    #[inline(always)] fn fast(&self, a: u64, b: u64, f: Fmt, d: impl Fn(f64, f64) -> f64, s: impl Fn(f32, f32) -> f32) -> Option<u64> {
        if !self.plain() { return None; }
        let ok = |v: u64| { let e = v & f.inf(); (e != 0 && e != f.inf()) || v & !f.sign() == 0 };
        if !ok(a) || !ok(b) { return None; }
        let r = if f == D { d(f64::from_bits(a), f64::from_bits(b)).to_bits() } else { s(f32::from_bits(a as u32), f32::from_bits(b as u32)).to_bits() as u64 };
        // not the smallest normal exponent either: a tiny number could have been rounded up to it
        let e = (r & f.inf()) >> f.m; if e > 1 && r & f.inf() != f.inf() { Some(r) } else { None }
    }

    pub fn add(&mut self, a: u64, b: u64, f: Fmt) -> u64 {
        if let Some(r) = self.fast(a, b, f, |a, b| a + b, |a, b| a + b) { return r; }
        let (x, y) = (self.un(a, f), self.un(b, f));
        if let Some(n) = self.nans(&[(a, x), (b, y)], f) { return n; }
        self.add_n(x, y, f)
    }
    fn add_n(&mut self, x: N, y: N, f: Fmt) -> u64 {
        let sg = |s: bool| if s { f.sign() } else { 0 };
        match (x.k, y.k) {
            (K::Inf, K::Inf) if x.s != y.s => self.invalid(f),
            (K::Inf, _) => sg(x.s) | f.inf(), (_, K::Inf) => sg(y.s) | f.inf(),
            (K::Zero, K::Zero) => if x.s == y.s { sg(x.s) } else { sg(self.mode() == Rm::Down) },
            (K::Zero, _) => { let rm = self.mode(); self.round(y.s, y.exp, y.sig as u128, f, rm) }
            (_, K::Zero) => { let rm = self.mode(); self.round(x.s, x.exp, x.sig as u128, f, rm) }
            _ => self.sum((x.s, x.exp - 64, (x.sig as u128) << 64), (y.s, y.exp - 64, (y.sig as u128) << 64), f, 0),
        }
    }
    pub fn neg(v: u64, f: Fmt) -> u64 { v ^ f.sign() }
    pub fn sub(&mut self, a: u64, b: u64, f: Fmt) -> u64 {
        if let Some(r) = self.fast(a, b, f, |a, b| a - b, |a, b| a - b) { return r; }
        let (x, mut y) = (self.un(a, f), self.un(b, f));
        if let Some(n) = self.nans(&[(a, x), (b, y)], f) { return n; }
        y.s = !y.s; self.add_n(x, y, f)
    }
    pub fn abd(&mut self, a: u64, b: u64, f: Fmt) -> u64 { self.sub(a, b, f) & !f.sign() }
    pub fn mul(&mut self, a: u64, b: u64, f: Fmt, x_form: bool) -> u64 {
        if let Some(r) = self.fast(a, b, f, |a, b| a * b, |a, b| a * b) { return r; }
        let (x, y) = (self.un(a, f), self.un(b, f)); let s = x.s ^ y.s; let sg = if s { f.sign() } else { 0 };
        if let Some(n) = self.nans(&[(a, x), (b, y)], f) { return n; }
        match (x.k, y.k) {
            (K::Inf, K::Zero) | (K::Zero, K::Inf) => if x_form { sg | f.one() + (1 << f.m) } else { self.invalid(f) },
            (K::Inf, _) | (_, K::Inf) => sg | f.inf(), (K::Zero, _) | (_, K::Zero) => sg,
            _ => { let rm = self.mode(); self.round(s, x.exp + y.exp, x.sig as u128 * y.sig as u128, f, rm) }
        }
    }
    pub fn div(&mut self, a: u64, b: u64, f: Fmt) -> u64 {
        if b & !f.sign() != 0 { if let Some(r) = self.fast(a, b, f, |a, b| a / b, |a, b| a / b) { return r; } }
        let (x, y) = (self.un(a, f), self.un(b, f)); let s = x.s ^ y.s; let sg = if s { f.sign() } else { 0 };
        if let Some(n) = self.nans(&[(a, x), (b, y)], f) { return n; }
        match (x.k, y.k) {
            (K::Inf, K::Inf) | (K::Zero, K::Zero) => self.invalid(f), (K::Inf, _) => sg | f.inf(), (_, K::Inf) | (K::Zero, _) => sg,
            (_, K::Zero) => { self.sr |= DZC; sg | f.inf() }
            _ => { let n = (x.sig as u128) << 63; let q = n / y.sig as u128; let r = n % y.sig as u128; let rm = self.mode();
                self.round(s, x.exp - y.exp - 65, q << 2 | (r != 0) as u128, f, rm) }
        }
    }
    pub fn sqrt(&mut self, a: u64, f: Fmt) -> u64 {
        let x = self.un(a, f);
        if let Some(n) = self.nans(&[(a, x)], f) { return n; }
        match x.k {
            K::Zero => if x.s { f.sign() } else { 0 }, _ if x.s => self.invalid(f), K::Inf => f.inf(),
            _ => { let odd = x.exp & 1; let v = (x.sig as u128) << (62 + odd); let r = isqrt(v); let rm = self.mode();
                self.round(false, (x.exp - 62 - odd) / 2 - 1, (r as u128) << 1 | (r as u128 * r as u128 != v) as u128, f, rm) }
        }
    }
    /// a + n * m, rounded once, then times 2^scale before the rounding.
    pub fn fma(&mut self, a: u64, n: u64, m: u64, f: Fmt) -> u64 {
        let (x, y, z) = (self.un(a, f), self.un(n, f), self.un(m, f));
        let bad = matches!((y.k, z.k), (K::Inf, K::Zero) | (K::Zero, K::Inf));
        if x.k == K::Quiet && bad { return self.invalid(f); }
        if let Some(n) = self.nans(&[(a, x), (n, y), (m, z)], f) { return n; }
        if bad { return self.invalid(f); }
        self.fma_n(x, y, z, f, 0)
    }
    fn fma_n(&mut self, x: N, y: N, z: N, f: Fmt, scale: i32) -> u64 {
        let ps = y.s ^ z.s; let sg = |s: bool| if s { f.sign() } else { 0 };
        let pinf = y.k == K::Inf || z.k == K::Inf; let pzero = y.k == K::Zero || z.k == K::Zero;
        if x.k == K::Inf && pinf && x.s != ps { return self.invalid(f); }
        if x.k == K::Inf { return sg(x.s) | f.inf(); }
        if pinf { return sg(ps) | f.inf(); }
        let rm = self.mode();
        if x.k == K::Zero && pzero { return if x.s == ps { sg(ps) } else { sg(rm == Rm::Down) }; }
        if pzero { return self.round(x.s, x.exp + scale, x.sig as u128, f, rm); }
        let p = y.sig as u128 * z.sig as u128; let l = p.leading_zeros(); let (pe, p) = (y.exp + z.exp - l as i32, p << l);
        if x.k == K::Zero { return self.round(ps, pe + scale, p, f, rm); }
        self.sum((x.s, x.exp - 64, (x.sig as u128) << 64), (ps, pe, p), f, scale)
    }
    /// FRECPS: 2 - a * b. FRSQRTS: (3 - a * b) / 2.
    pub fn step(&mut self, a: u64, b: u64, f: Fmt, root: bool) -> u64 {
        let a = Fp::neg(a, f); let (y, z) = (self.un(a, f), self.un(b, f));
        if let Some(n) = self.nans(&[(a, y), (b, z)], f) { return n; }
        if matches!((y.k, z.k), (K::Inf, K::Zero) | (K::Zero, K::Inf)) { return if root { f.one() | 1 << (f.m - 1) } else { f.one() + (1 << f.m) }; }
        let c = if root { N { s: false, k: K::Fin, exp: -62, sig: 3 << 62 } } else { N { s: false, k: K::Fin, exp: -62, sig: 1 << 63 } };
        self.fma_n(c, y, z, f, if root { -1 } else { 0 })
    }

    pub fn minmax(&mut self, a: u64, b: u64, f: Fmt, max: bool, num: bool) -> u64 {
        let (x, y) = (self.un(a, f), self.un(b, f)); let (mut a, mut b) = (a, b); let (mut x, mut y) = (x, y);
        if num { // a quiet NaN loses against a number
            let low = N { s: max, k: K::Inf, exp: 0, sig: 0 }; let lv = f.inf() | if max { f.sign() } else { 0 };
            if x.k == K::Quiet && !matches!(y.k, K::Quiet | K::Signal) { x = low; a = lv; } else if y.k == K::Quiet && !matches!(x.k, K::Quiet | K::Signal) { y = low; b = lv; }
        }
        if let Some(n) = self.nans(&[(a, x), (b, y)], f) { return n; }
        let zero = |v: u64, n: N| if n.k == K::Zero { v & f.sign() } else { v }; // flushed
        let (a, b) = (zero(a, x), zero(b, y));
        let key = |v: u64| if v & f.sign() != 0 { !(v & !f.sign()) as i64 } else { v as i64 };
        if (key(a) > key(b)) == max { a } else { b }
    }
    /// Flags N, Z, C and V.
    pub fn cmp(&mut self, a: u64, b: u64, f: Fmt, signal: bool) -> u32 {
        let (x, y) = (self.un(a, f), self.un(b, f)); let nan = |k| matches!(k, K::Quiet | K::Signal);
        if nan(x.k) || nan(y.k) { if signal || x.k == K::Signal || y.k == K::Signal { self.sr |= IOC; } return 0b0011; }
        if x.k == K::Zero && y.k == K::Zero { return 0b0110; }
        let key = |v: u64, n: N| if n.k == K::Zero { 0 } else if v & f.sign() != 0 { -((v & !f.sign()) as i64) } else { v as i64 };
        match key(a, x).cmp(&key(b, y)) { std::cmp::Ordering::Equal => 0b0110, std::cmp::Ordering::Less => 0b1000, _ => 0b0010 }
    }
    pub fn eq(&mut self, a: u64, b: u64, f: Fmt) -> bool { self.cmp(a, b, f, false) == 0b0110 }
    pub fn ge(&mut self, a: u64, b: u64, f: Fmt) -> bool { let c = self.cmp(a, b, f, true); c == 0b0110 || c == 0b0010 }
    pub fn gt(&mut self, a: u64, b: u64, f: Fmt) -> bool { self.cmp(a, b, f, true) == 0b0010 }

    /// To a whole number, kept as a floating point one.
    pub fn rint(&mut self, a: u64, f: Fmt, rm: Rm, exact: bool) -> u64 {
        let x = self.un(a, f);
        if let Some(n) = self.nans(&[(a, x)], f) { return n; }
        let sg = if x.s { f.sign() } else { 0 };
        match x.k { K::Zero => return sg, K::Inf => return a, _ => {} }
        if x.exp >= 0 { return a; }
        let (v, inexact) = whole(x, 0, rm);
        if inexact && exact { self.sr |= IXC; }
        if v == 0 { return sg; }
        let old = self.sr; let r = self.round(x.s, 0, v, f, Rm::Zero); self.sr = old; r
    }
    /// To an integer of `bits` bits with `fb` of them behind the point; too large ones become the nearest.
    pub fn to_int(&mut self, a: u64, f: Fmt, bits: u32, signed: bool, fb: u32, rm: Rm) -> u64 {
        let x = self.un(a, f); let mask = if bits == 64 { u64::MAX } else { (1 << bits) - 1 };
        let lim = if signed { if x.s { 1u128 << (bits - 1) } else { (1u128 << (bits - 1)) - 1 } } else if x.s { 0 } else { (1u128 << bits) - 1 };
        let (v, inexact) = match x.k {
            K::Quiet | K::Signal => { self.sr |= IOC; return 0; } K::Zero => return 0, K::Inf => (u128::MAX, false),
            _ => if x.exp + fb as i32 > 62 { (u128::MAX, false) } else { whole(x, fb as i32, rm) },
        };
        let v = if v > lim { self.sr |= IOC; lim } else { if inexact { self.sr |= IXC; } v };
        (if x.s { (v as u64).wrapping_neg() } else { v as u64 }) & mask
    }
    pub fn from_int(&mut self, v: u64, bits: u32, signed: bool, fb: u32, f: Fmt) -> u64 {
        let v = if bits == 64 { v } else if signed { v as u32 as i32 as i64 as u64 } else { v as u32 as u64 };
        let s = signed && (v as i64) < 0; let m = if s { v.wrapping_neg() } else { v };
        if m == 0 { return 0; }
        let rm = self.mode(); self.round(s, -(fb as i32), m as u128, f, rm)
    }
    pub fn cvt(&mut self, a: u64, from: Fmt, to: Fmt, rm: Rm) -> u64 {
        let x = self.un(a, from); let sg = if x.s { to.sign() } else { 0 };
        match x.k {
            K::Quiet | K::Signal => {
                if to == H && self.ahp() { self.sr |= IOC; return sg; }
                if x.k == K::Signal { self.sr |= IOC; }
                if self.dn() { return to.nan(); }
                let m = a & ((1 << from.m) - 1); let m = if to.m >= from.m { m << (to.m - from.m) } else { m >> (from.m - to.m) };
                sg | to.nan() | m
            }
            K::Inf => if to == H && self.ahp() { self.sr |= IOC; sg | 0x7fff } else { sg | to.inf() }, K::Zero => sg,
            _ => self.round(x.s, x.exp, x.sig as u128, to, rm),
        }
    }

    /// The estimates, from the tables that the architecture defines.
    pub fn recpe(&mut self, a: u64, f: Fmt) -> u64 {
        let x = self.un(a, f); if let Some(n) = self.nans(&[(a, x)], f) { return n; }
        let sg = if x.s { f.sign() } else { 0 };
        match x.k { K::Inf => return sg, K::Zero => { self.sr |= DZC; return sg | f.inf(); } _ => {} }
        let e = x.exp + 63 + f.bias(); // biased, below 1 if denormal
        if e < -1 { // the answer is too large
            self.sr |= OFC | IXC;
            return sg | match self.mode() { Rm::Even => f.inf(), Rm::Up => if x.s { f.max() } else { f.inf() }, Rm::Down => if x.s { f.inf() } else { f.max() }, _ => f.max() };
        }
        if self.fz() && e >= 2 * f.bias() - 1 { self.sr |= UFC; return sg; }
        let q = (x.sig >> 55) as u32; // 256 to 511
        let est = recip_estimate(q); let re = 2 * f.bias() - 1 - e; let frac = ((est & 0xff) as u64) << (f.m - 8);
        sg | match re { 0 => 1 << (f.m - 1) | frac >> 1, -1 => 1 << (f.m - 2) | frac >> 2, _ => (re as u64) << f.m | frac }
    }
    pub fn rsqrte(&mut self, a: u64, f: Fmt) -> u64 {
        let x = self.un(a, f); if let Some(n) = self.nans(&[(a, x)], f) { return n; }
        match x.k { K::Zero => { self.sr |= DZC; return if x.s { f.sign() } else { 0 } | f.inf(); } _ if x.s => return self.invalid(f), K::Inf => return 0, _ => {} }
        let e = x.exp + 63 + f.bias();
        let q = if e & 1 == 0 { (x.sig >> 55) as u32 } else { (x.sig >> 56) as u32 }; // 256 to 511 for even, 128 to 255 for odd
        let est = root_estimate(q); let re = (3 * f.bias() - 1 - e) >> 1;
        (re as u64) << f.m | ((est & 0xff) as u64) << (f.m - 8)
    }
    pub fn recpx(&mut self, a: u64, f: Fmt) -> u64 {
        let x = self.un(a, f); if let Some(n) = self.nans(&[(a, x)], f) { return n; }
        let e = a & f.inf(); let sg = a & f.sign();
        // a flushed or denormal number has the largest exponent that is not infinite
        sg | if e == 0 { f.inf() - (1 << f.m) } else { !e & f.inf() }
    }
}

/// |x| * 2^fb as an integer, rounded, and whether that lost something. For x.exp + fb <= 62.
fn whole(x: N, fb: i32, rm: Rm) -> (u128, bool) {
    let e = x.exp + fb; if e >= 0 { return ((x.sig as u128) << e, false); }
    let d = (-e) as u32;
    let (v, rest, half) = if d > 64 { (0, 1u128, 2u128) } else { ((x.sig as u128) >> d, x.sig as u128 & ((1u128 << d) - 1), 1u128 << (d - 1)) };
    let up = match rm { Rm::Even => rest > half || (rest == half && v & 1 == 1), Rm::Away => rest >= half, Rm::Up => rest != 0 && !x.s, Rm::Down => rest != 0 && x.s, _ => false };
    (v + up as u128, rest != 0)
}
fn isqrt(v: u128) -> u64 { // v is 2^125 or more
    let mut r = 0u64; for b in (0..64).rev() { let t = r | 1 << b; if t as u128 * t as u128 <= v { r = t; } } r
}
/// a of 256 to 511 stands for 0.5 to 1; gives 256 to 511 for 1 to 2.
pub fn recip_estimate(a: u32) -> u32 { let a = a * 2 + 1; let b = (1 << 19) / a; (b + 1) / 2 }
/// a of 128 to 511 stands for 0.25 to 1.
pub fn root_estimate(a: u32) -> u32 {
    let a = if a < 256 { a * 2 + 1 } else { (a >> 1 << 1) + 1 << 1 };
    let mut b = 512; while a * (b + 1) * (b + 1) < 1 << 28 { b += 1; } (b + 1) / 2
}

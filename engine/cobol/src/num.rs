// SPDX-License-Identifier: MIT
//! Decimal numbers of any length: an integer and a scale. Small ones are an i128, long ones a list of 32-bit limbs.
use std::cmp::Ordering;

#[derive(Clone, Debug)]
pub enum Int {
    S(i128),
    B(bool, Vec<u32>), // negative, magnitude with the lowest limb first; only for what doesn't fit in S
}
use Int::*;

fn mag(v: &Int) -> (bool, Vec<u32>) {
    match v {
        S(x) => {
            let (mut u, mut m) = (x.unsigned_abs(), Vec::with_capacity(4));
            while u > 0 {
                m.push(u as u32);
                u >>= 32;
            }
            (*x < 0, m)
        }
        B(n, m) => (*n, m.clone()),
    }
}
fn norm(neg: bool, mut m: Vec<u32>) -> Int {
    while m.last() == Some(&0) {
        m.pop();
    }
    if m.len() < 4 || (m.len() == 4 && m[3] < 0x8000_0000) {
        let u = m.iter().rev().fold(0u128, |a, &x| a << 32 | x as u128) as i128;
        return S(if neg { -u } else { u });
    }
    B(neg, m)
}
fn cmp_mag(a: &[u32], b: &[u32]) -> Ordering {
    a.len().cmp(&b.len()).then_with(|| a.iter().rev().cmp(b.iter().rev()))
}
fn add_mag(a: &[u32], b: &[u32]) -> Vec<u32> {
    let (a, b) = if a.len() >= b.len() { (a, b) } else { (b, a) };
    let (mut out, mut c) = (Vec::with_capacity(a.len() + 1), 0u64);
    for i in 0..a.len() {
        c += a[i] as u64 + *b.get(i).unwrap_or(&0) as u64;
        out.push(c as u32);
        c >>= 32;
    }
    out.push(c as u32);
    out
}
fn sub_mag(a: &[u32], b: &[u32]) -> Vec<u32> {
    let (mut out, mut c) = (Vec::with_capacity(a.len()), 0i64);
    for i in 0..a.len() {
        c += a[i] as i64 - *b.get(i).unwrap_or(&0) as i64;
        out.push(c as u32);
        c >>= 32;
    }
    out
}
fn mul_mag(a: &[u32], b: &[u32]) -> Vec<u32> {
    let mut out = vec![0u32; a.len() + b.len()];
    for (i, &x) in a.iter().enumerate() {
        let mut c = 0u64;
        for (j, &y) in b.iter().enumerate() {
            c += x as u64 * y as u64 + out[i + j] as u64;
            out[i + j] = c as u32;
            c >>= 32;
        }
        out[i + b.len()] = c as u32;
    }
    out
}
/// Knuth's algorithm D.
fn div_mag(a: &[u32], b: &[u32]) -> (Vec<u32>, Vec<u32>) {
    if cmp_mag(a, b) == Ordering::Less {
        return (vec![], a.to_vec());
    }
    if b.len() == 1 {
        let (mut q, mut r) = (vec![0; a.len()], 0u64);
        for i in (0..a.len()).rev() {
            r = r << 32 | a[i] as u64;
            q[i] = (r / b[0] as u64) as u32;
            r %= b[0] as u64;
        }
        return (q, vec![r as u32]);
    }
    let s = b[b.len() - 1].leading_zeros();
    let shl = |v: &[u32]| {
        let (mut out, mut c) = (Vec::with_capacity(v.len() + 1), 0u64);
        for &x in v {
            c |= (x as u64) << s;
            out.push(c as u32);
            c >>= 32;
        }
        out.push(c as u32);
        out
    };
    let (mut u, mut v) = (shl(a), shl(b));
    v.pop();
    let n = v.len();
    let mut q = vec![0u32; a.len() - n + 1];
    for j in (0..q.len()).rev() {
        let top = (u[j + n] as u64) << 32 | u[j + n - 1] as u64;
        let (mut qh, mut rh) = (top / v[n - 1] as u64, top % v[n - 1] as u64);
        while qh >> 32 != 0 || qh * v[n - 2] as u64 > (rh << 32 | u[j + n - 2] as u64) {
            qh -= 1;
            rh += v[n - 1] as u64;
            if rh >> 32 != 0 {
                break;
            }
        }
        let (mut borrow, mut carry) = (0i64, 0u64);
        for i in 0..n {
            carry += qh * v[i] as u64;
            borrow += u[i + j] as i64 - (carry as u32) as i64;
            u[i + j] = borrow as u32;
            borrow >>= 32;
            carry >>= 32;
        }
        borrow += u[j + n] as i64 - carry as i64;
        u[j + n] = borrow as u32;
        if borrow < 0 {
            qh -= 1;
            let mut c = 0u64;
            for i in 0..n {
                c += u[i + j] as u64 + v[i] as u64;
                u[i + j] = c as u32;
                c >>= 32;
            }
            u[j + n] = (u[j + n] as u64 + c) as u32;
        }
        q[j] = qh as u32;
    }
    u.truncate(n);
    if s > 0 {
        for i in 0..n {
            u[i] = u[i] >> s | if i + 1 < n { u[i + 1] << (32 - s) } else { 0 };
        }
    }
    (q, u)
}

impl Int {
    pub fn is_zero(&self) -> bool {
        matches!(self, S(0))
    }
    pub fn is_neg(&self) -> bool {
        match self {
            S(x) => *x < 0,
            B(n, _) => *n,
        }
    }
    pub fn neg(&self) -> Int {
        match self {
            S(x) => S(-x),
            B(n, m) => norm(!n, m.clone()),
        }
    }
    pub fn abs(&self) -> Int {
        if self.is_neg() { self.neg() } else { self.clone() }
    }
    pub fn add(&self, o: &Int) -> Int {
        if let (S(a), S(b)) = (self, o)
            && let Some(c) = a.checked_add(*b)
            && c != i128::MIN
        {
            return S(c);
        }
        let ((n, a), (k, b)) = (mag(self), mag(o));
        if n == k {
            return norm(n, add_mag(&a, &b));
        }
        match cmp_mag(&a, &b) {
            Ordering::Less => norm(k, sub_mag(&b, &a)),
            _ => norm(n, sub_mag(&a, &b)),
        }
    }
    pub fn sub(&self, o: &Int) -> Int {
        self.add(&o.neg())
    }
    pub fn mul(&self, o: &Int) -> Int {
        if let (S(a), S(b)) = (self, o)
            && let Some(c) = a.checked_mul(*b)
            && c != i128::MIN
        {
            return S(c);
        }
        let ((n, a), (k, b)) = (mag(self), mag(o));
        norm(n != k, mul_mag(&a, &b))
    }
    /// Quotient towards zero, and the remainder with the sign of the dividend.
    pub fn divrem(&self, o: &Int) -> (Int, Int) {
        if let (S(a), S(b)) = (self, o) {
            return (S(a / b), S(a % b));
        }
        let ((n, a), (k, b)) = (mag(self), mag(o));
        let (q, r) = div_mag(&a, &b);
        (norm(n != k, q), norm(n, r))
    }
    pub fn cmp(&self, o: &Int) -> Ordering {
        if let (S(a), S(b)) = (self, o) {
            return a.cmp(b);
        }
        match (self.is_neg(), o.is_neg()) {
            (true, false) => Ordering::Less,
            (false, true) => Ordering::Greater,
            (n, _) => {
                let c = cmp_mag(&mag(self).1, &mag(o).1);
                if n { c.reverse() } else { c }
            }
        }
    }
    pub fn pow10(n: u32) -> Int {
        if n <= 38 {
            return S(10i128.pow(n));
        }
        let half = Int::pow10(n / 2);
        let sq = half.mul(&half);
        if n % 2 == 1 { sq.mul(&S(10)) } else { sq }
    }
    pub fn bits(&self) -> u32 {
        let m = mag(self).1;
        m.last().map_or(0, |x| m.len() as u32 * 32 - x.leading_zeros())
    }
    /// The digits, without a sign.
    pub fn digits(&self) -> String {
        match self {
            S(x) => x.unsigned_abs().to_string(),
            B(..) => {
                let (mut v, p, mut parts) = (self.abs(), Int::pow10(27), vec![]);
                while !v.is_zero() {
                    let (q, r) = v.divrem(&p);
                    parts.push(match r {
                        S(x) => x,
                        _ => 0,
                    });
                    v = q;
                }
                let mut s = parts.pop().unwrap_or(0).to_string();
                for p in parts.iter().rev() {
                    s += &format!("{p:027}");
                }
                s
            }
        }
    }
    pub fn parse(s: &[u8]) -> Int {
        let mut v = S(0);
        for part in s.chunks(27) {
            let x = part.iter().fold(0i128, |a, c| a * 10 + (c & 15) as i128);
            v = if v.is_zero() { S(x) } else { v.mul(&Int::pow10(part.len() as u32)).add(&S(x)) };
        }
        v
    }
    pub fn to_i128(&self) -> Option<i128> {
        match self {
            S(x) => Some(*x),
            _ => None,
        }
    }
    pub fn is_odd(&self) -> bool {
        match self {
            S(x) => x & 1 != 0,
            B(_, m) => m[0] & 1 != 0,
        }
    }
}

/// The value v / 10^scale.
#[derive(Clone, Debug)]
pub struct Dec {
    pub v: Int,
    pub scale: i32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Round {
    Trunc,
    AwayFromZero,
    NearestAway,
    NearestEven,
    NearestToward,
    Up,
    Down,
    Prohibited,
}

impl Dec {
    pub fn int(v: i128) -> Dec {
        Dec { v: S(v), scale: 0 }
    }
    pub fn new(v: i128, scale: i32) -> Dec {
        Dec { v: S(v), scale }
    }
    pub fn is_zero(&self) -> bool {
        self.v.is_zero()
    }
    pub fn is_neg(&self) -> bool {
        self.v.is_neg()
    }
    pub fn neg(&self) -> Dec {
        Dec { v: self.v.neg(), scale: self.scale }
    }
    pub fn abs(&self) -> Dec {
        Dec { v: self.v.abs(), scale: self.scale }
    }
    fn up(&self, scale: i32) -> Int {
        if scale == self.scale { self.v.clone() } else { self.v.mul(&Int::pow10((scale - self.scale) as u32)) }
    }
    pub fn add(&self, o: &Dec) -> Dec {
        let s = self.scale.max(o.scale);
        Dec { v: self.up(s).add(&o.up(s)), scale: s }
    }
    pub fn sub(&self, o: &Dec) -> Dec {
        self.add(&o.neg())
    }
    pub fn mul(&self, o: &Dec) -> Dec {
        Dec { v: self.v.mul(&o.v), scale: self.scale + o.scale }
    }
    /// As GnuCOBOL was seen to divide: 38 more places than the operands' scales give.
    pub fn div(&self, o: &Dec) -> Dec {
        let s = self.scale - o.scale;
        let shift = 38 + if s < 0 { -s } else { 0 };
        Dec { v: self.v.mul(&Int::pow10(shift as u32)).divrem(&o.v).0, scale: s + shift }
    }
    pub fn div_places(&self, o: &Dec, places: i32) -> Dec {
        let shift = places - self.scale + o.scale;
        if shift >= 0 {
            Dec { v: self.v.mul(&Int::pow10(shift as u32)).divrem(&o.v).0, scale: places }
        } else {
            Dec { v: self.v.divrem(&o.v.mul(&Int::pow10(-shift as u32))).0, scale: places }
        }
    }
    pub fn cmp(&self, o: &Dec) -> Ordering {
        if self.scale == o.scale {
            return self.v.cmp(&o.v);
        }
        let s = self.scale.max(o.scale);
        self.up(s).cmp(&o.up(s))
    }
    /// The same value with another scale. The second answer says whether anything was lost.
    pub fn rescale(&self, scale: i32, round: Round) -> (Int, bool) {
        if scale >= self.scale {
            return (self.up(scale), true);
        }
        let p = Int::pow10((self.scale - scale) as u32);
        let (q, r) = self.v.divrem(&p);
        if r.is_zero() {
            return (q, true);
        }
        let neg = self.v.is_neg();
        let half = r.abs().mul(&S(2)).cmp(&p);
        let away = match round {
            Round::Trunc | Round::Prohibited => false,
            Round::AwayFromZero => true,
            Round::NearestAway => half != Ordering::Less,
            Round::NearestToward => half == Ordering::Greater,
            Round::NearestEven => half == Ordering::Greater || half == Ordering::Equal && q.is_odd(),
            Round::Up => !neg,
            Round::Down => neg,
        };
        (if away { q.add(&S(if neg { -1 } else { 1 })) } else { q }, false)
    }
    pub fn trunc(&self) -> Int {
        self.rescale(0, Round::Trunc).0
    }
    pub fn floor(&self) -> Int {
        self.rescale(0, Round::Down).0
    }
    pub fn to_i64(&self) -> i64 {
        self.trunc().to_i128().unwrap_or(0) as i64
    }
    pub fn is_int(&self) -> bool {
        self.scale <= 0 || self.rescale(0, Round::Trunc).1
    }
    /// Without zeros at the end of the fraction.
    pub fn trim(mut self) -> Dec {
        if self.scale < 0 {
            return Dec { v: self.up(0), scale: 0 };
        }
        if self.v.is_zero() {
            return Dec::int(0);
        }
        for step in [32, 8, 4, 2, 1] {
            let p = Int::pow10(step);
            while self.scale >= step as i32 {
                let (q, r) = self.v.divrem(&p);
                if !r.is_zero() {
                    break;
                }
                self.v = q;
                self.scale -= step as i32;
            }
        }
        self
    }
    /// At most n significant digits, the last one rounded.
    pub fn significant(self, n: i32) -> Dec {
        let len = self.v.digits().len() as i32;
        if len <= n {
            return self;
        }
        let scale = self.scale - (len - n);
        Dec { v: self.rescale(scale, Round::NearestAway).0, scale }
    }
    /// The nearest binary number towards zero, which is what GnuCOBOL was seen to store.
    pub fn to_f64(&self) -> f64 {
        if self.v.is_zero() {
            return 0.0;
        }
        let (s, d) = (if self.is_neg() { "-" } else { "" }, self.v.digits());
        let f: f64 = format!("{s}{d}e{}", -self.scale).parse().unwrap_or(0.0);
        if !f.is_finite() || f == 0.0 {
            return f;
        }
        // Rounding may have gone away from zero. Then take the neighbour.
        if Dec::from_f64(f).abs().cmp(&self.abs()) == Ordering::Greater { f64::from_bits(f.to_bits() - 1) } else { f }
    }
    /// Exactly the value of a binary number.
    pub fn from_f64(f: f64) -> Dec {
        if f == 0.0 || !f.is_finite() {
            return Dec::int(0);
        }
        let bits = f.to_bits();
        let e = (bits >> 52 & 0x7ff) as i32;
        let m = (bits & ((1 << 52) - 1)) | if e > 0 { 1 << 52 } else { 0 };
        let mut e = e.max(1) - 1075;
        let mut m = m as i128;
        while m & 1 == 0 && e < 0 {
            m >>= 1;
            e += 1;
        }
        let mut v = S(if f < 0.0 { -m } else { m });
        let base = S(if e < 0 { 5 } else { 2 });
        for _ in 0..e.unsigned_abs() {
            v = v.mul(&base);
        }
        Dec { v, scale: (-e).max(0) }
    }
    /// "-12.34", ".5" for less than one.
    pub fn text(&self) -> String {
        let t = self.clone();
        let (neg, mut d) = (t.is_neg(), if t.scale < 0 { t.up(0).digits() } else { t.v.digits() });
        if t.scale > 0 {
            let s = t.scale as usize;
            if d.len() < s {
                d = "0".repeat(s - d.len()) + &d;
            }
            d.insert(d.len() - s, '.');
        }
        if neg { format!("-{d}") } else { d }
    }
    pub fn parse(s: &str) -> Dec {
        let (neg, s) = match s.as_bytes().first() {
            Some(b'-') => (true, &s[1..]),
            Some(b'+') => (false, &s[1..]),
            _ => (false, s),
        };
        let (m, e) = s.split_once(['E', 'e']).unwrap_or((s, "0"));
        let (a, b) = m.split_once('.').unwrap_or((m, ""));
        let v = Int::parse(format!("{a}{b}").as_bytes());
        Dec { v: if neg { v.neg() } else { v }, scale: b.len() as i32 - e.parse::<i32>().unwrap_or(0) }
    }
}

/// Transcendental functions, to 96 digits: GnuCOBOL shows as many.
pub mod fun {
    use super::*;
    const P: i32 = 130;
    const DIGITS: i32 = 96;
    fn m(a: &Dec, b: &Dec) -> Dec {
        cut(a.mul(b))
    }
    fn cut(a: Dec) -> Dec {
        if a.scale > P { Dec { v: a.rescale(P, Round::Trunc).0, scale: P } } else { a }
    }
    fn d(a: &Dec, b: &Dec) -> Dec {
        a.div_places(b, P)
    }
    fn done(a: Dec) -> Dec {
        a.trim().significant(DIGITS).trim()
    }
    fn tiny(a: &Dec) -> bool {
        a.rescale(P - 2, Round::Trunc).0.is_zero()
    }
    fn exp_raw(x: &Dec) -> Dec {
        // x = 2^k * r with a small r: a series for r, then squares.
        let mut k = 0;
        let mut r = Dec { v: x.v.clone(), scale: x.scale };
        while r.abs().cmp(&Dec::new(1, 2)) == Ordering::Greater {
            r = Dec { v: r.v.mul(&S(5)), scale: r.scale + 1 };
            k += 1;
        }
        let r = Dec { v: r.rescale(P + 20, Round::Trunc).0, scale: P + 20 };
        let (mut sum, mut term, mut n) = (Dec::int(1), Dec::int(1), 1);
        loop {
            term = Dec { v: term.mul(&r).rescale(P + 20, Round::Trunc).0, scale: P + 20 };
            term.v = term.v.divrem(&S(n)).0;
            if term.is_zero() {
                break;
            }
            sum = sum.add(&term);
            n += 1;
        }
        for _ in 0..k {
            sum = Dec { v: sum.mul(&sum).rescale(P + 20, Round::Trunc).0, scale: P + 20 };
        }
        sum
    }
    pub fn exp(x: &Dec) -> Dec {
        if x.is_neg() && !x.is_zero() {
            let e = exp_raw(&x.abs());
            return done(Dec::int(1).div_places(&e, P + 60));
        }
        done(exp_raw(x))
    }
    fn ln_raw(x: &Dec) -> Dec {
        // Newton's method on exp, from the binary logarithm.
        let digits = x.v.digits().len() as i32 - x.scale;
        let near = Dec { v: x.v.clone(), scale: x.scale + digits }; // 0.1 to 1
        let ten = ln_small(&Dec::int(10));
        ln_small(&near).add(&ten.mul(&Dec::int(digits as i128)))
    }
    fn ln_small(x: &Dec) -> Dec {
        let mut y = Dec::from_f64(x.to_f64().ln());
        y = Dec { v: y.rescale(20, Round::Trunc).0, scale: 20 };
        for _ in 0..4 {
            let e = if y.is_neg() { Dec::int(1).div_places(&exp_raw(&y.abs()), P + 20) } else { exp_raw(&y) };
            // Halley: y += 2 (x - e) / (x + e)
            y = cut(y.add(&d(&x.sub(&e).mul(&Dec::int(2)), &x.add(&e))));
        }
        y
    }
    pub fn ln(x: &Dec) -> Dec {
        if x.cmp(&Dec::int(1)) == Ordering::Equal {
            return Dec::int(0);
        }
        done(ln_raw(x))
    }
    pub fn log10(x: &Dec) -> Dec {
        let t = x.clone().trim();
        let s = t.v.digits();
        if s.trim_end_matches('0') == "1" {
            return Dec::int(s.len() as i128 - 1 - t.scale as i128);
        }
        done(d(&ln_raw(x), &ln_small(&Dec::int(10))))
    }
    pub fn sqrt(x: &Dec) -> Dec {
        if x.is_zero() {
            return Dec::int(0);
        }
        // An integer root of x * 10^(2P)
        let n = x.rescale(2 * P, Round::Trunc).0;
        let mut r = Int::pow10((n.digits().len() as u32).div_ceil(2));
        loop {
            let t = r.add(&n.divrem(&r).0).divrem(&S(2)).0;
            if t.cmp(&r) != Ordering::Less {
                break;
            }
            r = t;
        }
        done(Dec { v: r, scale: P })
    }
    fn atan_raw(x: &Dec) -> Dec {
        // atan x = 2 atan (x / (1 + sqrt(1 + x^2))), until x is small
        let (mut x, mut k) = (cut(x.clone()), 0);
        while x.abs().cmp(&Dec::new(1, 2)) == Ordering::Greater {
            let q = Dec::int(1).add(&m(&x, &x));
            x = d(&x, &Dec::int(1).add(&sqrt_raw(&q)));
            k += 1;
        }
        let (x2, mut t, mut sum, mut n) = (m(&x, &x), x.clone(), x.clone(), 3);
        loop {
            t = m(&t, &x2).neg();
            if tiny(&t) {
                break;
            }
            sum = sum.add(&d(&t, &Dec::int(n)));
            n += 2;
        }
        for _ in 0..k {
            sum = sum.add(&sum);
        }
        sum
    }
    fn sqrt_raw(x: &Dec) -> Dec {
        let n = x.rescale(2 * P, Round::Trunc).0;
        let mut r = Int::pow10((n.digits().len() as u32).div_ceil(2));
        loop {
            let t = r.add(&n.divrem(&r).0).divrem(&S(2)).0;
            if t.cmp(&r) != Ordering::Less {
                return Dec { v: r, scale: P };
            }
            r = t;
        }
    }
    fn pi_raw() -> Dec {
        // Machin: 16 atan 1/5 - 4 atan 1/239
        let a = |n: i128| {
            let (mut t, mut sum, mut k) = (Dec::int(1).div_places(&Dec::int(n), P + 10), Dec::int(0), 1);
            while !t.is_zero() {
                let s = Dec { v: t.v.divrem(&S(k)).0, scale: t.scale };
                sum = if k % 4 == 1 { sum.add(&s) } else { sum.sub(&s) };
                t.v = t.v.divrem(&S(n * n)).0;
                k += 2;
            }
            sum
        };
        a(5).mul(&Dec::int(16)).sub(&a(239).mul(&Dec::int(4)))
    }
    pub fn pi() -> Dec {
        done(pi_raw())
    }
    fn sin_raw(x: &Dec) -> Dec {
        let two_pi = pi_raw().mul(&Dec::int(2));
        let turns = Dec { v: x.div_places(&two_pi, 0).v, scale: 0 };
        let mut x = cut(x.sub(&two_pi.mul(&turns)));
        let mut k = 0;
        // sin 3x = 3 sin x - 4 sin^3 x
        while x.abs().cmp(&Dec::new(5, 2)) == Ordering::Greater {
            x = d(&x, &Dec::int(3));
            k += 1;
        }
        let (x2, mut t, mut s, mut n) = (m(&x, &x), x.clone(), x.clone(), 2);
        loop {
            t = m(&t, &x2).neg();
            t.v = t.v.divrem(&S(n * (n + 1))).0;
            if tiny(&t) {
                break;
            }
            s = s.add(&t);
            n += 2;
        }
        for _ in 0..k {
            s = s.mul(&Dec::int(3)).sub(&m(&m(&s, &s), &s).mul(&Dec::int(4)));
        }
        s
    }
    fn clean(a: Dec) -> Dec {
        // What the steps lose shows after about 120 places
        done(Dec { v: a.rescale(P - 12, Round::NearestAway).0, scale: P - 12 })
    }
    pub fn sin(x: &Dec) -> Dec {
        clean(sin_raw(x))
    }
    fn cos_raw(x: &Dec) -> Dec {
        sin_raw(&x.add(&Dec { v: pi_raw().v, scale: pi_raw().scale }.div_places(&Dec::int(2), P)))
    }
    pub fn cos(x: &Dec) -> Dec {
        clean(cos_raw(x))
    }
    pub fn tan(x: &Dec) -> Dec {
        clean(d(&sin_raw(x), &cos_raw(x)))
    }
    pub fn atan(x: &Dec) -> Dec {
        clean(atan_raw(x))
    }
    fn asin_raw(x: &Dec) -> Dec {
        let one = Dec::int(1);
        if x.abs().cmp(&one) == Ordering::Equal {
            let h = pi_raw().div_places(&Dec::int(2), P);
            return if x.is_neg() { h.neg() } else { h };
        }
        atan_raw(&d(x, &sqrt_raw(&one.sub(&m(x, x)))))
    }
    pub fn asin(x: &Dec) -> Dec {
        clean(asin_raw(x))
    }
    pub fn acos(x: &Dec) -> Dec {
        clean(pi_raw().div_places(&Dec::int(2), P).sub(&asin_raw(x)))
    }
    pub fn pow(a: &Dec, b: &Dec) -> Option<Dec> {
        if a.is_zero() {
            return if b.is_neg() { None } else { Some(Dec::int(b.is_zero() as i128)) }; // GnuCOBOL gives 1 for 0 ** 0
        }
        if b.is_int() {
            let n = b.trunc().to_i128()?;
            if n.unsigned_abs() > 100_000 {
                return None;
            }
            let (mut r, mut p, mut k) = (Dec::int(1), a.clone().trim(), n.unsigned_abs());
            while k > 0 {
                if k & 1 == 1 {
                    r = r.mul(&p);
                }
                k >>= 1;
                if k > 0 {
                    p = p.mul(&p);
                }
            }
            return Some(if n < 0 { Dec::int(1).div(&r) } else { r });
        }
        if a.is_neg() {
            return None;
        }
        if b.cmp(&Dec::new(5, 1)) == Ordering::Equal {
            return Some(sqrt(a));
        }
        let e = cut(ln_raw(a).mul(b));
        Some(clean(if e.is_neg() { Dec::int(1).div_places(&exp_raw(&e.abs()), P + 20) } else { exp_raw(&e) }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn long_division() {
        // q * b + r must give back a, on numbers that reach every branch of the division.
        let mut x = 0x9e37_79b9_7f4a_7c15u64;
        let mut limbs = |n: usize| {
            (0..n)
                .map(|_| {
                    x ^= x << 13;
                    x ^= x >> 7;
                    x ^= x << 17;
                    match x % 5 {
                        0 => 0,
                        1 => u32::MAX,
                        2 => 0x8000_0000,
                        _ => (x >> 16) as u32,
                    }
                })
                .collect::<Vec<_>>()
        };
        for i in 0..200_000 {
            let (a, b) = (norm(i % 2 == 0, limbs(1 + i % 11)), norm(i % 3 == 0, limbs(1 + i % 7)));
            if b.is_zero() {
                continue;
            }
            let (q, r) = a.divrem(&b);
            assert!(r.abs().cmp(&b.abs()) == Ordering::Less);
            assert!(q.mul(&b).add(&r).cmp(&a) == Ordering::Equal, "{a:?} / {b:?}");
        }
    }
    #[test]
    fn functions() {
        assert!(fun::sqrt(&Dec::int(2)).text().starts_with("1.4142135623730950488016887242096980785696718753769480731766797379907324784621070388503875343276"));
        assert_eq!(fun::exp(&Dec::int(1)).text(), "2.71828182845904523536028747135266249775724709369995957496696762772407663035354759457138217852517");
        assert_eq!(fun::ln(&Dec::int(10)).text(), "2.3025850929940456840179914546843642076011014886287729760333279009675726096773524802359972050896");
        assert_eq!(fun::sin(&Dec::int(1)).text(), ".841470984807896506652502321630298999622563060798371065672751709991910404391239668948639743543053");
        assert_eq!(fun::tan(&Dec::int(1)).text(), "1.55740772465490223050697480745836017308725077238152003838394660569886139715172728955509996520224");
        assert_eq!(fun::acos(&Dec::new(5, 1)).text(), "1.04719755119659774615421446109316762806572313312503527365831486410260546876206966620934494178071");
        assert_eq!(fun::pow(&Dec::new(15, 1), &Dec::new(25, 1)).unwrap().text(), "2.75567596063107536047194458404412781596169091573875389448677913815733042463947940485734186224272");
        assert_eq!(Dec::parse("0.1").to_f64(), 0.09999999999999999);
    }
}

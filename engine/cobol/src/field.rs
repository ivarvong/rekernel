// SPDX-License-Identifier: MIT
//! What a field is, and how its bytes become numbers, text and other fields.
use crate::num::{Dec, Int, Round};
use std::cmp::Ordering;
use std::rc::Rc;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Group,
    Alnum,
    Alpha,
    AlnumEd,
    Num,
    NumEd,
    Packed,
    Bin,
    /// COMP-5, COMP-X and BINARY-LONG and its like: all bits count
    Native,
    F32,
    F64,
    Index,
    Pointer,
}

#[derive(Clone, Debug)]
pub struct Attr {
    pub kind: Kind,
    pub size: usize,
    pub digits: i32,
    pub scale: i32,
    pub signed: bool,
    pub lead: bool,
    pub sep: bool,
    pub just: bool,
    pub bwz: bool,
    pub big_endian: bool,
    pub pic: Option<Rc<Pic>>,
}

impl Attr {
    pub fn text(size: usize) -> Attr {
        Attr { kind: Kind::Alnum, size, digits: 0, scale: 0, signed: false, lead: false, sep: false, just: false, bwz: false, big_endian: false, pic: None }
    }
    pub fn num(digits: i32, scale: i32, signed: bool) -> Attr {
        Attr { kind: Kind::Num, digits, scale, signed, ..Attr::text(digits as usize) }
    }
    pub fn index() -> Attr {
        Attr { kind: Kind::Index, digits: 9, signed: true, ..Attr::text(4) }
    }
    pub fn is_num(&self) -> bool {
        matches!(self.kind, Kind::Num | Kind::Packed | Kind::Bin | Kind::Native | Kind::F32 | Kind::F64 | Kind::Index)
    }
    pub fn is_float(&self) -> bool {
        matches!(self.kind, Kind::F32 | Kind::F64)
    }
}

// ---------------------------------------------------------------- pictures

#[derive(Clone, Debug)]
pub struct Pic {
    pub syms: Vec<u8>, // repeated; C and D stand for CR and DB
    pub kind: Kind,
    pub digits: i32,
    pub scale: i32,
    pub signed: bool,
    pub size: usize,
    pub currency: u8,
    pub point: u8,
    pub float: u8, // the floating symbol, or 0
}

impl Pic {
    pub fn parse(text: &str, currency: u8, comma: bool) -> Result<Pic, String> {
        let bad = |why: &str| Err(format!("PICTURE {text}: {why}"));
        let t = text.as_bytes();
        let (point, sep) = if comma { (b',', b'.') } else { (b'.', b',') };
        let mut syms: Vec<u8> = vec![];
        let mut i = 0;
        while i < t.len() {
            let mut c = t[i].to_ascii_uppercase();
            if t[i] == currency {
                c = currency;
            }
            i += 1;
            if (c == b'C' || c == b'D') && c != currency {
                let other = if c == b'C' { b'R' } else { b'B' };
                if t.get(i).map(|x| x.to_ascii_uppercase()) != Some(other) {
                    return bad("C and D stand only in CR and DB");
                }
                i += 1;
            }
            let mut n = 1;
            if t.get(i) == Some(&b'(') {
                let Some(e) = t[i..].iter().position(|&x| x == b')') else { return bad("no closing parenthesis") };
                let Ok(k) = std::str::from_utf8(&t[i + 1..i + e]).unwrap_or("").trim().parse::<usize>() else { return bad("no number in parentheses") };
                if k == 0 {
                    return bad("a count of 0");
                }
                n = k;
                i += e + 1;
            }
            if n > 100_000_000 {
                return bad("too long");
            }
            if !(b"9XAZ*+-PVSCDB0/".contains(&c) || c == currency || c == point || c == sep) {
                return bad("a symbol that pictures don't have");
            }
            if n > 1 && matches!(c, b'V' | b'S' | b'C' | b'D') || n > 1 && c == point {
                return bad("a symbol that can't repeat");
            }
            syms.extend(std::iter::repeat_n(c, n));
        }
        if syms.is_empty() {
            return bad("empty");
        }
        let count = |c: u8| syms.iter().filter(|&&x| x == c).count();
        if count(b'V') + count(point) > 1 {
            return bad("two decimal points");
        }
        if count(b'S') > 1 || count(b'S') == 1 && syms[0] != b'S' {
            return bad("S stands only at the front, once");
        }
        if count(b'C') + count(b'D') > 1 {
            return bad("two signs");
        }
        let text_syms = syms.iter().any(|c| matches!(c, b'X' | b'A'));
        let edits = syms.iter().any(|&c| !matches!(c, b'9' | b'V' | b'S' | b'P' | b'X' | b'A'));
        if text_syms && syms.iter().any(|&c| !matches!(c, b'X' | b'A' | b'9' | b'B' | b'0' | b'/')) {
            return bad("text and numbers mixed");
        }
        if count(b'Z') > 0 && count(b'*') > 0 {
            return bad("Z and * together");
        }
        let (plus, minus, cur) = (count(b'+'), count(b'-'), count(currency));
        if plus > 0 && minus > 0 || (plus + minus > 0 && count(b'C') + count(b'D') + count(b'S') > 0) {
            return bad("two signs");
        }
        let float = if plus > 1 {
            b'+'
        } else if minus > 1 {
            b'-'
        } else if cur > 1 {
            currency
        } else {
            0
        };
        // Digits, and where the point is
        let (mut digits, mut after, mut seen, mut p_front, mut p_back, mut first_float) = (0, 0, false, 0, 0, true);
        for (k, &c) in syms.iter().enumerate() {
            let is_digit = match c {
                b'9' | b'Z' | b'*' => true,
                // Of the currency signs, those that stand alone before the first pair don't count, as in GnuCOBOL
                _ if c == float && c == currency && first_float => {
                    first_float = syms.get(k + 1) != Some(&c);
                    false
                }
                _ if c == float => !std::mem::take(&mut first_float),
                _ => false,
            };
            if is_digit {
                digits += 1;
                after += seen as i32;
            } else if c == b'V' || c == point {
                seen = true;
            } else if c == b'P' {
                if digits == 0 { p_front += 1 } else { p_back += 1 }
            }
        }
        let scale = if p_front > 0 { p_front + digits } else if p_back > 0 && !seen { -p_back } else { after + if seen { p_back } else { 0 } };
        let kind = if text_syms {
            if edits {
                Kind::AlnumEd
            } else if syms.iter().all(|&c| c == b'A') {
                Kind::Alpha
            } else {
                Kind::Alnum
            }
        } else if edits {
            Kind::NumEd
        } else {
            Kind::Num
        };
        if !text_syms && digits == 0 && float == 0 {
            return bad("no place for a digit");
        }
        if kind == Kind::Num && digits > 38 {
            return bad("more than 38 digits");
        }
        // The last picture symbol can't be the point or a comma: they would end the sentence.
        let size = syms.iter().map(|&c| if c == b'C' || c == b'D' { 2 } else { !matches!(c, b'V' | b'S' | b'P') as usize }).sum();
        // Z after 9 makes no sense
        if let Some(n) = syms.iter().position(|&c| c == b'9')
            && syms[n..].iter().any(|&c| matches!(c, b'Z' | b'*') || c == float && float != 0)
            && kind == Kind::NumEd
        {
            return bad("a suppressed place after a 9");
        }
        Ok(Pic { signed: syms[0] == b'S' || plus + minus + count(b'C') + count(b'D') > 0, syms, kind, digits, scale, size, currency, point, float })
    }

    /// Text into an alphanumeric-edited field.
    pub fn edit_text(&self, src: &[u8], out: &mut Vec<u8>) {
        let mut s = src.iter();
        for &c in &self.syms {
            out.push(match c {
                b'B' => b' ',
                b'0' | b'/' => c,
                _ => *s.next().unwrap_or(&b' '),
            });
        }
    }

    /// A number into a numeric-edited field. Places for a sign use up a digit too, as in GnuCOBOL.
    pub fn edit(&self, v: &Dec, bwz: bool) -> Vec<u8> {
        let digits = v.v.digits().into_bytes();
        // The digit that stands for 10 to the power p
        let digit = |p: i32| {
            let at = digits.len() as i32 - 1 - (p + v.scale);
            if at >= 0 && (at as usize) < digits.len() { digits[at as usize] } else { b'0' }
        };
        let star = self.syms.contains(&b'*');
        let fill = if star { b'*' } else { b' ' };
        let last = self.syms.len() - 1;
        let floating = |c: u8| self.float != 0 && c == self.float;
        let uses = |c: u8| matches!(c, b'9' | b'Z' | b'*' | b'+' | b'-') || c == self.currency;
        let trailing = |k: usize, c: u8| k == last && k > 0 && matches!(c, b'+' | b'-') && !floating(c);
        let mut p = if self.scale > 0 && self.syms.iter().take_while(|&&c| !uses(c)).any(|&c| c == b'P') {
            self.digits - self.scale
        } else {
            let whole = self.syms.iter().enumerate().take_while(|x| *x.1 != b'V' && *x.1 != self.point);
            whole.filter(|&(k, &c)| (uses(c) || c == b'P') && !trailing(k, c)).count() as i32
        };
        let mut next = || {
            p -= 1;
            digit(p)
        };
        let mut out: Vec<u8> = Vec::with_capacity(self.size);
        let (mut suppress, mut started, mut after_point, mut zero) = (true, false, false, true);
        let mut sign_at: Option<(usize, u8)> = None;
        let mut money_at: Option<usize> = None;
        let mut credit: Option<usize> = None;
        for (k, &c) in self.syms.iter().enumerate() {
            match c {
                b'9' => {
                    let x = next();
                    zero &= x == b'0';
                    out.push(x);
                    suppress = false;
                }
                b'Z' | b'*' => {
                    let x = next();
                    started = true;
                    zero &= x == b'0';
                    if x != b'0' || after_point {
                        suppress = false;
                    }
                    out.push(if suppress { fill } else { x });
                }
                b'V' => {
                    after_point = true;
                    suppress = false;
                }
                b'P' | b'S' => {}
                b'C' | b'D' => {
                    credit = Some(out.len());
                    out.extend(b"  ");
                }
                b'+' | b'-' => {
                    let x = next();
                    if x != b'0' {
                        zero = false;
                        suppress = false;
                    }
                    if trailing(k, c) || k == 0 || suppress {
                        sign_at = Some((out.len(), c));
                        out.push(fill);
                    } else {
                        out.push(x);
                    }
                    started |= floating(c);
                }
                _ if floating(c) => {
                    let x = next();
                    if x != b'0' {
                        zero = false;
                        suppress = false;
                    }
                    if k == 0 || suppress {
                        money_at = Some(out.len());
                        out.push(fill);
                    } else {
                        out.push(x);
                    }
                    started = true;
                }
                _ if c == self.point => {
                    after_point = true;
                    suppress = false;
                    out.push(c);
                }
                _ if c == self.currency => {
                    if next() != b'0' {
                        zero = false;
                        suppress = false;
                    }
                    out.push(c)
                }
                b'0' | b'/' => out.push(c),
                _ if suppress && started => {
                    if self.float == self.currency && money_at.is_some() {
                        money_at = Some(out.len());
                    } else if self.float != 0
                        && let Some(s) = &mut sign_at
                    {
                        s.0 = out.len();
                    }
                    out.push(fill);
                }
                b'B' => out.push(b' '),
                c => out.push(c),
            }
        }
        if zero && bwz {
            return vec![b' '; self.size];
        }
        let neg = v.is_neg() && !zero;
        if zero && !self.syms.contains(&b'9') {
            if !star {
                return vec![b' '; self.size];
            }
            return out.iter().map(|&c| if c == self.point { c } else { b'*' }).collect();
        }
        if let Some((at, c)) = sign_at {
            // Directly before a currency sign it stands as it is written
            let money = self.syms.get(1) == Some(&self.currency) && at == 0 && (self.float != self.currency || money_at.is_some());
            out[at] = match c {
                _ if money => c,
                b'+' if neg => b'-',
                b'-' if !neg => b' ',
                c => c,
            };
        }
        if let Some(at) = money_at {
            out[at] = self.currency;
        }
        if neg && let Some(at) = credit {
            out[at..at + 2].copy_from_slice(if self.syms.contains(&b'C') { b"CR" } else { b"DB" });
        }
        out
    }

    /// The number that an edited field shows.
    pub fn unedit(&self, s: &[u8]) -> Dec {
        let (mut v, mut scale, mut point, mut neg) = (Vec::new(), 0, false, false);
        for &c in s {
            match c {
                b'0'..=b'9' => {
                    v.push(c);
                    scale += point as i32;
                }
                b'-' => neg = true,
                b'C' | b'D' if c != self.currency => neg = true,
                _ if c == self.point => point = true,
                _ => {}
            }
        }
        let i = Int::parse(&v);
        Dec { v: if neg { i.neg() } else { i }, scale: if point { scale } else { self.scale.max(0) } }
    }
}

// ---------------------------------------------------------------- numbers in fields

fn raw_binary(a: &Attr, b: &[u8]) -> i128 {
    let mut u: u128 = 0;
    if a.big_endian {
        for &x in b {
            u = u << 8 | x as u128;
        }
    } else {
        for &x in b.iter().rev() {
            u = u << 8 | x as u128;
        }
    }
    let bits = b.len() * 8;
    if a.signed && bits < 128 && u >> (bits - 1) & 1 == 1 { u as i128 - (1i128 << bits) } else { u as i128 }
}

pub fn overpunched(c: u8) -> (u8, bool) {
    match c {
        b'0'..=b'9' => (c & 15, false),
        b'p'..=b'y' => (c - b'p', true),
        _ => (c & 15, false),
    }
}

pub fn decode(a: &Attr, b: &[u8]) -> Dec {
    match a.kind {
        Kind::Num => {
            let (mut neg, mut body) = (false, b);
            let mut end = None;
            if a.signed && a.sep {
                let (s, r) = if a.lead { (b[0], &b[1..]) } else { (b[b.len() - 1], &b[..b.len() - 1]) };
                neg = s == b'-';
                body = r;
            } else if a.signed && !b.is_empty() {
                let at = if a.lead { 0 } else { b.len() - 1 };
                let (d, n) = overpunched(b[at]);
                neg = n;
                end = Some((at, d));
            }
            let v = if body.len() <= 38 {
                let mut v = 0i128;
                for (i, &c) in body.iter().enumerate() {
                    let d = match end {
                        Some((at, d)) if at == i => d,
                        _ => c & 15,
                    };
                    v = v.wrapping_mul(10).wrapping_add(d as i128);
                }
                Int::S(if neg { v.wrapping_neg() } else { v })
            } else {
                let mut t = body.to_vec();
                if let Some((at, d)) = end {
                    t[at] = d;
                }
                let v = Int::parse(&t);
                if neg { v.neg() } else { v }
            };
            Dec { v, scale: a.scale }
        }
        Kind::Packed => {
            let mut v = 0i128;
            let n = b.len();
            for (i, &x) in b.iter().enumerate() {
                v = v.wrapping_mul(10).wrapping_add((x >> 4) as i128);
                if i + 1 < n {
                    v = v.wrapping_mul(10).wrapping_add((x & 15) as i128);
                }
            }
            if n > 0 && b[n - 1] & 15 == 0x0d {
                v = -v;
            }
            Dec { v: Int::S(v), scale: a.scale }
        }
        Kind::Bin | Kind::Native | Kind::Index | Kind::Pointer => Dec { v: Int::S(raw_binary(a, b)), scale: a.scale },
        Kind::F32 => Dec::from_f64(f32::from_le_bytes(b[..4].try_into().unwrap()) as f64),
        Kind::F64 => Dec::from_f64(f64::from_le_bytes(b[..8].try_into().unwrap())),
        Kind::NumEd => a.pic.as_ref().unwrap().unedit(b),
        _ => text_value(b, 0).unwrap_or(Dec::int(0)),
    }
}

/// The number in a text, as MOVE sees it: a sign, digits, one point; spaces and commas between them don't count.
/// None if there is something else.
pub fn text_value(b: &[u8], _scale: i32) -> Option<Dec> {
    let (mut v, mut scale, mut point) = (Vec::with_capacity(b.len()), 0, false);
    let from = b.iter().position(|&c| c != b' ').unwrap_or(b.len());
    let neg = b.get(from) == Some(&b'-');
    for &c in &b[from + (neg || b.get(from) == Some(&b'+')) as usize..] {
        match c {
            b'0'..=b'9' => {
                v.push(c);
                scale += point as i32;
            }
            b' ' | b',' => {}
            b'.' if !point => point = true,
            _ => return None,
        }
    }
    let i = Int::parse(&v);
    Some(Dec { v: if neg { i.neg() } else { i }, scale })
}
/// A text to a DISPLAY number. What follows the last digit that has a place isn't looked at.
fn text_to_num(da: &Attr, s: &[u8], d: &mut [u8]) {
    let size = d.len() - da.sep as usize;
    let from = s.iter().position(|&c| c != b' ').unwrap_or(s.len());
    let neg = s.get(from) == Some(&b'-');
    let s = &s[from + (neg || s.get(from) == Some(&b'+')) as usize..];
    let count = s.iter().take_while(|&&c| c != b'.').filter(|c| c.is_ascii_digit()).count();
    let whole = (size as i32 - da.scale).max(0) as usize;
    let mut out = vec![b'0'; size];
    let (mut at, mut skip, mut point) = (whole.saturating_sub(count), count.saturating_sub(whole), false);
    for &c in s {
        if at >= size {
            break;
        }
        match c {
            b'0'..=b'9' if skip > 0 => skip -= 1,
            b'0'..=b'9' => {
                out[at] = c;
                at += 1;
            }
            b' ' | b',' => {}
            b'.' if !point => point = true,
            _ => {
                out.fill(b'0');
                break;
            }
        }
    }
    let v = Int::parse(&out);
    put_digits(da, &if neg && da.signed { v.neg() } else { v }, d);
    if neg && da.sep && da.signed {
        d[if da.lead { 0 } else { size }] = b'-';
    }
}

fn put_digits(a: &Attr, v: &Int, out: &mut [u8]) {
    let neg = v.is_neg();
    let (sign_at, body) = if a.signed && a.sep {
        if a.lead { (Some(0), 1..out.len()) } else { (Some(out.len() - 1), 0..out.len() - 1) }
    } else {
        (None, 0..out.len())
    };
    let body_len = body.len();
    if let Int::S(x) = v {
        let mut u = x.unsigned_abs();
        let t = &mut out[body.clone()];
        for i in (0..body_len).rev() {
            if u < u64::MAX as u128 {
                let mut w = u as u64;
                for j in (0..=i).rev() {
                    t[j] = b'0' + (w % 10) as u8;
                    w /= 10;
                }
                break;
            }
            t[i] = b'0' + (u % 10) as u8;
            u /= 10;
        }
    } else {
        let d = v.digits();
        let d = d.as_bytes();
        for i in 0..body_len {
            out[body.end - 1 - i] = if i < d.len() { d[d.len() - 1 - i] } else { b'0' };
        }
    }
    if let Some(at) = sign_at {
        out[at] = if neg { b'-' } else { b'+' };
    } else if a.signed && neg && body_len > 0 {
        let at = if a.lead { 0 } else { body_len - 1 };
        out[at] += 0x40;
    }
}

/// Store an integer that has the scale of the field and fits it.
fn put(a: &Attr, v: &Int, out: &mut [u8]) {
    match a.kind {
        Kind::Num => put_digits(a, v, out),
        Kind::Packed => {
            let mut u = v.to_i128().unwrap_or(0).unsigned_abs();
            let n = out.len();
            let sign = if !a.signed { 0x0f } else if v.is_neg() { 0x0d } else { 0x0c };
            for i in (0..n).rev() {
                let lo = if i == n - 1 {
                    sign
                } else {
                    let d = (u % 10) as u8;
                    u /= 10;
                    d
                };
                out[i] = ((u % 10) as u8) << 4 | lo;
                u /= 10;
            }
        }
        _ => {
            let x = v.to_i128().unwrap_or(0) as u128;
            let n = out.len();
            for i in 0..n {
                out[if a.big_endian { n - 1 - i } else { i }] = (x >> (8 * i)) as u8;
            }
        }
    }
}

/// Store a number. False, and nothing stored, if `strict` and it is too large for the field.
pub fn encode(a: &Attr, d: &Dec, round: Round, strict: bool, out: &mut [u8]) -> bool {
    match a.kind {
        Kind::F32 => {
            let f = d.to_f64() as f32;
            out[..4].copy_from_slice(&f.to_le_bytes());
            return true;
        }
        Kind::F64 => {
            out[..8].copy_from_slice(&d.to_f64().to_le_bytes());
            return true;
        }
        _ => {}
    }
    let (mut v, exact) = d.rescale(a.scale, round);
    if round == Round::Prohibited && !exact {
        return false;
    }
    if !a.signed && a.kind != Kind::NumEd && v.is_neg() {
        v = v.abs();
    }
    if matches!(a.kind, Kind::Native | Kind::Index | Kind::Pointer) {
        let bits = a.size as u32 * 8;
        let (lo, hi) = if a.signed { (-(1i128 << (bits - 1)), (1i128 << (bits - 1)) - 1) } else { (0, if bits >= 127 { i128::MAX } else { (1i128 << bits) - 1 }) };
        let fits = v.to_i128().is_some_and(|x| x >= lo && x <= hi);
        if !fits && strict {
            return false;
        }
        put(a, &v, out);
        return true;
    }
    let limit = Int::pow10(a.digits as u32);
    if v.abs().cmp(&limit) != Ordering::Less {
        if strict {
            return false;
        }
        v = v.divrem(&limit).1;
    }
    if a.kind == Kind::NumEd {
        let t = a.pic.as_ref().unwrap().edit(&Dec { v, scale: a.scale }, a.bwz);
        out.copy_from_slice(&t);
    } else {
        put(a, &v, out);
    }
    true
}

// ---------------------------------------------------------------- MOVE

pub fn put_text(src: &[u8], just: bool, out: &mut [u8]) {
    let (n, k) = (src.len(), out.len());
    if just {
        if n >= k {
            out.copy_from_slice(&src[n - k..]);
        } else {
            out[..k - n].fill(b' ');
            out[k - n..].copy_from_slice(src);
        }
    } else if n >= k {
        out.copy_from_slice(&src[..k]);
    } else {
        out[..n].copy_from_slice(src);
        out[n..].fill(b' ');
    }
}

/// The digits of a number as text, without sign and point.
pub fn digits_of(a: &Attr, b: &[u8]) -> Vec<u8> {
    match a.kind {
        Kind::Num => {
            let mut t = b.to_vec();
            if a.signed && a.sep {
                if a.lead { t.remove(0); } else { t.pop(); }
            } else if a.signed && !t.is_empty() {
                let at = if a.lead { 0 } else { t.len() - 1 };
                if let (d, true) = overpunched(t[at]) {
                    t[at] = d + b'0';
                }
            }
            if a.scale < 0 {
                t.extend(std::iter::repeat_n(b'0', -a.scale as usize));
            }
            t
        }
        Kind::F32 | Kind::F64 => display(a, b),
        _ => {
            let n = a.digits as usize;
            let d = decode(a, b).v.digits();
            let mut t = vec![b'0'; n.saturating_sub(d.len())];
            t.extend(d.bytes().skip(d.len().saturating_sub(n)));
            if a.scale < 0 {
                t.extend(std::iter::repeat_n(b'0', -a.scale as usize));
            }
            t
        }
    }
}

fn shown_digits(a: &Attr) -> usize {
    match a.kind {
        Kind::Native if !a.big_endian => match (a.size, a.signed) {
            (1, _) => 3,
            (2, _) => 5,
            (4, _) => 10,
            (8, _) => 20,
            _ => 38,
        },
        _ => a.digits as usize,
    }
}

pub fn mov(sa: &Attr, s: &[u8], da: &Attr, d: &mut [u8]) {
    if d.is_empty() {
        return;
    }
    if da.kind == Kind::Group || sa.kind == Kind::Group {
        return put_text(s, da.just && da.kind != Kind::Group, d);
    }
    let from_num = sa.is_num();
    match da.kind {
        Kind::Alnum | Kind::Alpha => {
            if from_num {
                put_text(&digits_of(sa, s), da.just, d)
            } else {
                put_text(s, da.just, d)
            }
        }
        Kind::AlnumEd => {
            let t = if from_num { digits_of(sa, s) } else { s.to_vec() };
            let mut out = Vec::with_capacity(d.len());
            da.pic.as_ref().unwrap().edit_text(&t, &mut out);
            d.copy_from_slice(&out);
        }
        Kind::Pointer if sa.kind == Kind::Pointer => d.copy_from_slice(s),
        _ => {
            if da.kind == Kind::NumEd && !sa.is_float() {
                let v = if from_num || sa.kind == Kind::NumEd { decode(sa, s) } else { text_value(s, 0).unwrap_or(Dec::int(0)) };
                d.copy_from_slice(&da.pic.as_ref().unwrap().edit(&v, da.bwz));
                return;
            }
            if from_num || sa.kind == Kind::NumEd {
                encode(da, &decode(sa, s), Round::Trunc, false, d);
                return;
            }
            if da.kind == Kind::Num && da.scale >= 0 {
                return text_to_num(da, s, d);
            }
            encode(da, &text_value(s, 0).unwrap_or(Dec::int(0)), Round::Trunc, false, d);
        }
    }
}

// ---------------------------------------------------------------- DISPLAY

/// A binary number as C's %.Ng writes it, with the exponent as GnuCOBOL shortens it.
pub fn float_text(f: f64, places: usize) -> String {
    if f == 0.0 {
        return "0".into();
    }
    let s = format!("{:.*e}", places - 1, f);
    let (m, e) = s.split_once('e').unwrap();
    let e: i32 = e.parse().unwrap();
    let trim = |s: &str| if s.contains('.') { s.trim_end_matches('0').trim_end_matches('.').to_string() } else { s.to_string() };
    if e < -4 || e >= places as i32 {
        return format!("{}E{}{}", trim(m), if e < 0 { "-" } else { "+" }, e.abs());
    }
    trim(&format!("{:.*}", (places as i32 - 1 - e).max(0) as usize, f))
}

pub fn display(a: &Attr, b: &[u8]) -> Vec<u8> {
    match a.kind {
        Kind::F32 => float_text(f32::from_le_bytes(b[..4].try_into().unwrap()) as f64, 8).into_bytes(),
        Kind::F64 => float_text(f64::from_le_bytes(b[..8].try_into().unwrap()), 16).into_bytes(),
        Kind::Pointer => format!("0x{:016x}", raw_binary(a, b) as u64).into_bytes(),
        Kind::Num | Kind::Packed | Kind::Bin | Kind::Native | Kind::Index => {
            let mut t = if a.kind == Kind::Native {
                // Everything that its bytes can hold
                let d = decode(a, b).v.digits();
                let mut t = vec![b'0'; shown_digits(a).saturating_sub(d.len())];
                t.extend(d.bytes());
                t
            } else {
                digits_of(a, b)
            };
            if a.scale > 0 && a.kind != Kind::Native {
                let s = a.scale as usize;
                if t.len() < s {
                    let mut z = vec![b'0'; s - t.len()];
                    z.extend(&t);
                    t = z;
                }
                t.insert(t.len() - s, b'.');
            }
            if a.signed {
                let neg = match a.kind {
                    Kind::Num if a.sep => b[if a.lead { 0 } else { b.len() - 1 }] == b'-',
                    Kind::Num => !b.is_empty() && overpunched(b[if a.lead { 0 } else { b.len() - 1 }]).1,
                    Kind::Packed => b[b.len() - 1] & 15 == 13,
                    _ => decode(a, b).is_neg(),
                };
                let s = if neg { b'-' } else { b'+' };
                if a.kind == Kind::Num && a.sep && !a.lead { t.push(s) } else { t.insert(0, s) }
            }
            t
        }
        _ => b.to_vec(),
    }
}

// ---------------------------------------------------------------- comparison

pub fn cmp_text(a: &[u8], b: &[u8], order: Option<&[u8; 256]>) -> Ordering {
    let n = a.len().max(b.len());
    if order.is_none() {
        let m = a.len().min(b.len());
        match a[..m].cmp(&b[..m]) {
            Ordering::Equal => {}
            o => return o,
        }
    }
    for i in 0..n {
        let (x, y) = (*a.get(i).unwrap_or(&b' '), *b.get(i).unwrap_or(&b' '));
        let (x, y) = order.map_or((x, y), |o| (o[x as usize], o[y as usize]));
        if x != y {
            return x.cmp(&y);
        }
    }
    Ordering::Equal
}

pub fn compare(aa: &Attr, a: &[u8], ba: &Attr, b: &[u8], order: Option<&[u8; 256]>) -> Ordering {
    match (aa.is_num() || aa.kind == Kind::Pointer, ba.is_num() || ba.kind == Kind::Pointer) {
        (true, true) => {
            if aa.is_float() || ba.is_float() {
                let f = |a: &Attr, b: &[u8]| match a.kind {
                    Kind::F32 => f32::from_le_bytes(b[..4].try_into().unwrap()) as f64,
                    Kind::F64 => f64::from_le_bytes(b[..8].try_into().unwrap()),
                    _ => decode(a, b).to_f64(),
                };
                let (x, y) = (f(aa, a), f(ba, b));
                if x == y || (x - y).abs() < 1e-7 * x.abs().max(y.abs()) * (aa.kind == Kind::F32 || ba.kind == Kind::F32) as i32 as f64 || (x - y).abs() < 1e-14 * x.abs().max(y.abs()) {
                    return Ordering::Equal;
                }
                return x.partial_cmp(&y).unwrap_or(Ordering::Equal);
            }
            decode(aa, a).cmp(&decode(ba, b))
        }
        (true, false) if ba.kind != Kind::Group => cmp_text(&digits_of(aa, a), b, order),
        (false, true) if aa.kind != Kind::Group => cmp_text(a, &digits_of(ba, b), order),
        _ => cmp_text(a, b, order),
    }
}

pub fn is_numeric(a: &Attr, b: &[u8]) -> bool {
    match a.kind {
        Kind::Num => {
            let mut t = b;
            if a.signed && a.sep && !b.is_empty() {
                let (s, r) = if a.lead { (b[0], &b[1..]) } else { (b[b.len() - 1], &b[..b.len() - 1]) };
                if s != b'+' && s != b'-' {
                    return false;
                }
                t = r;
            }
            let at = if a.lead { 0 } else { b.len().wrapping_sub(1) };
            t.iter().enumerate().all(|(i, c)| c.is_ascii_digit() || a.signed && !a.sep && i == at && matches!(c, b'p'..=b'y'))
        }
        Kind::Packed => {
            let n = b.len();
            b.iter().enumerate().all(|(i, x)| x >> 4 < 10 && if i + 1 < n { x & 15 < 10 } else if a.signed { matches!(x & 15, 12 | 13 | 15) } else { matches!(x & 15, 15 | 12) })
        }
        // GnuCOBOL's answer for floating point
        Kind::F32 | Kind::F64 => false,
        Kind::Alnum | Kind::Alpha | Kind::Group | Kind::NumEd | Kind::AlnumEd => !b.is_empty() && b.iter().all(|c| c.is_ascii_digit()),
        _ => true,
    }
}

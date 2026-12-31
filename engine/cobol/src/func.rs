// SPDX-License-Identifier: MIT
//! The intrinsic functions.
use crate::Stop;
use crate::dates::{self, Moment};
use crate::field::*;
use crate::ir::*;
use crate::num::{Dec, Int, Round, fun};
use crate::vm::{R, V, Vm, fail, find, number};
use std::cmp::Ordering;
use std::rc::Rc;

/// Days since December 31, 1600: day 1 is January 1, 1601.
pub fn days_of(y: i32, m: u32, d: u32) -> i64 {
    let (y, m) = if m <= 2 { (y as i64 - 1, m as i64 + 12) } else { (y as i64, m as i64) };
    365 * y + y / 4 - y / 100 + y / 400 + (153 * (m - 3) + 2) / 5 + d as i64 - 584_694
}
pub fn date_of(n: i64) -> (i32, u32, u32) {
    let (mut y, mut left) = (1601 + (n - 1) / 366, 0);
    loop {
        let s = days_of(y as i32, 1, 1);
        let e = days_of(y as i32 + 1, 1, 1);
        if n < e {
            left += n - s;
            break;
        }
        y += 1;
    }
    let mut m = 1;
    for k in (1..=12).rev() {
        let s = days_of(y as i32, k, 1) - days_of(y as i32, 1, 1);
        if left >= s {
            m = k;
            left -= s;
            break;
        }
    }
    (y as i32, m, left as u32 + 1)
}
fn leap(y: i64) -> bool {
    y % 4 == 0 && y % 100 != 0 || y % 400 == 0
}
/// 0 if it is a date, or which part is wrong: 1 the year, 2 the month, 3 the day.
fn valid_date(n: i64) -> i128 {
    let (y, m, d) = (n / 10000, n / 100 % 100, n % 100);
    if !(1601..=9999).contains(&y) {
        return 1;
    }
    let max = match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => 28 + leap(y) as i64,
        _ => return 2,
    };
    if (1..=max).contains(&d) { 0 } else { 3 }
}

pub fn numval(b: &[u8]) -> Dec {
    numval_c(b, b"")
}
pub fn numval_c(b: &[u8], currency: &[u8]) -> Dec {
    let mut s = b.to_vec();
    if !currency.is_empty()
        && let Some(p) = find(&s, currency, 0)
    {
        s.drain(p..p + currency.len());
    }
    let (mut v, mut scale, mut point, mut neg) = (vec![], 0, false, false);
    for (i, &c) in s.iter().enumerate() {
        match c {
            b'0'..=b'9' => {
                v.push(c);
                scale += point as i32;
            }
            b'.' => point = true,
            b'-' => neg = true,
            b'C' | b'c' if s.get(i + 1).is_some_and(|c| c.eq_ignore_ascii_case(&b'R')) => neg = true,
            b'D' | b'd' if s.get(i + 1).is_some_and(|c| c.eq_ignore_ascii_case(&b'B')) => neg = true,
            _ => {}
        }
    }
    let i = Int::parse(&v);
    Dec { v: if neg { i.neg() } else { i }, scale }
}
/// 0 if this is a number, or the place of the first character that is wrong.
fn test_numval(b: &[u8], c: bool) -> i128 {
    let mut i = 0;
    let n = b.len();
    let skip = |i: &mut usize| {
        while *i < n && b[*i] == b' ' {
            *i += 1;
        }
    };
    skip(&mut i);
    let mut signed = false;
    if i < n && (b[i] == b'+' || b[i] == b'-') {
        signed = true;
        i += 1;
        skip(&mut i);
    }
    if c && i < n && b[i] == b'$' {
        i += 1;
        skip(&mut i);
    }
    let (mut digits, mut point) = (0, false);
    while i < n {
        match b[i] {
            b'0'..=b'9' => digits += 1,
            b'.' if !point => point = true,
            b',' if c && !point => {}
            _ => break,
        }
        i += 1;
    }
    if digits == 0 {
        return i.min(n) as i128 + 1;
    }
    skip(&mut i);
    if i < n && !signed {
        if b[i] == b'+' || b[i] == b'-' {
            i += 1;
        } else if b[i..].len() >= 2 && (b[i..i + 2].eq_ignore_ascii_case(b"CR") || b[i..i + 2].eq_ignore_ascii_case(b"DB")) {
            i += 2;
        }
    }
    skip(&mut i);
    if i < n { i as i128 + 1 } else { 0 }
}

/// Like TEST-NUMVAL, for a number with an exponent, which needs its own sign: 1.5E+3.
fn test_numval_f(b: &[u8]) -> i128 {
    let b = b.trim_ascii_end();
    let mut i = 0;
    let at = |i: usize| b.get(i).copied().unwrap_or(0);
    let skip = |i: &mut usize| {
        while at(*i) == b' ' {
            *i += 1;
        }
    };
    skip(&mut i);
    if matches!(at(i), b'+' | b'-') {
        i += 1;
        skip(&mut i);
    }
    let (mut digits, mut point) = (0, false);
    while at(i).is_ascii_digit() || at(i) == b'.' && !point {
        point |= at(i) == b'.';
        digits += at(i).is_ascii_digit() as u32;
        i += 1;
    }
    if digits == 0 {
        return i.max(b.is_empty() as usize) as i128 + 1;
    }
    skip(&mut i);
    if at(i) == b'E' || at(i) == b'e' {
        i += 1;
        skip(&mut i);
        if !matches!(at(i), b'+' | b'-') {
            return i as i128 + 1;
        }
        i += 1;
        skip(&mut i);
        let from = i;
        while at(i).is_ascii_digit() && i < from + 4 {
            i += 1;
        }
        if i == from {
            return i as i128 + 1;
        }
        skip(&mut i);
    }
    if i < b.len() { i as i128 + 1 } else { 0 }
}

fn text(b: Vec<u8>) -> V {
    V { a: Rc::new(Attr::text(b.len())), b }
}
fn float(f: f64) -> V {
    V { a: Rc::new(Attr { kind: Kind::F64, signed: true, digits: 15, ..Attr::text(8) }), b: f.to_le_bytes().to_vec() }
}

pub fn call(vm: &mut Vm, f: &Func) -> R<V> {
    let mut v = vec![];
    for a in &f.args {
        v.push(vm.expr_val(a)?);
    }
    let dec = |k: usize| decode(&v[k].a, &v[k].b);
    let all = || v.iter().map(|x| decode(&x.a, &x.b)).collect::<Vec<Dec>>();
    let n = |d: i128| Ok(number(Dec::int(d)));
    let bytes = |k: usize| if v[k].a.is_num() { display(&v[k].a, &v[k].b) } else { v[k].b.clone() };
    let count = || Dec::int(v.len() as i128);
    let sum = || all().iter().fold(Dec::int(0), |a, b| a.add(b));
    let least = |want: Ordering| {
        let mut best = 0;
        for k in 1..v.len() {
            if compare(&v[k].a, &v[k].b, &v[best].a, &v[best].b, None) == want {
                best = k;
            }
        }
        best
    };
    let copy = |k: usize| Ok(V { a: v[k].a.clone(), b: v[k].b.clone() });
    let variance = || {
        let m = sum().div(&count());
        let s = all().iter().fold(Dec::int(0), |a, x| {
            let d = x.sub(&m);
            a.add(&d.mul(&d))
        });
        s.div(&count())
    };
    let sorted = || {
        let mut a = all();
        a.sort_by(|x, y| x.cmp(y));
        a
    };
    let window = |k: usize, vm: &mut Vm| -> (i64, i64) {
        // YEAR-TO-YYYY and the others: the window ends so many years from now
        let w = if v.len() > k { dec(k).to_i64() } else { 50 };
        let y = if v.len() > k + 1 { dec(k + 1).to_i64() } else { vm.host.now().year as i64 };
        (w, y)
    };
    let year = |yy: i64, (w, now): (i64, i64)| {
        let max = now + w;
        let y = max / 100 * 100 + yy;
        if y > max { y - 100 } else { y }
    };
    match f.name {
        "ABS" => {
            let d = dec(0).abs();
            if matches!(f.args[0], Expr::O(Opnd::Ref(_) | Opnd::Lit(..))) && v[0].a.is_num() {
                let mut b = vec![0; v[0].b.len()];
                encode(&v[0].a, &d, Round::Trunc, false, &mut b);
                return Ok(V { a: v[0].a.clone(), b });
            }
            Ok(number(d))
        }
        "ACOS" | "ASIN" => {
            let d = dec(0);
            if d.abs().cmp(&Dec::int(1)) == Ordering::Greater {
                return n(0);
            }
            Ok(number(if f.name == "ACOS" { fun::acos(&d) } else { fun::asin(&d) }))
        }
        "ATAN" => Ok(number(fun::atan(&dec(0)))),
        "COS" => Ok(number(fun::cos(&dec(0)))),
        "SIN" => Ok(number(fun::sin(&dec(0)))),
        "TAN" => Ok(number(fun::tan(&dec(0)))),
        "EXP" | "EXP10" if dec(0).abs().cmp(&Dec::int(10_000)).is_gt() => n(0), // far outside any number here
        "EXP" => Ok(number(fun::exp(&dec(0)))),
        "EXP10" => Ok(number(fun::pow(&Dec::int(10), &dec(0)).unwrap_or(Dec::int(0)))),
        "LOG" | "LOG10" => {
            let d = dec(0);
            if d.is_neg() || d.is_zero() {
                return n(0);
            }
            Ok(number(if f.name == "LOG" { fun::ln(&d) } else { fun::log10(&d) }))
        }
        "SQRT" => {
            let d = dec(0);
            Ok(number(if d.is_neg() { Dec::int(0) } else { fun::sqrt(&d) }))
        }
        "PI" => Ok(number(fun::pi())),
        "E" => Ok(number(fun::exp(&Dec::int(1)))),
        "ANNUITY" => {
            let (r, k) = (dec(0), dec(1));
            if k.is_zero() || k.is_neg() {
                return n(0);
            }
            if r.is_zero() {
                return Ok(number(Dec::int(1).div(&k)));
            }
            let p = fun::pow(&Dec::int(1).add(&r), &k.neg()).unwrap_or(Dec::int(0));
            Ok(number(r.div(&Dec::int(1).sub(&p))))
        }
        "PRESENT-VALUE" => {
            let r = Dec::int(1).add(&dec(0));
            let (mut s, mut p) = (Dec::int(0), Dec::int(1));
            for x in &all()[1..] {
                p = p.mul(&r);
                s = s.add(&x.div(&p));
            }
            Ok(number(s))
        }
        "CHAR" => {
            let k = dec(0).to_i64();
            Ok(text(vec![if (1..=256).contains(&k) { (k - 1) as u8 } else { 0 }]))
        }
        "ORD" => n(bytes(0).first().copied().unwrap_or(0) as i128 + 1),
        "CONCATENATE" | "CONCAT" => Ok(text((0..v.len()).flat_map(bytes).collect())),
        "UPPER-CASE" => Ok(text(bytes(0).to_ascii_uppercase())),
        "LOWER-CASE" => Ok(text(bytes(0).to_ascii_lowercase())),
        "REVERSE" => {
            let mut b = bytes(0);
            b.reverse();
            Ok(text(b))
        }
        "TRIM" => {
            let b = bytes(0);
            let (mut a, mut e) = (0, b.len());
            if f.opt != 2 {
                while a < e && b[a] == b' ' {
                    a += 1;
                }
            }
            if f.opt != 1 {
                while e > a && b[e - 1] == b' ' {
                    e -= 1;
                }
            }
            Ok(text(b[a..e].to_vec()))
        }
        "SUBSTITUTE" | "SUBSTITUTE-CASE" => {
            let s = bytes(0);
            let fold = f.name == "SUBSTITUTE-CASE";
            let mut out = vec![];
            let mut i = 0;
            'next: while i < s.len() {
                for k in (1..v.len()).step_by(2) {
                    let w = bytes(k);
                    if !w.is_empty() && i + w.len() <= s.len() && (s[i..i + w.len()] == w[..] || fold && s[i..i + w.len()].eq_ignore_ascii_case(&w)) {
                        out.extend(bytes(k + 1));
                        i += w.len();
                        continue 'next;
                    }
                }
                out.push(s[i]);
                i += 1;
            }
            Ok(text(out))
        }
        "HEX-OF" => Ok(text(v[0].b.iter().flat_map(|c| format!("{c:02X}").into_bytes()).collect())),
        "LENGTH" | "BYTE-LENGTH" => n(v[0].b.len() as i128),
        "STORED-CHAR-LENGTH" => n(v[0].b.iter().rposition(|c| *c != b' ').map_or(0, |p| p as i128 + 1)),
        "CURRENT-DATE" | "WHEN-COMPILED" => {
            let t = vm.host.now();
            let o = t.offset;
            Ok(text(format!("{:04}{:02}{:02}{:02}{:02}{:02}{:02}{}{:02}{:02}", t.year, t.month, t.day, t.hour, t.minute, t.second, t.hundredths, if o < 0 { '-' } else { '+' }, o.abs() / 60, o.abs() % 60).into_bytes()))
        }
        "SECONDS-PAST-MIDNIGHT" => {
            let t = vm.host.now();
            n((t.hour * 3600 + t.minute * 60 + t.second) as i128)
        }
        "INTEGER-OF-DATE" => {
            let d = dec(0).to_i64();
            if valid_date(d) != 0 {
                return n(0);
            }
            n(days_of((d / 10000) as i32, (d / 100 % 100) as u32, (d % 100) as u32) as i128)
        }
        "INTEGER-OF-DAY" => {
            let d = dec(0).to_i64();
            let (y, k) = (d / 1000, d % 1000);
            if !(1601..=9999).contains(&y) || k == 0 || k > 365 + leap(y) as i64 {
                return n(0);
            }
            n((days_of(y as i32, 1, 1) + k - 1) as i128)
        }
        "DATE-OF-INTEGER" | "DAY-OF-INTEGER" => {
            let k = dec(0).to_i64();
            if !(1..=3_067_671).contains(&k) {
                let size = if f.name == "DATE-OF-INTEGER" { 8 } else { 7 };
                return Ok(V { a: Rc::new(Attr::num(size, 0, false)), b: vec![b'0'; size as usize] });
            }
            let (y, m, d) = date_of(k);
            let (v, size) = if f.name == "DATE-OF-INTEGER" { (y as i64 * 10000 + m as i64 * 100 + d as i64, 8) } else { (y as i64 * 1000 + k - days_of(y, 1, 1) + 1, 7) };
            Ok(V { a: Rc::new(Attr::num(size, 0, false)), b: format!("{v:0w$}", w = size as usize).into_bytes() })
        }
        "TEST-DATE-YYYYMMDD" => n(valid_date(dec(0).to_i64())),
        "TEST-DAY-YYYYDDD" => {
            let d = dec(0).to_i64();
            let (y, k) = (d / 1000, d % 1000);
            n(if !(1601..=9999).contains(&y) { 1 } else if k == 0 || k > 365 + leap(y) as i64 { 2 } else { 0 })
        }
        "YEAR-TO-YYYY" => {
            let w = window(1, vm);
            n(year(dec(0).to_i64(), w) as i128)
        }
        "DATE-TO-YYYYMMDD" => {
            let w = window(1, vm);
            let d = dec(0).to_i64();
            n((year(d / 10000, w) * 10000 + d % 10000) as i128)
        }
        "DAY-TO-YYYYDDD" => {
            let w = window(1, vm);
            let d = dec(0).to_i64();
            n((year(d / 1000, w) * 1000 + d % 1000) as i128)
        }
        "FACTORIAL" => {
            let k = dec(0).to_i64();
            if !(0..=10_000).contains(&k) {
                return n(0);
            }
            Ok(number(Dec { v: (2..=k as i128).fold(Int::S(1), |a, b| a.mul(&Int::S(b))), scale: 0 }))
        }
        "INTEGER" => Ok(number(Dec { v: dec(0).floor(), scale: 0 })),
        "INTEGER-PART" => Ok(number(Dec { v: dec(0).trunc(), scale: 0 })),
        "FRACTION-PART" => {
            let d = dec(0);
            Ok(number(d.sub(&Dec { v: d.trunc(), scale: 0 })))
        }
        "MOD" | "REM" => {
            let (a, b) = (dec(0), dec(1));
            if b.is_zero() {
                return n(0);
            }
            let q = a.div(&b);
            let q = Dec { v: if f.name == "MOD" { q.floor() } else { q.trunc() }, scale: 0 };
            Ok(number(a.sub(&q.mul(&b))))
        }
        "SIGN" => {
            let d = dec(0);
            n(if d.is_zero() { 0 } else if d.is_neg() { -1 } else { 1 })
        }
        "NUMVAL" => Ok(number(numval(&bytes(0)))),
        "NUMVAL-C" => {
            let c = if v.len() > 1 { bytes(1) } else { b"$".to_vec() };
            Ok(number(numval_c(&bytes(0), &c)))
        }
        "NUMVAL-F" => {
            // Whatever can't be part of a number is passed over
            let s: String = bytes(0).iter().map(|&c| c as char).filter(|c| matches!(c, '0'..='9' | '.' | '-' | '+' | 'E' | 'e')).collect();
            let (m, e) = s.split_once(['E', 'e']).unwrap_or((&s, ""));
            let neg = m.contains('-');
            let m: String = m.chars().filter(|c| !matches!(c, '-' | '+')).collect();
            let d = if m.is_empty() { Dec::int(0) } else { Dec::parse(&if e.is_empty() { m } else { format!("{m}E{e}") }) };
            Ok(number(if neg { d.neg() } else { d }))
        }
        "TEST-NUMVAL" => n(test_numval(&bytes(0), false)),
        "TEST-NUMVAL-C" => n(test_numval(&bytes(0), true)),
        "MAX" => copy(least(Ordering::Greater)),
        "MIN" => copy(least(Ordering::Less)),
        "ORD-MAX" => n(least(Ordering::Greater) as i128 + 1),
        "ORD-MIN" => n(least(Ordering::Less) as i128 + 1),
        "SUM" => Ok(number(sum())),
        "MEAN" | "MEDIAN" if v.len() == 1 => copy(0),
        "MEAN" => Ok(number(sum().div(&count()))),
        "MEDIAN" => {
            let a = sorted();
            let k = a.len() / 2;
            if a.len() % 2 == 1 {
                // The argument itself, with its own size
                return copy((0..v.len()).find(|&i| dec(i).cmp(&a[k]).is_eq()).unwrap_or(0));
            }
            Ok(number(a[k - 1].add(&a[k]).div(&Dec::int(2))))
        }
        "MIDRANGE" => {
            let a = sorted();
            Ok(number(a[0].add(&a[a.len() - 1]).div(&Dec::int(2))))
        }
        "RANGE" => {
            let a = sorted();
            Ok(number(a[a.len() - 1].sub(&a[0])))
        }
        "VARIANCE" => Ok(number(if v.len() == 1 { Dec::int(0) } else { variance() })),
        "STANDARD-DEVIATION" => Ok(number(if v.len() == 1 { Dec::int(0) } else { fun::sqrt(&variance()) })),
        "TEST-NUMVAL-F" => n(test_numval_f(&bytes(0))),
        "BIT-OF" => Ok(text(v[0].b.iter().flat_map(|c| format!("{c:08b}").into_bytes()).collect())),
        "BIT-TO-CHAR" | "HEX-TO-CHAR" => {
            let (per, base) = if f.name == "BIT-TO-CHAR" { (8, 2) } else { (2, 16) };
            Ok(text(v[0].b.chunks(per).map(|c| u8::from_str_radix(&String::from_utf8_lossy(c), base).unwrap_or(0)).collect()))
        }
        "FORMATTED-DATE" | "FORMATTED-TIME" | "FORMATTED-DATETIME" | "FORMATTED-CURRENT-DATE" => {
            let mut t = Moment::default();
            let mut k = 1;
            if f.name == "FORMATTED-CURRENT-DATE" {
                let now = vm.host.now();
                t = Moment { day: days_of(now.year, now.month, now.day), second: (now.hour * 3600 + now.minute * 60 + now.second) as i64, frac: now.hundredths as i64 * 10_000_000, offset: now.offset as i64 };
            }
            if f.name.starts_with("FORMATTED-DATE") {
                t.day = dec(k).to_i64();
                k += 1;
            }
            if f.name.ends_with("TIME") {
                let s = dec(k);
                t.second = s.to_i64();
                t.frac = s.sub(&Dec::int(t.second as i128)).mul(&Dec::int(1_000_000_000)).to_i64();
                if v.len() > k + 1 {
                    t.offset = dec(k + 1).to_i64();
                }
            }
            match dates::format(&v[0].b, t) {
                Some(b) => Ok(text(b)),
                None => Ok(text(vec![b' '; v[0].b.len()])),
            }
        }
        "INTEGER-OF-FORMATTED-DATE" => n(dates::parse(&v[0].b, &v[1].b).map_or(0, |t| t.day as i128)),
        "TEST-FORMATTED-DATETIME" => n(dates::parse(&v[0].b, &v[1].b).err().unwrap_or(0) as i128),
        "SECONDS-FROM-FORMATTED-TIME" => {
            let t = dates::parse(&v[0].b, &v[1].b).unwrap_or_default();
            let places = v[0].b.iter().position(|c| matches!(c, b'.' | b',')).map_or(0, |p| v[0].b[p + 1..].iter().take_while(|c| **c == b's').count() as u32);
            Ok(number(Dec::new(t.second as i128 * 10i128.pow(places) + (t.frac / 10i64.pow(9 - places)) as i128, places as i32)))
        }
        "COMBINED-DATETIME" => Ok(number(dec(0).add(&dec(1).mul(&Dec::new(1, 5))))),
        // The locale is always "C"
        "LOCALE-DATE" => {
            let s = bytes(0);
            Ok(text(if s.len() >= 8 { [&s[4..6], b"/", &s[6..8], b"/", &s[2..4]].concat() } else { vec![b' '] }))
        }
        "LOCALE-TIME" => {
            let s = bytes(0);
            Ok(text(if s.len() >= 6 { [&s[0..2], b":", &s[2..4], b":", &s[4..6]].concat() } else { vec![b' '] }))
        }
        "LOCALE-TIME-FROM-SECONDS" => {
            let s = dec(0).to_i64();
            Ok(text(format!("{:02}:{:02}:{:02}", s / 3600, s / 60 % 60, s % 60).into_bytes()))
        }
        "LOCALE-COMPARE" => Ok(text(
            match v[0].b.trim_ascii_end().cmp(v[1].b.trim_ascii_end()) {
                Ordering::Less => b"<",
                Ordering::Equal => b"=",
                Ordering::Greater => b">",
            }
            .to_vec(),
        )),
        "NUMERIC-DECIMAL-POINT" => Ok(text(b".".to_vec())),
        "MONETARY-DECIMAL-POINT" | "MONETARY-THOUSANDS-SEPARATOR" | "NUMERIC-THOUSANDS-SEPARATOR" | "CURRENCY-SYMBOL" => Ok(text(vec![])),
        "MODULE-ID" => Ok(text(vm.unit_name(0).into_bytes())),
        "MODULE-CALLER-ID" => Ok(text(vm.unit_name(1).into_bytes())),
        "EXCEPTION-STATUS" => Ok(text(if vm.why.is_empty() { vec![b' '; 31] } else { format!("{:<31}", vm.why).into_bytes() })),
        // GnuCOBOL knows the statement and the place only when it compiles with -debug
        "EXCEPTION-STATEMENT" => Ok(text(vec![b' '; 31])),
        "EXCEPTION-LOCATION" => Ok(text(if vm.why.is_empty() { b" ".to_vec() } else { format!("{}; ; 0", vm.unit_name(0)).into_bytes() })),
        "EXCEPTION-FILE" => Ok(text(vm.why_file())),
        "RANDOM" => {
            if !v.is_empty() {
                vm.random = dec(0).to_i64() as u64 ^ 0x9e37_79b9_7f4a_7c15;
            }
            // xorshift64*: not the numbers of GnuCOBOL, which come from the C library
            let mut x = vm.random.max(1);
            x ^= x >> 12;
            x ^= x << 25;
            x ^= x >> 27;
            vm.random = x;
            Ok(float((x.wrapping_mul(0x2545_f491_4f6c_dd1d) >> 11) as f64 / (1u64 << 53) as f64))
        }
        "HIGHEST-ALGEBRAIC" | "LOWEST-ALGEBRAIC" => {
            let a = &v[0].a;
            let top = Dec { v: Int::pow10(a.digits as u32).sub(&Int::S(1)), scale: a.scale };
            Ok(number(if f.name.starts_with('H') { top } else if a.signed { top.neg() } else { Dec::int(0) }))
        }
        x => fail(format!("function {x} isn't there yet")),
    }
}

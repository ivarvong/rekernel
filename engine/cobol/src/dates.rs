// SPDX-License-Identifier: MIT
//! Dates and times in the ISO 8601 formats, for FORMATTED-DATE and its like.
use crate::func::{date_of, days_of};

/// What a format holds, piece by piece.
#[derive(Clone, Copy, PartialEq)]
enum P {
    Lit(u8),
    Year,
    Month,
    Day,
    YDay,
    Week,
    WDay,
    Hour,
    Min,
    Sec,
    Frac(usize),
    OffHour, // with its sign
    OffMin,
}
#[derive(Default, Clone, Copy)]
pub struct Moment {
    pub day: i64,    // as INTEGER-OF-DATE has it, 0 for none
    pub second: i64, // of the day
    pub frac: i64,   // billionths of a second
    pub offset: i64, // minutes east of Greenwich
}

fn pieces(fmt: &[u8]) -> Option<Vec<P>> {
    let mut v = vec![];
    let mut f = fmt.trim_ascii_end();
    let table: &[(&[u8], P)] = &[(b"YYYY", P::Year), (b"MM", P::Month), (b"DDD", P::YDay), (b"DD", P::Day), (b"ww", P::Week), (b"W", P::Lit(b'W')), (b"D", P::WDay), (b"ss", P::Sec), (b"mm", P::Min), (b"hh", P::Hour), (b"-", P::Lit(b'-')), (b":", P::Lit(b':')), (b"T", P::Lit(b'T')), (b"Z", P::Lit(b'Z'))];
    while !f.is_empty() {
        if f[0] == b'+' {
            v.push(P::OffHour);
            f = f.strip_prefix(b"+hh")?;
            if let Some(r) = f.strip_prefix(b":") {
                v.push(P::Lit(b':'));
                f = r;
            }
            v.push(P::OffMin);
            f = f.strip_prefix(b"mm")?;
            continue;
        }
        if f[0] == b'.' || f[0] == b',' {
            let n = f[1..].iter().take_while(|c| **c == b's').count();
            if n == 0 || n > 9 {
                return None;
            }
            v.push(P::Lit(f[0]));
            v.push(P::Frac(n));
            f = &f[1 + n..];
            continue;
        }
        let (k, p) = table.iter().find(|(k, _)| f.starts_with(k))?;
        v.push(*p);
        f = &f[k.len()..];
    }
    Some(v)
}
/// The Monday of week 1 of a year.
fn first_monday(y: i32) -> i64 {
    let jan4 = days_of(y, 1, 4);
    jan4 - (jan4 - 1).rem_euclid(7) // day 1, January 1, 1601, was a Monday
}
fn month_days(y: i64, m: i64) -> i64 {
    match m {
        2 => 28 + (y % 4 == 0 && y % 100 != 0 || y % 400 == 0) as i64,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// Writes a moment in a format. A format that ends in Z gives the time in Greenwich.
pub fn format(fmt: &[u8], t: Moment) -> Option<Vec<u8>> {
    let ps = pieces(fmt)?;
    let (mut day, mut sec) = (t.day, t.second);
    if ps.last() == Some(&P::Lit(b'Z')) {
        sec -= t.offset * 60;
        if day > 0 {
            day += sec.div_euclid(86400);
        }
        sec = sec.rem_euclid(86400);
    }
    let dated = ps.contains(&P::Year);
    if dated && !(1..=3_067_671).contains(&day) || !(0..=86400).contains(&t.second) {
        return Some(vec![b' '; fmt.trim_ascii_end().len()]);
    }
    let (mut y, m, d) = if dated { date_of(day) } else { (0, 0, 0) };
    let yday = if dated { day - days_of(y, 1, 1) + 1 } else { 0 };
    let mut week = 0;
    if ps.contains(&P::Week) {
        if day >= first_monday(y + 1) {
            y += 1;
        } else if day < first_monday(y) {
            y -= 1;
        }
        week = (day - first_monday(y)) / 7 + 1;
    }
    let mut o = String::new();
    for p in ps {
        match p {
            P::Lit(c) => o.push(c as char),
            P::Year => o += &format!("{y:04}"),
            P::Month => o += &format!("{m:02}"),
            P::Day => o += &format!("{d:02}"),
            P::YDay => o += &format!("{yday:03}"),
            P::Week => o += &format!("{week:02}"),
            P::WDay => o += &format!("{}", (day - 1).rem_euclid(7) + 1),
            P::Hour => o += &format!("{:02}", sec / 3600),
            P::Min => o += &format!("{:02}", sec / 60 % 60),
            P::Sec => o += &format!("{:02}", sec % 60),
            P::Frac(n) => o += &format!("{:09}", t.frac)[..n],
            P::OffHour => o += &format!("{}{:02}", if t.offset < 0 { '-' } else { '+' }, t.offset.abs() / 60),
            P::OffMin => o += &format!("{:02}", t.offset.abs() % 60),
        }
    }
    Some(o.into_bytes())
}

/// Digits of a number between lo and hi: each digit has to leave a way to the end.
fn digits(s: &[u8], at: &mut usize, n: usize, lo: i64, hi: i64) -> Result<i64, usize> {
    let mut v = 0;
    for k in 0..n {
        let c = *s.get(*at).unwrap_or(&b' ');
        *at += 1;
        if !c.is_ascii_digit() {
            return Err(*at);
        }
        v = v * 10 + (c - b'0') as i64;
        let left = 10i64.pow((n - k - 1) as u32);
        if v * left > hi || v * left + left - 1 < lo {
            return Err(*at);
        }
    }
    Ok(v)
}
/// Reads a moment. The error is the place, counted from 1, of the first character that can't be right.
pub fn parse(fmt: &[u8], s: &[u8]) -> Result<Moment, usize> {
    let ps = pieces(fmt).ok_or(1usize)?;
    let mut at = 0;
    let mut t = Moment::default();
    let (mut y, mut m, mut wk, mut sign) = (0, 0, 0, 1);
    for p in ps {
        let mut num = |n, lo, hi| digits(s, &mut at, n, lo, hi);
        match p {
            P::Lit(c) => {
                at += 1;
                if s.get(at - 1) != Some(&c) {
                    return Err(at);
                }
            }
            P::Year => y = num(4, 1601, 9999)?,
            P::Month => m = num(2, 1, 12)?,
            P::Day => t.day = days_of(y as i32, m as u32, num(2, 1, month_days(y, m))? as u32),
            P::YDay => t.day = days_of(y as i32, 1, 1) + num(3, 1, 337 + month_days(y, 2))? - 1,
            P::Week => wk = num(2, 1, (first_monday(y as i32 + 1) - first_monday(y as i32)) / 7)?,
            P::WDay => t.day = first_monday(y as i32) + (wk - 1) * 7 + num(1, 1, 7)? - 1,
            P::Hour => t.second += num(2, 0, 23)? * 3600,
            P::Min => t.second += num(2, 0, 59)? * 60,
            P::Sec => t.second += num(2, 0, 59)?,
            P::Frac(n) => t.frac = num(n, 0, i64::MAX / 100)? * 10i64.pow(9 - n as u32),
            P::OffHour => {
                at += 1;
                match s.get(at - 1) {
                    Some(b'+') => {}
                    Some(b'-') => sign = -1,
                    _ => return Err(at),
                }
                t.offset = sign * 60 * digits(s, &mut at, 2, 0, 23)?;
            }
            P::OffMin => t.offset += sign * num(2, 0, 59)?,
        }
    }
    Ok(t)
}

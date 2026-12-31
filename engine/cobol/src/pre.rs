// SPDX-License-Identifier: MIT
//! From source files to words: fixed and free format, continuation, comments, COPY and REPLACE.
use crate::Host;

#[derive(Clone, Debug)]
pub struct Word {
    pub t: String,
    pub line: u32,
    pub glued: bool, // no space before it
    pub comma: bool, // a comma before it
}
pub type Res<T> = Result<T, String>;

/// Lines without comments, continued ones joined.
fn lines(src: &str, free: &mut bool, debugging: bool) -> Vec<(u32, String)> {
    let mut out: Vec<(u32, String)> = vec![];
    for (n, raw) in src.split('\n').enumerate() {
        let n = n as u32 + 1;
        let mut raw = raw.trim_end_matches('\r').to_string();
        while let Some(p) = raw.find('\t') {
            // To the next stop, one in eight columns
            let at = raw[..p].chars().count();
            raw.replace_range(p..p + 1, &" ".repeat(8 - at % 8));
        }
        let t = raw.trim_start();
        if let Some(d) = t.strip_prefix(">>").or_else(|| (!*free && raw.len() > 6).then(|| raw.get(6..).unwrap_or("").trim_start().strip_prefix(">>")).flatten()) {
            let d = d.to_ascii_uppercase();
            if d.trim_start().starts_with("SOURCE") || d.trim_start().starts_with("SET") {
                if d.contains("FREE") {
                    *free = true;
                } else if d.contains("FIXED") {
                    *free = false;
                }
            }
            continue;
        }
        if *free {
            if t.starts_with("*>") || t.is_empty() {
                continue;
            }
            // A literal that is continued: "abc"- or an ampersand at the end
            out.push((n, strip_comment(&raw)));
            continue;
        }
        let b: Vec<char> = raw.chars().collect();
        if b.len() < 7 {
            continue;
        }
        let body: String = b[7..b.len().min(72)].iter().collect();
        match b[6] {
            '*' | '/' | '$' => continue,
            'D' | 'd' if !debugging => continue,
            '-' => {
                if let Some(last) = out.last_mut() {
                    if let Some(q) = open_quote(&last.1) {
                        // The literal went on to column 72
                        let have = last.1.chars().count();
                        let width = have.div_ceil(65) * 65;
                        last.1.extend(std::iter::repeat_n(' ', width - have));
                        let rest = body.trim_start();
                        last.1 += rest.strip_prefix(q).unwrap_or(rest);
                    } else {
                        let keep = last.1.trim_end().len();
                        last.1.truncate(keep);
                        last.1 += body.trim_start();
                    }
                    let s = strip_comment(&last.1);
                    last.1 = s;
                }
                continue;
            }
            _ => {}
        }
        if body.trim().is_empty() {
            continue;
        }
        out.push((n, strip_comment(&body)));
    }
    out
}
fn open_quote(s: &str) -> Option<char> {
    let mut q = None;
    for c in s.chars() {
        match q {
            None if c == '"' || c == '\'' => q = Some(c),
            Some(x) if x == c => q = None,
            _ => {}
        }
    }
    q
}
fn strip_comment(s: &str) -> String {
    let (mut q, mut prev) = (None, ' ');
    for (i, c) in s.char_indices() {
        match q {
            None if c == '"' || c == '\'' => q = Some(c),
            Some(x) if x == c => q = None,
            None if prev == '*' && c == '>' => return s[..i - 1].to_string(),
            _ => {}
        }
        prev = c;
    }
    s.to_string()
}

fn words_of(line: u32, s: &str, out: &mut Vec<Word>) -> Res<()> {
    let c: Vec<char> = s.chars().collect();
    let (mut i, mut space, mut comma) = (0, true, false);
    let at = |i: usize| c.get(i).copied().unwrap_or(' ');
    while i < c.len() {
        let x = c[i];
        if x.is_whitespace() || ((x == ',' || x == ';') && at(i + 1).is_whitespace()) {
            i += 1;
            space = true;
            comma |= x == ',';
            continue;
        }
        let from = i;
        if x == '"' || x == '\'' {
            i += 1;
            loop {
                if i >= c.len() {
                    return Err(format!("line {line}: a literal without an end"));
                }
                if c[i] == x {
                    if at(i + 1) == x && i + 1 < c.len() {
                        i += 1;
                    } else {
                        break;
                    }
                }
                i += 1;
            }
            i += 1;
        } else if matches!(x, '(' | ')' | ':') {
            i += 1;
        } else if x == '=' && at(i + 1) == '=' {
            i += 2;
        } else if matches!(x, '=' | '<' | '>') {
            i += 1;
            if matches!((x, at(i)), ('<', '=') | ('>', '=') | ('<', '>')) {
                i += 1;
            }
        } else if x == '.' && at(i + 1).is_whitespace() {
            i += 1;
        } else {
            while i < c.len() {
                let y = c[i];
                if y.is_whitespace() || matches!(y, '(' | ')' | ':' | '=' | '<' | '>') || matches!(y, '.' | ',' | ';') && at(i + 1).is_whitespace() {
                    break;
                }
                if (y == '"' || y == '\'') && i > from {
                    // X"41", or a word before a literal
                    let w: String = c[from..i].iter().collect::<String>().to_ascii_uppercase();
                    if matches!(w.as_str(), "X" | "Z" | "N" | "B" | "NX" | "H" | "BX") {
                        i += 1;
                        while i < c.len() && c[i] != y {
                            i += 1;
                        }
                        if i >= c.len() {
                            return Err(format!("line {line}: a literal without an end"));
                        }
                        i += 1;
                    }
                    break;
                }
                i += 1;
            }
            if i == from {
                i += 1;
            }
        }
        out.push(Word { t: c[from..i].iter().collect(), line, glued: !space, comma });
        (space, comma) = (false, false);
    }
    Ok(())
}

struct Rule {
    from: Vec<Word>,
    to: Vec<Word>,
    part: u8, // 0 whole words, 1 leading, 2 trailing
}

fn same(a: &str, b: &str) -> bool {
    let q = |s: &str| s.starts_with(['"', '\'']);
    if q(a) || q(b) { a == b } else { a.eq_ignore_ascii_case(b) }
}

/// Replace, then join what now stands together: a prefix and the rest of its name.
fn replace(w: Vec<Word>, rules: &[Rule]) -> Vec<Word> {
    if rules.is_empty() {
        return w;
    }
    let part = |c: Option<char>| c.is_some_and(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'));
    let mut out: Vec<Word> = Vec::with_capacity(w.len());
    for x in replaced(w, rules) {
        match out.last_mut() {
            Some(l) if x.glued && part(l.t.chars().last()) && part(x.t.chars().next()) => l.t += &x.t,
            _ => out.push(x),
        }
    }
    out
}
fn replaced(w: Vec<Word>, rules: &[Rule]) -> Vec<Word> {
    let mut out = Vec::with_capacity(w.len());
    let mut i = 0;
    'next: while i < w.len() {
        for r in rules {
            if r.part == 0 {
                if !r.from.is_empty() && i + r.from.len() <= w.len() && r.from.iter().zip(&w[i..]).all(|(a, b)| same(&a.t, &b.t)) {
                    for (k, t) in r.to.iter().enumerate() {
                        out.push(Word { t: t.t.clone(), line: w[i].line, glued: if k == 0 { w[i].glued } else { t.glued }, comma: if k == 0 { w[i].comma } else { t.comma } });
                    }
                    i += r.from.len();
                    if r.to.is_empty() && i < w.len() {
                        let mut next = w[i].clone();
                        next.glued = next.glued && w[i - r.from.len()].glued;
                        // go on with the changed word
                        let mut rest = vec![next];
                        rest.extend_from_slice(&w[i + 1..]);
                        out.extend(replaced(rest, rules));
                        return out;
                    }
                    continue 'next;
                }
            } else {
                let (from, to) = (&r.from[0].t, r.to.first().map_or("", |x| &x.t));
                let t = &w[i].t;
                if t.len() > from.len() - (r.part == 0) as usize && !t.starts_with(['"', '\'']) {
                    let new = if r.part == 1 && t.get(..from.len()).is_some_and(|p| p.eq_ignore_ascii_case(from)) {
                        Some(format!("{to}{}", &t[from.len()..]))
                    } else if r.part == 2 && t.get(t.len() - from.len()..).is_some_and(|p| p.eq_ignore_ascii_case(from)) {
                        Some(format!("{}{to}", &t[..t.len() - from.len()]))
                    } else {
                        None
                    };
                    if let Some(t) = new {
                        out.push(Word { t, line: w[i].line, glued: w[i].glued, comma: w[i].comma });
                        i += 1;
                        continue 'next;
                    }
                }
            }
        }
        out.push(w[i].clone());
        i += 1;
    }
    out
}

fn is(w: &[Word], i: usize, t: &str) -> bool {
    w.get(i).is_some_and(|x| x.t.eq_ignore_ascii_case(t))
}
fn pseudo(w: &[Word], i: &mut usize) -> Res<Vec<Word>> {
    let start = *i + 1;
    let mut e = start;
    while e < w.len() && w[e].t != "==" {
        e += 1;
    }
    if e >= w.len() {
        return Err(format!("line {}: pseudo-text without an end", w[*i].line));
    }
    *i = e + 1;
    let mut v = w[start..e].to_vec();
    if let Some(f) = v.first_mut() {
        f.glued = false;
    }
    Ok(v)
}
fn rules(w: &[Word], i: &mut usize) -> Res<Vec<Rule>> {
    let mut out = vec![];
    while *i < w.len() && w[*i].t != "." {
        let mut part = 0;
        if is(w, *i, "LEADING") {
            part = 1;
            *i += 1;
        } else if is(w, *i, "TRAILING") {
            part = 2;
            *i += 1;
        }
        let mut side = |i: &mut usize| -> Res<Vec<Word>> {
            if is(w, *i, "==") {
                return pseudo(w, i);
            }
            // A word, a literal, or an identifier with its qualifiers and subscripts
            let mut v = vec![w.get(*i).cloned().ok_or("REPLACING ends too early")?];
            *i += 1;
            while is(w, *i, "OF") || is(w, *i, "IN") || w.get(*i).is_some_and(|x| x.t == "(" ) {
                if is(w, *i, "(") {
                    while *i < w.len() && w[*i].t != ")" {
                        v.push(w[*i].clone());
                        *i += 1;
                    }
                    v.extend(w.get(*i).cloned());
                    *i += 1;
                } else {
                    v.extend_from_slice(&w[*i..(*i + 2).min(w.len())]);
                    *i += 2;
                }
            }
            Ok(v)
        };
        let from = side(i)?;
        if !is(w, *i, "BY") {
            return Err(format!("line {}: BY is missing", w[(*i).min(w.len() - 1)].line));
        }
        *i += 1;
        let to = side(i)?;
        if from.is_empty() || part > 0 && from.len() != 1 {
            return Err("REPLACING needs something to replace".into());
        }
        out.push(Rule { from, to, part });
    }
    Ok(out)
}

fn copies(host: &mut dyn Host, src: &str, free: &mut bool, debugging: bool, depth: usize) -> Res<Vec<Word>> {
    if depth > 30 {
        return Err("COPY goes round in a circle".into());
    }
    let mut w = vec![];
    for (n, l) in lines(src, free, debugging) {
        words_of(n, &l, &mut w)?;
    }
    let mut out = Vec::with_capacity(w.len());
    let mut i = 0;
    while i < w.len() {
        if !is(&w, i, "COPY") {
            out.push(w[i].clone());
            i += 1;
            continue;
        }
        let line = w[i].line;
        let name = w.get(i + 1).ok_or("COPY without a name")?.t.clone();
        i += 2;
        let mut dir = None;
        if is(&w, i, "OF") || is(&w, i, "IN") {
            dir = w.get(i + 1).map(|x| x.t.trim_matches(['"', '\'']).to_string());
            i += 2;
        }
        if is(&w, i, "SUPPRESS") {
            i += 1;
            if is(&w, i, "PRINTING") {
                i += 1;
            }
        }
        let mut r = vec![];
        if is(&w, i, "REPLACING") {
            i += 1;
            r = rules(&w, &mut i)?;
        }
        if !is(&w, i, ".") {
            return Err(format!("line {line}: COPY {name} doesn't end with a period"));
        }
        i += 1;
        let plain = name.trim_matches(['"', '\'']).to_string();
        let mut found = None;
        'look: for base in [plain.clone(), plain.to_ascii_lowercase(), plain.to_ascii_uppercase()] {
            for ext in ["", ".cpy", ".cbl", ".cob", ".CPY", ".CBL", ".COB"] {
                for d in [dir.as_deref(), None] {
                    let path = format!("{}{base}{ext}", d.map_or(String::new(), |d| format!("{d}/")));
                    if let Some(b) = host.read(&path) {
                        found = Some(b);
                        break 'look;
                    }
                }
            }
        }
        let Some(b) = found else { return Err(format!("line {line}: there is no copybook {plain}")) };
        let mut f = *free;
        let inner = copies(host, &latin1(&b), &mut f, debugging, depth + 1)?;
        out.extend(replace(inner, &r));
    }
    Ok(out)
}
/// Does the first line begin in the columns that fixed format keeps for line numbers?
fn looks_free(src: &str) -> bool {
    let Some(l) = src.split('\n').find(|l| !l.trim().is_empty() && !l.trim_start().starts_with(">>")) else { return false };
    let word = l.trim_start();
    let at = l.len() - word.len();
    at < 7 && (word.starts_with("*>") || word.starts_with(|c: char| c.is_ascii_alphabetic()) && !(l.len() > 6 && l.is_char_boundary(6) && matches!(l.as_bytes()[6], b'*' | b'/') && !l[..6].contains(' ')))
}
pub fn latin1(b: &[u8]) -> String {
    b.iter().map(|&c| c as char).collect()
}

pub fn read(host: &mut dyn Host, src: &[u8]) -> Res<Vec<Word>> {
    let src = latin1(src);
    let debugging = src.to_ascii_uppercase().contains("WITH DEBUGGING MODE");
    let mut free = looks_free(&src);
    let w = copies(host, &src, &mut free, debugging, 0)?;
    // REPLACE
    let mut out = Vec::with_capacity(w.len());
    let (mut i, mut on, mut from) = (0, vec![], 0);
    let mut start = 0;
    let _ = &mut from;
    while i < w.len() {
        if is(&w, i, "REPLACE") && (i == 0 || w[i - 1].t == "." || is(&w, i + 1, "==") || is(&w, i + 1, "OFF")) {
            out.extend(replace(w[start..i].to_vec(), &on));
            i += 1;
            if is(&w, i, "ALSO") {
                i += 1;
            }
            on = if is(&w, i, "OFF") {
                i += 1;
                vec![]
            } else {
                rules(&w, &mut i)?
            };
            i += 1; // the period
            start = i;
        } else {
            i += 1;
        }
    }
    out.extend(replace(w[start.min(w.len())..].to_vec(), &on));
    Ok(out)
}

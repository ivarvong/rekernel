// SPDX-License-Identifier: MIT
//! From source files to words: fixed and free format, continuation, comments, COPY and REPLACE.
use crate::Host;
use std::collections::HashMap;

#[derive(Clone, Debug)]
pub struct Word {
    pub t: String,
    pub line: u32,
    pub glued: bool, // no space before it
    pub comma: bool, // a comma before it
}
pub type Res<T> = Result<T, String>;

/// What the directives have set so far. A copybook sees it and may change it.
#[derive(Default)]
struct State {
    free: bool,
    debugging: bool,
    defs: HashMap<String, String>, // >>DEFINE: a number, or a literal with its quotes
}
impl State {
    /// The condition of >>IF: a name IS [NOT] DEFINED, or a comparison of two values.
    fn holds(&self, line: u32, d: &str) -> Res<bool> {
        let bad = || format!("line {line}: this condition isn't understood");
        let mut w = vec![];
        words_of(line, d, &mut w)?;
        let mut t: Vec<String> = w.iter().map(|x| if x.t.starts_with(['"', '\'']) { x.t.clone() } else { x.t.to_ascii_uppercase() }).collect();
        t.retain(|x| !matches!(x.as_str(), "IS" | "THAN" | "TO"));
        if t.is_empty() {
            return Err(bad());
        }
        if t[0] == "NOT" {
            return Err(bad());
        }
        let left = t.remove(0);
        let not = t.first().is_some_and(|x| x == "NOT");
        if not {
            t.remove(0);
        }
        if t.first().is_some_and(|x| matches!(x.as_str(), "DEFINED" | "SET")) && t.len() == 1 {
            return Ok(self.defs.contains_key(&left) != not);
        }
        if t.len() < 2 {
            return Err(bad());
        }
        let right = t.pop().unwrap();
        let value = |x: &String| if x.starts_with(['"', '\'']) || x.parse::<f64>().is_ok() { Some(x.clone()) } else { self.defs.get(x).cloned() };
        let op = t.join(" ");
        let (Some(a), Some(b)) = (value(&left), value(&right)) else { return Ok(false) };
        let c = match (a.parse::<f64>(), b.parse::<f64>()) {
            (Ok(a), Ok(b)) => a.partial_cmp(&b),
            (Err(_), Err(_)) => Some(a.trim_matches(['"', '\'']).cmp(b.trim_matches(['"', '\'']))),
            _ => return Ok(false),
        };
        let Some(c) = c else { return Ok(false) };
        let r = match op.as_str() {
            "=" | "EQUAL" | "EQUALS" => c.is_eq(),
            "<>" => c.is_ne(),
            ">" | "GREATER" => c.is_gt(),
            "<" | "LESS" => c.is_lt(),
            ">=" | "GREATER OR EQUAL" => c.is_ge(),
            "<=" | "LESS OR EQUAL" => c.is_le(),
            _ => return Err(bad()),
        };
        Ok(r != not)
    }
}
const ENTRIES: &[&str] = &["AUTHOR", "INSTALLATION", "DATE-WRITTEN", "DATE-COMPILED", "DATE-MODIFIED", "SECURITY", "REMARKS"];

/// Lines without comments, continued ones joined, and only those that the directives let through.
fn lines(src: &str, st: &mut State) -> Res<Vec<(u32, String)>> {
    let mut out: Vec<(u32, String)> = vec![];
    let mut width = 0; // of the last line, before it was joined
    let mut ifs: Vec<(bool, bool, bool)> = vec![]; // on now, was on already, ELSE seen
    let (mut ident, mut entry) = (false, false);
    let mut joins = false; // a free line that ends in "-
    for (n, raw) in src.split('\n').enumerate() {
        let n = n as u32 + 1;
        let mut raw = raw.trim_end_matches('\r').to_string();
        while let Some(p) = raw.find('\t') {
            // To the next stop, one in eight columns
            let at = raw[..p].chars().count();
            raw.replace_range(p..p + 1, &" ".repeat(8 - at % 8));
        }
        let t = raw.trim_start();
        let inner = raw.get(6..).unwrap_or("").trim_start();
        let directive = t.strip_prefix(">>").or_else(|| if st.free { None } else { inner.strip_prefix(">>") }).or_else(|| {
            let d = if st.free { t } else { inner }.strip_prefix('$')?;
            let w: String = d.trim_start().chars().take_while(|c| c.is_ascii_alphabetic()).collect::<String>().to_ascii_uppercase();
            matches!(w.as_str(), "SET" | "IF" | "ELSE" | "ELIF" | "END").then_some(d)
        });
        if let Some(d) = directive {
            let d = strip_comment(d);
            let d = d.trim();
            let (word, rest) = d.split_once(|c: char| c.is_whitespace()).unwrap_or((d, ""));
            let word = word.to_ascii_uppercase();
            let on = ifs.iter().all(|x| x.0);
            match word.as_str() {
                "IF" => {
                    let c = on && st.holds(n, rest)?;
                    ifs.push((c, c || !on, false));
                }
                "ELIF" | "ELSE" => {
                    let Some(top) = ifs.pop() else { return Err(format!("line {n}: {word} without IF")) };
                    if top.2 {
                        return Err(format!("line {n}: {word} after ELSE"));
                    }
                    let c = !top.1 && (word == "ELSE" || st.holds(n, rest)?);
                    ifs.push((c, top.1 || c, word == "ELSE"));
                }
                "END-IF" | "END" => {
                    ifs.pop().ok_or(format!("line {n}: {word} without IF"))?;
                }
                _ if !on => {}
                "DEFINE" => {
                    let mut w = vec![];
                    words_of(n, rest, &mut w)?;
                    w.retain(|x| !x.t.eq_ignore_ascii_case("CONSTANT"));
                    let name = w.first().map_or(String::new(), |x| x.t.to_ascii_uppercase());
                    let v = if w.get(1).is_some_and(|x| x.t.eq_ignore_ascii_case("AS")) { w.get(2) } else { w.get(1) };
                    match v.map(|x| x.t.clone()) {
                        Some(v) if v.eq_ignore_ascii_case("OFF") => {
                            st.defs.remove(&name);
                        }
                        Some(v) => {
                            let over = w.last().is_some_and(|x| x.t.eq_ignore_ascii_case("OVERRIDE"));
                            if !over && st.defs.get(&name).is_some_and(|o| *o != v) {
                                return Err(format!("line {n}: {name} is defined already"));
                            }
                            st.defs.insert(name, v);
                        }
                        None => return Err(format!("line {n}: DEFINE needs a name and a value")),
                    }
                }
                "SET" | "SOURCE" => {
                    let d = rest.to_ascii_uppercase();
                    let mut w = vec![];
                    words_of(n, rest, &mut w)?;
                    if w.first().is_some_and(|x| x.t.eq_ignore_ascii_case("CONSTANT")) && w.len() > 2 {
                        st.defs.insert(w[1].t.to_ascii_uppercase(), w[2].t.clone());
                    } else if d.contains("FREE") {
                        st.free = true;
                    } else if d.contains("FIXED") {
                        st.free = false;
                    }
                }
                _ => {}
            }
            continue;
        }
        if ifs.iter().any(|x| !x.0) {
            continue;
        }
        // The IDENTIFICATION DIVISION holds entries that are only comments
        let first = |s: &str| s.trim_start().chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '-').collect::<String>().to_ascii_uppercase();
        let text = if st.free { raw.clone() } else { raw.chars().skip(7).take(65).collect() };
        let plain = st.free || raw.chars().nth(6) == Some(' ');
        let word = first(&text);
        if plain && !word.is_empty() {
            if entry {
                let goes_on = if st.free { !(ENTRIES.contains(&word.as_str()) || matches!(word.as_str(), "ENVIRONMENT" | "DATA" | "PROCEDURE" | "IDENTIFICATION" | "ID" | "PROGRAM-ID" | "END")) } else { text.chars().take(4).all(|c| c == ' ') };
                if goes_on {
                    continue;
                }
                entry = false;
            }
            match word.as_str() {
                "IDENTIFICATION" | "ID" | "PROGRAM-ID" => ident = true,
                "ENVIRONMENT" | "DATA" | "PROCEDURE" => ident = false,
                w if ident && ENTRIES.contains(&w) => {
                    entry = true;
                    out.push((n, format!("{w}.")));
                    continue;
                }
                _ => {}
            }
        }
        if st.free {
            if t.starts_with("*>") || t.is_empty() {
                continue;
            }
            let mut l = strip_comment(&raw);
            let end = l.trim_end().len();
            let more = l[..end].ends_with("\"-") || l[..end].ends_with("'-");
            if more {
                l.truncate(end - 2);
            }
            // "abc"- goes on with the literal that begins the next line
            if joins && let Some(last) = out.last_mut() {
                last.1 += l.trim_start().strip_prefix(['"', '\'']).unwrap_or(l.trim_start());
            } else {
                out.push((n, l));
            }
            joins = more;
            continue;
        }
        let b: Vec<char> = raw.chars().collect();
        if b.len() < 7 {
            continue;
        }
        let body: String = b[7..b.len().min(72)].iter().collect();
        match b[6] {
            '*' | '/' => continue,
            'D' | 'd' if !st.debugging => continue,
            'D' | 'd' | ' ' => {}
            '-' => {
                if let Some(last) = out.last_mut() {
                    let rest = body.trim_start();
                    if let Some(q) = open_quote(&last.1) {
                        // The literal went on to column 72
                        last.1.extend(std::iter::repeat_n(' ', 65usize.saturating_sub(width)));
                        let Some(rest) = rest.strip_prefix(q) else { return Err(format!("line {n}: a literal goes on without its quote")) };
                        last.1 += rest;
                    } else {
                        let keep = last.1.trim_end().len();
                        last.1.truncate(keep);
                        match last.1.chars().last() {
                            Some(q) if matches!(q, '"' | '\'') && rest.starts_with(q) => {
                                last.1.pop();
                                last.1 += &rest[1..];
                            }
                            _ => last.1 += rest,
                        }
                    }
                    width = body.chars().count();
                    let s = strip_comment(&last.1);
                    last.1 = s;
                }
                continue;
            }
            c => return Err(format!("line {n}: {c} in column 7")),
        }
        if body.trim().is_empty() {
            continue;
        }
        width = body.chars().count();
        out.push((n, strip_comment(&body)));
    }
    if !ifs.is_empty() {
        return Err("an IF directive has no END-IF".into());
    }
    Ok(out)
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
        let side = |i: &mut usize| -> Res<Vec<Word>> {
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

fn copies(host: &mut dyn Host, src: &str, st: &mut State, depth: usize) -> Res<Vec<Word>> {
    if depth > 30 {
        return Err("COPY goes round in a circle".into());
    }
    let mut w = vec![];
    for (n, l) in lines(src, st)? {
        words_of(n, &l, &mut w)?;
    }
    for k in 2..w.len() {
        // 01 name CONSTANT FROM a name that >>DEFINE set
        if is(&w, k - 2, "CONSTANT")
            && is(&w, k - 1, "FROM")
            && let Some(v) = st.defs.get(&w[k].t.to_ascii_uppercase())
        {
            w[k - 1].t = "AS".into();
            w[k].t = v.clone();
        }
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
        let free = st.free;
        let inner = copies(host, &latin1(&b), st, depth + 1)?;
        st.free = free;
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
    let mut st = State { free: looks_free(&src), debugging, ..Default::default() };
    let w = copies(host, &src, &mut st, 0)?;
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

// SPDX-License-Identifier: MIT
//! Files: sequential and line sequential ones byte for byte as GnuCOBOL writes them, relative and indexed ones in a format of our own.
use crate::Host;
use crate::ir::{Access, FileDef, Mode, Org, Rel};
use std::collections::BTreeMap;

#[derive(Default)]
pub struct File {
    pub name: String,
    pub mode: Option<Mode>,
    pub locked: bool,
    data: Vec<u8>,
    pos: usize,
    dirty: bool,
    last: Option<usize>, // where the record that was read last begins
    last_len: usize,
    end: i8, // 1 after the end was met, -1 after the beginning
    absent: bool, // an OPTIONAL file that isn't there
    /// Relative: by number. Indexed: by a number that grows, so that duplicates keep their order.
    recs: BTreeMap<u64, Vec<u8>>,
    /// Indexed: one map for each key, from the key and the number to nothing
    keys: Vec<BTreeMap<(Vec<u8>, u64), ()>>,
    /// The highest number that was ever used
    serial: u64,
    /// The position for the next sequential READ: the key, the number, and whether that one itself comes next
    at: Option<(usize, Vec<u8>, u64, bool)>,
    current: Option<u64>,
    /// Relative: another statement than READ or START moved the position. PREVIOUS then goes forward, as in GnuCOBOL
    moved: bool,
    last_key: Option<Vec<u8>>,
    pub lines: i32, // LINAGE: the line on the page
    pub top: bool,  // LINAGE: the first top margin is still to come
    pub nl: bool,   // the last record has no line end yet
}

pub struct Keys {
    pub spans: Vec<(usize, usize, bool)>, // offset in the record, length, duplicates
}

fn key(rec: &[u8], s: &(usize, usize, bool)) -> Vec<u8> {
    let mut k: Vec<u8> = rec.get(s.0..rec.len().min(s.0 + s.1)).unwrap_or(&[]).to_vec();
    k.resize(s.1, b' ');
    k
}

const MAGIC: &[u8] = b"rekernel cobol file 1\n";

impl File {
    pub fn is_open(&self) -> bool {
        self.mode.is_some()
    }

    pub fn open(&mut self, host: &mut dyn Host, d: &FileDef, name: &str, mode: Mode, k: &Keys) -> &'static str {
        if self.locked {
            return "38";
        }
        if self.is_open() {
            return "41";
        }
        let old = if d.term {
            let mut b = vec![];
            while mode == Mode::Input
                && let Some(l) = host.line()
            {
                b.extend(l);
                b.push(b'\n');
            }
            Some(b)
        } else {
            host.read(name)
        };
        let mut status = "00";
        let content = match (mode, old) {
            (Mode::Output, _) => vec![],
            (_, Some(b)) => b,
            (Mode::Input, None) => {
                if !d.optional {
                    return "35";
                }
                status = "05";
                vec![]
            }
            (_, None) => {
                if !d.optional {
                    return "35";
                }
                status = "05";
                vec![]
            }
        };
        *self = File { name: name.into(), mode: Some(mode), locked: false, ..Default::default() };
        self.keys = k.spans.iter().map(|_| BTreeMap::new()).collect();
        if matches!(d.org, Org::Rel | Org::Idx) {
            if !content.is_empty() {
                if !content.starts_with(MAGIC) {
                    self.mode = None;
                    return "39";
                }
                let mut p = MAGIC.len() + 8;
                self.serial = content.get(p - 8..p).map_or(0, |b| u64::from_le_bytes(b.try_into().unwrap()));
                while p + 12 <= content.len() {
                    let n = u64::from_le_bytes(content[p..p + 8].try_into().unwrap());
                    let l = u32::from_le_bytes(content[p + 8..p + 12].try_into().unwrap()) as usize;
                    p += 12;
                    let r = content[p..(p + l).min(content.len())].to_vec();
                    p += l;
                    for (i, s) in k.spans.iter().enumerate() {
                        self.keys[i].insert((key(&r, s), n), ());
                    }
                    self.serial = self.serial.max(n);
                    self.recs.insert(n, r);
                }
            }
        } else {
            self.data = content;
            if mode == Mode::Extend {
                self.pos = self.data.len();
            }
        }
        self.absent = status == "05" && mode == Mode::Input;
        self.dirty = mode == Mode::Output || status == "05" && mode != Mode::Input;
        if self.dirty && !self.save(host, d) {
            self.mode = None;
            return if mode == Mode::Output { "30" } else { "35" };
        }
        self.lines = 0;
        status
    }

    fn save(&mut self, host: &mut dyn Host, d: &FileDef) -> bool {
        self.dirty = false;
        if matches!(d.org, Org::Rel | Org::Idx) {
            let mut out = MAGIC.to_vec();
            out.extend(self.serial.to_le_bytes());
            for (n, r) in &self.recs {
                out.extend(n.to_le_bytes());
                out.extend((r.len() as u32).to_le_bytes());
                out.extend(r);
            }
            host.write(&self.name, &out)
        } else if d.term {
            host.out(&self.data);
            self.data.clear();
            self.pos = 0;
            true
        } else {
            host.write(&self.name, &self.data)
        }
    }
    pub fn name(&self) -> &str {
        &self.name
    }
    pub fn flush(&mut self, host: &mut dyn Host, d: &FileDef) {
        if self.is_open() && self.dirty {
            self.save(host, d);
        }
    }
    pub fn reload(&mut self, host: &mut dyn Host) {
        if let Some(b) = host.read(&self.name)
            && b.len() > self.data.len()
        {
            self.data = b;
            self.end = 0;
        }
    }
    /// What goes to the terminal goes at once.
    pub fn show(&mut self, host: &mut dyn Host, d: &FileDef) {
        if d.term && self.dirty {
            self.save(host, d);
        }
    }
    pub fn close(&mut self, host: &mut dyn Host, d: &FileDef, lock: bool) -> &'static str {
        if !self.is_open() {
            return "42";
        }
        if std::mem::take(&mut self.nl) {
            self.pos = self.data.len();
            self.put(b"\n");
        }
        if self.dirty {
            self.save(host, d);
        }
        self.mode = None;
        self.locked = lock;
        "00"
    }

    fn put(&mut self, b: &[u8]) {
        self.dirty = true;
        if self.pos >= self.data.len() {
            self.data.extend_from_slice(b);
        } else {
            let e = (self.pos + b.len()).min(self.data.len());
            let n = e - self.pos;
            self.data[self.pos..e].copy_from_slice(&b[..n]);
            self.data.extend_from_slice(&b[n..]);
        }
        self.pos += b.len();
    }
    pub fn raw(&mut self, b: &[u8]) {
        self.put(b)
    }

    // ------------------------------------------------------------ sequential

    /// The next record into `rec`; the length that was read.
    pub fn read_seq(&mut self, d: &FileDef, rec: &mut [u8]) -> (&'static str, usize) {
        match self.mode {
            Some(Mode::Input | Mode::IO) => {}
            _ => return ("47", 0),
        }
        if self.end != 0 {
            self.last = None;
            return ("46", 0);
        }
        if self.pos >= self.data.len() {
            self.end = 1;
            self.last = None;
            return ("10", 0);
        }
        let start = self.pos;
        let max = rec.len();
        if d.org == Org::Line {
            let nl = self.data[start..].iter().position(|&c| c == b'\n').map(|p| start + p);
            let mut e = nl.unwrap_or(self.data.len());
            let mut next = nl.map_or(self.data.len(), |p| p + 1);
            if nl.is_some() && e > start && self.data[e - 1] == b'\r' {
                e -= 1;
            }
            let mut status = "00";
            if e - start > max {
                e = start + max;
                next = e;
                status = "06";
            }
            let n = e - start;
            rec[..n].copy_from_slice(&self.data[start..e]);
            rec[n..].fill(b' ');
            if rec[..n].iter().any(|&c| c < b' ') {
                status = "09";
            }
            self.pos = next;
            self.last = Some(start);
            self.last_len = n;
            return (status, n);
        }
        if d.min != d.max {
            if start + 4 > self.data.len() {
                self.end = 1;
                return ("10", 0);
            }
            let n = (self.data[start] as usize) << 8 | self.data[start + 1] as usize;
            let e = (start + 4 + n).min(self.data.len());
            let got = (e - start - 4).min(max);
            // The rest of the record area stays as it was
            rec[..got].copy_from_slice(&self.data[start + 4..start + 4 + got]);
            self.pos = e;
            self.last = Some(start + 4);
            self.last_len = n;
            return (if n > max { "04" } else { "00" }, got);
        }
        let e = (start + max).min(self.data.len());
        rec[..e - start].copy_from_slice(&self.data[start..e]);
        self.pos = e;
        self.last = Some(start);
        self.last_len = e - start;
        ("00", e - start)
    }

    pub fn write_seq(&mut self, d: &FileDef, rec: &[u8]) -> &'static str {
        match self.mode {
            Some(Mode::Output | Mode::Extend) => {}
            _ => return "48",
        }
        if d.org == Org::Line || d.linage.is_some() {
            let n = rec.iter().rposition(|&c| c != b' ').map_or(0, |p| p + 1);
            if d.org == Org::Line && rec[..n].iter().any(|&c| c < b' ') {
                return "71";
            }
            self.put(&rec[..n]);
        } else if d.min != d.max {
            self.put(&[(rec.len() >> 8) as u8, rec.len() as u8, 0, 0]);
            self.put(rec);
        } else {
            self.put(rec);
            if rec.len() < d.max as usize {
                self.put(&vec![b' '; d.max as usize - rec.len()]);
            }
        }
        "00"
    }
    pub fn rewrite_seq(&mut self, d: &FileDef, rec: &[u8]) -> &'static str {
        if self.mode != Some(Mode::IO) {
            return "49";
        }
        let Some(at) = self.last.take() else { return "43" };
        if d.org == Org::Line {
            let n = rec.iter().rposition(|&c| c != b' ').map_or(0, |p| p + 1);
            if n > self.last_len {
                return "44";
            }
            let mut r = rec[..n].to_vec();
            r.resize(self.last_len, b' ');
            self.data[at..at + r.len()].copy_from_slice(&r);
        } else {
            if rec.len() != self.last_len && d.min != d.max {
                return "44";
            }
            let n = rec.len().min(self.data.len() - at);
            self.data[at..at + n].copy_from_slice(&rec[..n]);
        }
        self.dirty = true;
        "00"
    }

    // ------------------------------------------------------------ relative and indexed

    /// Sequential READ. Answers with the record and its number.
    pub fn read_next(&mut self, back: bool) -> (&'static str, Option<(Vec<u8>, u64)>) {
        if !matches!(self.mode, Some(Mode::Input | Mode::IO)) {
            return ("47", None);
        }
        let way = if back { -1 } else { 1 };
        if self.end == way || self.absent && self.end != 0 {
            self.current = None;
            return ("46", None);
        }
        let found = if self.keys.is_empty() {
            // Relative
            let (n, inclusive) = self.at.as_ref().map_or((0, true), |a| (a.2, a.3));
            if back && self.at.is_some() && !self.moved {
                if inclusive { self.recs.range(..=n).next_back() } else { self.recs.range(..n).next_back() }.map(|(n, r)| (0, vec![], *n, r.clone()))
            } else {
                if inclusive { self.recs.range(n..).next() } else { self.recs.range(n + 1..).next() }.map(|(n, r)| (0, vec![], *n, r.clone()))
            }
        } else {
            let (k, v, n, inclusive) = self.at.clone().unwrap_or((0, vec![], 0, true));
            let m = &self.keys[k];
            let hit = if back {
                if inclusive { m.range(..=(v, n)).next_back() } else { m.range(..(v, n)).next_back() }
            } else if inclusive {
                m.range((v, n)..).next()
            } else {
                m.range((std::ops::Bound::Excluded((v, n)), std::ops::Bound::Unbounded)).next()
            };
            hit.map(|((v, n), _)| (k, v.clone(), *n, self.recs[n].clone()))
        };
        match found {
            Some((k, v, n, r)) => {
                self.at = Some((k, v, n, false));
                self.moved = false;
                self.current = Some(n);
                self.last_key = self.keys.first().map(|_| vec![]);
                ("00", Some((r, n)))
            }
            None => {
                self.end = way;
                // The other way, the record at the edge comes next
                if let Some(a) = &mut self.at {
                    a.3 = true;
                }
                self.current = None;
                ("10", None)
            }
        }
    }
    pub fn read_key(&mut self, k: usize, v: &[u8], num: u64) -> (&'static str, Option<(Vec<u8>, u64)>) {
        if !matches!(self.mode, Some(Mode::Input | Mode::IO)) {
            return ("47", None);
        }
        if self.absent && self.end == 0 {
            self.end = 1;
            return ("10", None);
        }
        let end = std::mem::take(&mut self.end);
        let n = if self.keys.is_empty() { self.recs.contains_key(&num).then_some(num) } else { self.keys[k].range((v.to_vec(), 0)..).next().filter(|x| x.0.0 == v).map(|x| x.0.1) };
        match n {
            Some(n) => {
                self.at = Some((k, v.to_vec(), n, false));
                self.moved = false;
                self.current = Some(n);
                ("00", Some((self.recs[&n].clone(), n)))
            }
            None => {
                self.current = None;
                self.end = end;
                self.move_to(num);
                ("23", None)
            }
        }
    }
    pub fn write_key(&mut self, d: &FileDef, k: &Keys, rec: &[u8], num: Option<u64>) -> (&'static str, u64) {
        if d.access == Access::Seq {
            self.current = None;
        }
        match self.mode {
            Some(Mode::Output | Mode::Extend) => {}
            Some(Mode::IO) if d.access != Access::Seq => {}
            _ => return ("48", 0),
        }
        if d.org == Org::Rel {
            let n = match num {
                Some(n) => n,
                None => self.recs.last_key_value().map_or(0, |x| *x.0) + 1,
            };
            if n == 0 {
                return ("24", 0);
            }
            self.move_to(n);
            if self.recs.contains_key(&n) {
                return ("22", n);
            }
            self.recs.insert(n, rec.to_vec());
            self.serial = self.serial.max(n);
            self.move_to(n);
            self.dirty = true;
            return ("00", n);
        }
        let main = key(rec, &k.spans[0]);
        if d.access == Access::Seq {
            if let Some(l) = &self.last_key
                && !l.is_empty()
                && (main < *l || main == *l && self.mode == Some(Mode::Output))
            {
                return ("21", 0);
            }
            self.last_key = Some(main.clone());
        }
        let taken = if d.access == Access::Seq && self.mode == Some(Mode::Output) { "21" } else { "22" };
        if self.has(0, &main, None) {
            return (taken, 0);
        }
        for (i, s) in k.spans.iter().enumerate().skip(1) {
            if self.has(i, &key(rec, s), None) {
                if !s.2 {
                    return (taken, 0);
                }
            }
        }
        self.serial += 1;
        let n = self.serial;
        for (i, s) in k.spans.iter().enumerate() {
            self.keys[i].insert((key(rec, s), n), ());
        }
        self.recs.insert(n, rec.to_vec());
        self.dirty = true;
        ("00", n)
    }
    fn move_to(&mut self, n: u64) {
        if self.keys.is_empty() && n > 0 && n <= self.serial {
            self.at = Some((0, vec![], n, false));
            self.moved = true;
        }
    }
    fn has(&self, k: usize, v: &[u8], but: Option<u64>) -> bool {
        self.keys[k].range((v.to_vec(), 0)..).take_while(|x| x.0.0 == v).any(|x| Some(x.0.1) != but)
    }
    fn target(&self, d: &FileDef, k: &Keys, rec: &[u8], num: Option<u64>) -> Result<u64, &'static str> {
        if self.mode != Some(Mode::IO) {
            return Err("49");
        }
        if d.access == Access::Seq {
            let Some(n) = self.current else { return Err("43") };
            return Ok(n);
        }
        if d.org == Org::Rel {
            let n = num.unwrap_or(0);
            if n == 0 {
                return Err("24");
            }
            return if self.recs.contains_key(&n) { Ok(n) } else { Err("23") };
        }
        let v = key(rec, &k.spans[0]);
        self.keys[0].range((v.clone(), 0)..).next().filter(|x| x.0.0 == v).map(|x| x.0.1).ok_or("23")
    }
    pub fn rewrite_key(&mut self, d: &FileDef, k: &Keys, rec: &[u8], num: Option<u64>) -> &'static str {
        let n = match self.target(d, k, rec, num) {
            Ok(n) => n,
            // GnuCOBOL looks at the other keys first, and says 21 for a record that isn't there
            Err("23") if d.org == Org::Idx => return if (1..k.spans.len()).any(|i| !k.spans[i].2 && self.has(i, &key(rec, &k.spans[i]), None)) { "22" } else { "21" },
            Err(e) => return e,
        };
        // With a new main key the old record counts as another one
        let same = k.spans.first().is_none_or(|s| key(rec, s) == key(&self.recs[&n], s));
        if d.org == Org::Rel {
            self.move_to(n);
            self.recs.insert(n, rec.to_vec());
            self.current = self.current.filter(|_| d.access != Access::Seq);
            self.dirty = true;
            return "00";
        }
        for (i, s) in k.spans.iter().enumerate().skip(1) {
            if self.has(i, &key(rec, s), same.then_some(n)) {
                if !s.2 {
                    return "22";
                }
            }
        }
        let old = self.recs[&n].clone();
        for (i, s) in k.spans.iter().enumerate() {
            let (a, b) = (key(&old, s), key(rec, s));
            if a != b {
                self.keys[i].remove(&(a, n));
                self.keys[i].insert((b, n), ());
            }
        }
        self.recs.insert(n, rec.to_vec());
        if d.access == Access::Seq {
            self.current = None;
        }
        self.dirty = true;
        "00"
    }
    pub fn delete(&mut self, d: &FileDef, k: &Keys, rec: &[u8], num: Option<u64>) -> &'static str {
        // Sequential access deletes what was read last, whatever the record says now
        let n = if d.access == Access::Seq && self.mode == Some(Mode::IO) {
            match self.current {
                Some(n) => n,
                None => return "43",
            }
        } else {
            match self.target(d, k, rec, num) {
                Ok(n) => n,
                // An empty slot below the highest one can be deleted again
                Err("23") if d.org == Org::Rel && num.is_some_and(|n| n <= self.serial) => num.unwrap(),
                Err(e) => return e,
            }
        };
        self.move_to(n);
        if let Some(old) = self.recs.remove(&n) {
            for (i, s) in k.spans.iter().enumerate() {
                self.keys[i].remove(&(key(&old, s), n));
            }
        }
        self.current = None;
        self.dirty = true;
        "00"
    }
    /// START: `v` is the key value, maybe shorter than the key.
    pub fn start(&mut self, k: usize, rel: Rel, v: &[u8], num: u64, first: i8) -> &'static str {
        if !matches!(self.mode, Some(Mode::Input | Mode::IO)) {
            return "47";
        }
        self.end = 0;
        self.absent = false;
        self.current = None;
        let hit: Option<(Vec<u8>, u64)> = if self.keys.is_empty() {
            let r = &self.recs;
            match (first, rel) {
                (1, _) => r.keys().next(),
                (-1, _) => r.keys().next_back(),
                (_, Rel::Eq) => r.get_key_value(&num).map(|x| x.0),
                (_, Rel::Ge) => r.range(num..).next().map(|x| x.0),
                (_, Rel::Gt) => r.range(num + 1..).next().map(|x| x.0),
                (_, Rel::Le) => r.range(..=num).next_back().map(|x| x.0),
                (_, Rel::Lt) => r.range(..num).next_back().map(|x| x.0),
                _ => None,
            }
            .map(|n| (vec![], *n))
        } else {
            let m = self.keys[k].keys();
            let l = v.len();
            let c = |x: &&(Vec<u8>, u64)| x.0[..l].cmp(v);
            use std::cmp::Ordering::*;
            let mut m = m;
            match (first, rel) {
                (1, _) => m.next(),
                (-1, _) => m.next_back(),
                (_, Rel::Eq) => m.find(|x| c(x) == Equal),
                (_, Rel::Ge) => m.find(|x| c(x) != Less),
                (_, Rel::Gt) => m.find(|x| c(x) == Greater),
                (_, Rel::Le) => m.rfind(|x| c(x) != Greater),
                (_, Rel::Lt) => m.rfind(|x| c(x) == Less),
                _ => None,
            }
            .cloned()
        };
        match hit {
            Some((v, n)) => {
                self.at = Some((k, v, n, true));
                self.moved = false;
                "00"
            }
            None => {
                self.at = None;
                self.end = 1;
                "23"
            }
        }
    }
}

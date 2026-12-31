// SPDX-License-Identifier: MIT
//! The machine: one memory for all programs, and the operations that the compiler made.
use crate::data::{default_fill, fig_byte, store_const};
use crate::field::*;
use crate::files::{File, Keys};
use crate::ir::*;
use crate::num::{Dec, Int, Round};
use crate::{Host, Stop};
use std::cmp::Ordering;
use std::collections::HashMap;
use std::rc::Rc;

pub type R<T> = Result<T, Stop>;

pub struct PFrame {
    exit: usize,
    ret: usize,
    exc: Option<u8>, // of the statement that a USE procedure interrupted
}
pub struct Frame {
    pub unit: usize,
    ip: usize,
    performs: Vec<PFrame>,
    temps: Vec<i64>,
    local: u32,
    links: Vec<(u32, u32)>,
    top: usize,
    ret: Option<(usize, usize, Rc<Attr>)>,
    /// The registers of the program that called, if this one has its own
    outer: Option<[u8; REGS]>,
}
/// RETURN-CODE, TALLY and the others lie from byte 64 on. Each program has its own; programs inside it share them.
const REGS: usize = 32;
pub struct SortFile {
    keys: Vec<SortKey>,
    order: Option<Rc<[u8; 256]>>,
    pub recs: Vec<Vec<u8>>,
    at: usize,
}
/// An operand: what it is, and its bytes.
pub struct V {
    pub a: Rc<Attr>,
    pub b: Vec<u8>,
}

pub struct Vm<'h> {
    pub p: Rc<Program>,
    pub host: &'h mut dyn Host,
    pub mem: Vec<u8>,
    links: Vec<u32>,
    pub frames: Vec<Frame>,
    pub files: Vec<File>,
    sorts: HashMap<usize, SortFile>,
    pub exc: u8,
    eop: bool,
    corr: Option<u8>,
    switches: [bool; 64],
    ready: Vec<bool>,
    alters: Vec<HashMap<usize, usize>>,
    pub reports: Vec<crate::vmrep::State>,
    pub suppress: bool,
    pub random: u64,
    env: String,
    pub steps: u64,
    by_name: HashMap<String, Vec<usize>>,
    text1: Rc<Attr>,
    last_status: String,
    /// The last exception, for FUNCTION EXCEPTION-STATUS and EXCEPTION-FILE
    pub why: &'static str,
    last_file: Option<usize>,
    regs: Vec<[u8; REGS]>,
    /// The last CALL found no program
    missing: bool,
    opening: Option<Mode>,
}

pub fn fail<T>(why: impl std::fmt::Display) -> R<T> {
    Err(Stop::Error(why.to_string()))
}

impl<'h> Vm<'h> {
    pub fn new(p: Rc<Program>, host: &'h mut dyn Host) -> Vm<'h> {
        let mut by_name: HashMap<String, Vec<usize>> = HashMap::new();
        for (i, u) in p.units.iter().enumerate().skip(1) {
            by_name.entry(u.name.clone()).or_default().push(i);
        }
        let mut vm = Vm {
            mem: vec![0; p.mem as usize],
            links: vec![0; p.links as usize],
            frames: vec![],
            files: p.files.iter().map(|_| File::default()).collect(),
            sorts: HashMap::new(),
            exc: 0,
            eop: false,
            corr: None,
            switches: [false; 64],
            ready: vec![false; p.units.len()],
            alters: p.units.iter().map(|u| u.alters.iter().copied().collect()).collect(),
            reports: p.reports.iter().map(crate::vmrep::State::new).collect(),
            suppress: false,
            random: 0,
            env: String::new(),
            steps: 0,
            by_name,
            text1: Rc::new(Attr::text(1)),
            last_status: String::new(),
            why: "",
            last_file: None,
            regs: vec![[0; REGS]; p.units.len()],
            missing: false,
            opening: None,
            host,
            p,
        };
        for (at, b) in &vm.p.units[0].init {
            vm.mem[*at as usize..*at as usize + b.len()].copy_from_slice(b);
        }
        vm
    }
    fn reset(&mut self, u: usize) {
        let p = self.p.clone();
        for (at, b) in &p.units[u].init {
            self.mem[*at as usize..*at as usize + b.len()].copy_from_slice(b);
        }
        self.alters[u] = p.units[u].alters.iter().copied().collect();
        self.ready[u] = true;
    }

    /// The exit status of the main program.
    pub fn main(&mut self) -> R<i32> {
        let main = self.p.main;
        self.enter(main, vec![], None)?;
        let r = self.run(0);
        match r {
            Ok(()) => Ok(self.return_code()),
            Err(Stop::Run(c)) => Ok(c),
            Err(e) => Err(e),
        }
    }
    pub fn finish(&mut self) {
        let p = self.p.clone();
        for (f, d) in self.files.iter_mut().zip(&p.files) {
            if f.is_open() {
                f.close(self.host, d, false);
            }
        }
    }
    pub fn return_code(&self) -> i32 {
        i32::from_le_bytes(self.mem[64..68].try_into().unwrap())
    }
    pub fn set_return_code(&mut self, c: i32) {
        self.mem[64..68].copy_from_slice(&c.to_le_bytes());
    }
    fn raise(&mut self, why: &'static str) {
        self.exc = 1;
        self.why = why;
    }
    /// What EXCEPTION-FILE gives: the status and name of the last file used, "00" if the last exception isn't one of files.
    pub fn why_file(&self) -> Vec<u8> {
        match self.last_file {
            Some(f) if self.why.starts_with("EC-I-O") => format!("{}{}", self.last_status, self.p.files[f].name).into_bytes(),
            _ => b"00".to_vec(),
        }
    }
    pub fn unit_name(&self, up: usize) -> String {
        self.frames.iter().rev().nth(up).map_or(String::new(), |f| self.p.units[f.unit].name.clone())
    }
    pub fn line(&self) -> Option<(String, u32)> {
        let f = self.frames.last()?;
        let u = &self.p.units[f.unit];
        Some((u.name.clone(), *u.lines.get(f.ip.saturating_sub(1))?))
    }

    // ------------------------------------------------------------ calls

    fn enter(&mut self, u: usize, args: Vec<Option<(usize, usize)>>, ret: Option<(usize, usize, Rc<Attr>)>) -> R<()> {
        let unit = self.p.units[u].clone();
        if self.frames.len() > 4000 {
            return fail("too many programs call each other");
        }
        if let Some(why) = &unit.broken {
            return fail(why);
        }
        if !self.ready[u] || unit.initial {
            self.reset(u);
            self.regs[u] = [0; REGS];
        }
        let mut outer = None;
        if unit.parent.is_none() {
            let now: &mut [u8; REGS] = (&mut self.mem[64..64 + REGS]).try_into().unwrap();
            outer = Some(*now);
            *now = self.regs[u];
        }
        let top = self.mem.len();
        let local = (top + 7) & !7;
        self.mem.resize(local, 0);
        self.mem.extend_from_slice(&unit.local);
        let mut links = vec![];
        for (k, (slot, pass, size, any)) in unit.params.iter().enumerate() {
            links.push((*slot, self.links[*slot as usize]));
            let mut at = args.get(k).copied().flatten().map_or(0, |a| a.0 as u32);
            if *pass == Pass::Value && at != 0 {
                // A copy of its own
                let n = (*size as usize).min(args[k].unwrap().1);
                let to = (self.mem.len() + 7) & !7;
                self.mem.resize(to + (*size as usize).max(16), 0);
                self.mem.copy_within(at as usize..at as usize + n, to);
                at = to as u32;
            }
            self.links[*slot as usize] = at;
            if let Some(o) = any {
                let n = args.get(k).copied().flatten().map_or(0, |a| a.1 as i32);
                self.mem[*o as usize..*o as usize + 4].copy_from_slice(&n.to_le_bytes());
            }
        }
        if let Some(Ref { base: Base::Link(slot), len, .. }) = &unit.returning {
            links.push((*slot, self.links[*slot as usize]));
            let to = (self.mem.len() + 7) & !7;
            self.mem.resize(to + *len as usize, 0);
            let a = unit.returning.as_ref().unwrap().attr.clone();
            default_fill(&a, &mut self.mem[to..to + *len as usize]);
            self.links[*slot as usize] = to as u32;
        }
        self.frames.push(Frame { unit: u, ip: unit.begin, performs: vec![], temps: vec![0; unit.temps], local: local as u32, links, top, ret, outer });
        Ok(())
    }
    fn leave(&mut self) -> R<()> {
        let u = self.frames.last().unwrap().unit;
        let unit = self.p.units[u].clone();
        let mut code_to = None;
        if let Some((at, len, a)) = self.frames.last().unwrap().ret.clone() {
            match &unit.returning {
                Some(r) => {
                    let (x, n) = self.at(r)?;
                    let b = self.mem[x..x + n].to_vec();
                    mov(&r.attr, &b, &a, &mut self.mem[at..at + len]);
                }
                None => code_to = Some((a, at, len)),
            }
        }
        let f = self.frames.pop().unwrap();
        self.exc = self.missing as u8;
        let code = self.return_code();
        if let Some(o) = f.outer {
            let own = self.mem[64..64 + REGS].try_into().unwrap();
            self.regs[u] = own;
            self.mem[64..64 + REGS].copy_from_slice(&o);
            if f.ret.is_none() {
                self.set_return_code(code);
            }
        }
        if let Some((a, at, len)) = code_to {
            encode(&a, &Dec::int(code as i128), Round::Trunc, false, &mut self.mem[at..at + len]);
        }
        for (s, a) in f.links {
            self.links[s as usize] = a;
        }
        self.mem.truncate(f.top);
        if unit.initial {
            self.close_files(u);
            self.ready[u] = false;
        }
        Ok(())
    }
    fn close_files(&mut self, u: usize) {
        let p = self.p.clone();
        for &f in &p.units[u].files {
            if self.files[f].is_open() {
                self.files[f].close(self.host, &p.files[f], false);
            }
        }
    }
    fn find_unit(&self, name: &str) -> Option<usize> {
        let l = self.by_name.get(name.trim())?;
        let me = self.frames.last().unwrap().unit;
        // A program that this one contains, then COMMON ones around, then the outer ones
        l.iter().copied().find(|&u| self.p.units[u].parent == Some(me)).or_else(|| {
            let mut at = self.p.units[me].parent;
            while let Some(a) = at {
                if let Some(u) = l.iter().copied().find(|&u| self.p.units[u].parent == Some(a) && (self.p.units[u].common || u == me)) {
                    return Some(u);
                }
                at = self.p.units[a].parent;
            }
            l.iter().copied().find(|&u| self.p.units[u].parent.is_none())
        })
    }
    fn call(&mut self, name: &Opnd, args: &[Arg], ret: &Option<Ref>, handled: bool) -> R<()> {
        let v = self.val(name)?;
        let n = String::from_utf8_lossy(&v.b).trim().to_string();
        let Some(u) = self.find_unit(&n) else {
            let before = self.return_code();
            if crate::routines::call(self, &n, args)? {
                if let Some(r) = ret {
                    let code = self.return_code();
                    self.store_dec(Dec::int(code as i128), r)?;
                    self.set_return_code(before);
                }
                return Ok(());
            }
            if handled {
                self.raise("EC-PROGRAM-NOT-FOUND");
                self.missing = true;
                return Ok(());
            }
            return fail(format!("module '{n}' not found"));
        };
        self.exc = 0;
        self.missing = false;
        let ret = match ret {
            Some(r) => {
                let (a, l) = self.at(r)?;
                Some((a, l, r.attr.clone()))
            }
            None => None,
        };
        if self.frames.iter().any(|f| f.unit == u) && !self.p.units[u].local.is_empty() {
            // recursion is fine: LOCAL-STORAGE is new each time
        }
        let top = self.mem.len();
        let mut list = vec![];
        for a in args {
            list.push(match (&a.what, a.pass) {
                (None, _) => None,
                (Some(Opnd::Ref(r)), Pass::Ref) => Some(self.at(r)?),
                (Some(o), pass) => {
                    let v = self.val(o)?;
                    let mut b = v.b;
                    let lit = !matches!(o, Opnd::Ref(_));
                    if pass == Pass::Value && lit && v.a.is_num() || lit && matches!(o, Opnd::Len(..)) {
                        b = (decode(&v.a, &b).to_i64() as i32).to_le_bytes().to_vec();
                    }
                    let at = (self.mem.len() + 7) & !7;
                    self.mem.resize(at, 0);
                    self.mem.extend_from_slice(&b);
                    Some((at, b.len()))
                }
            });
        }
        let argc = args.len() as i32;
        self.enter(u, list, ret)?;
        self.frames.last_mut().unwrap().top = top;
        let nc = 64 + 24;
        self.mem[nc..nc + 4].copy_from_slice(&argc.to_le_bytes());
        Ok(())
    }
    /// FUNCTION of the user's own: runs it to its end.
    fn user_function(&mut self, name: &str, args: &[Expr]) -> R<V> {
        let Some(u) = self.by_name.get(name).and_then(|l| l.first().copied()) else { return fail(format!("function '{name}' not found")) };
        let top = self.mem.len();
        let mut list = vec![];
        for e in args {
            let at = match e {
                Expr::O(Opnd::Ref(r)) => self.at(r)?,
                e => {
                    let v = self.expr_val(e)?;
                    let at = (self.mem.len() + 7) & !7;
                    self.mem.resize(at, 0);
                    self.mem.extend_from_slice(&v.b);
                    (at, v.b.len())
                }
            };
            list.push(Some(at));
        }
        let Some(r) = self.p.units[u].returning.clone() else { return fail(format!("function '{name}' returns nothing")) };
        let at = (self.mem.len() + 7) & !7;
        self.mem.resize(at + r.len as usize, 0);
        let depth = self.frames.len();
        self.enter(u, list, Some((at, r.len as usize, r.attr.clone())))?;
        let exc = self.exc;
        self.run(depth)?;
        self.exc = exc;
        let b = self.mem[at..at + r.len as usize].to_vec();
        self.mem.truncate(top);
        Ok(V { a: r.attr.clone(), b })
    }

    // ------------------------------------------------------------ operands

    pub fn at(&mut self, r: &Ref) -> R<(usize, usize)> {
        let mut a = r.off as i64
            + match r.base {
                Base::Abs => 0,
                Base::Link(n) => self.links[n as usize] as i64,
                Base::Local => self.frames.last().unwrap().local as i64,
            };
        for s in &r.subs {
            a += (self.int(&s.idx)? - 1) * s.stride as i64;
        }
        let mut len = r.len as i64;
        if let Some(o) = &r.odo {
            let n = self.int(&Expr::O(Opnd::Ref(o.dep.clone())))?.clamp(0, o.max as i64);
            len = o.fixed as i64 + n * o.stride as i64;
        }
        if let Some(m) = &r.refmod {
            let from = self.int(&m.0)?;
            let n = match &m.1 {
                Some(e) => self.int(e)?,
                None => len - from + 1,
            };
            a += from - 1;
            len = n.max(0);
        }
        if a < 0 || a + len > self.mem.len() as i64 {
            return fail("an item outside the memory of the program: check subscripts and reference modification");
        }
        Ok((a as usize, len as usize))
    }
    /// The same for something that is stored to: a group that holds its own DEPENDING ON item takes its full length.
    pub fn at_to(&mut self, r: &Ref) -> R<(usize, usize)> {
        if let Some(o) = &r.odo
            && r.refmod.is_none()
            && o.dep.base == r.base
            && o.dep.off >= r.off
            && o.dep.off < r.off + o.fixed
        {
            let mut full = r.clone();
            full.odo = None;
            full.len = o.fixed + o.max * o.stride;
            return self.at(&full);
        }
        self.at(r)
    }
    pub fn attr(&self, r: &Ref) -> Rc<Attr> {
        if r.refmod.is_some() { self.text1.clone() } else { r.attr.clone() }
    }
    pub fn int(&mut self, e: &Expr) -> R<i64> {
        match e {
            Expr::O(Opnd::Ref(r)) if r.refmod.is_none() => {
                let (a, n) = self.at(r)?;
                Ok(decode(&r.attr, &self.mem[a..a + n]).to_i64())
            }
            e => Ok(self.eval(e)?.to_i64()),
        }
    }
    pub fn val(&mut self, o: &Opnd) -> R<V> {
        Ok(match o {
            Opnd::Ref(r) => {
                let (a, n) = self.at(r)?;
                V { a: self.attr(r), b: self.mem[a..a + n].to_vec() }
            }
            Opnd::Lit(a, b) => V { a: a.clone(), b: b.to_vec() },
            Opnd::Fig(f) => V { a: self.text1.clone(), b: vec![fig_byte(*f, b'"')] },
            Opnd::All(b) => V { a: self.text1.clone(), b: b.to_vec() },
            Opnd::Func(f) => {
                let f = f.clone();
                let v = match &f.user {
                    Some(n) => self.user_function(n, &f.args)?,
                    None => crate::func::call(self, &f)?,
                };
                match &f.refmod {
                    None => v,
                    Some(m) => {
                        let from = self.int(&m.0)?.max(1) as usize - 1;
                        let n = match &m.1 {
                            Some(e) => self.int(e)?.max(0) as usize,
                            None => v.b.len().saturating_sub(from),
                        };
                        if from >= v.b.len() {
                            return Ok(v); // outside: GnuCOBOL gives it whole
                        }
                        let b = v.b[from..(from + n).min(v.b.len())].to_vec();
                        V { a: self.text1.clone(), b }
                    }
                }
            }
            Opnd::Len(r, signed) => {
                let (_, n) = self.at(r)?;
                let mut v = number(Dec::int(n as i128));
                if *signed {
                    v.a = Rc::new(Attr { signed: true, ..(*v.a).clone() });
                }
                v
            }
            Opnd::Addr(r) => {
                let (a, _) = self.at(r)?;
                V { a: Rc::new(Attr { kind: Kind::Pointer, digits: 20, ..Attr::text(8) }), b: (a as u64).to_le_bytes().to_vec() }
            }
            Opnd::Temp(_) => unreachable!(),
        })
    }
    /// The value of an argument: an operand as it is, or a number.
    pub fn expr_val(&mut self, e: &Expr) -> R<V> {
        match e {
            Expr::O(o) => self.val(o),
            e => Ok(number(self.eval(e)?)),
        }
    }

    // ------------------------------------------------------------ arithmetic

    pub fn eval(&mut self, e: &Expr) -> R<Dec> {
        Ok(match e {
            Expr::Num(d) => d.clone(),
            Expr::O(Opnd::Ref(r)) => {
                let (a, n) = self.at(r)?;
                if r.refmod.is_some() { text_value(&self.mem[a..a + n], 0).unwrap_or(Dec::int(0)) } else { decode(&r.attr, &self.mem[a..a + n]) }
            }
            Expr::O(Opnd::Fig(_)) => Dec::int(0),
            Expr::O(o) => {
                let v = self.val(o)?;
                decode(&v.a, &v.b)
            }
            Expr::Neg(a) => self.eval(a)?.neg(),
            Expr::Bin(op, a, b) => {
                let a = self.eval(a)?;
                let b = self.eval(b)?;
                match op {
                    b'+' => a.add(&b),
                    b'-' => a.sub(&b),
                    b'*' => a.mul(&b),
                    b'/' => {
                        if b.is_zero() {
                            return Err(Stop::Size);
                        }
                        a.div(&b)
                    }
                    _ => match crate::num::fun::pow(&a, &b) {
                        Some(d) => d,
                        None => return Err(Stop::Size),
                    },
                }
            }
        })
    }
    fn size<T>(&mut self, r: R<T>) -> R<Option<T>> {
        match r {
            Ok(v) => Ok(Some(v)),
            Err(Stop::Size) => {
                self.raise("EC-SIZE-ZERO-DIVIDE");
                Ok(None)
            }
            Err(e) => Err(e),
        }
    }
    fn arith(&mut self, e: &Expr, to: &[(Ref, Round, To)], strict: bool) -> R<()> {
        self.missing &= !strict;
        self.exc = 0;
        let v = self.eval(e);
        if let Some(v) = self.size(v)? {
            let mut bad = 0;
            for (r, round, how) in to {
                self.exc = 0;
                let (a, n) = self.at(r)?;
                let x = match how {
                    To::Set => Ok(v.clone()),
                    _ => {
                        let old = decode(&r.attr, &self.mem[a..a + n]);
                        match how {
                            To::Add => Ok(old.add(&v)),
                            To::Sub => Ok(old.sub(&v)),
                            To::Mul => Ok(old.mul(&v)),
                            _ if v.is_zero() => Err(Stop::Size),
                            _ => Ok(old.div(&v)),
                        }
                    }
                };
                if let Some(x) = self.size(x)?
                    && !encode(&r.attr, &x, *round, strict, &mut self.mem[a..a + n])
                {
                    self.raise("EC-SIZE-OVERFLOW");
                }
                bad |= self.exc;
            }
            self.exc = bad;
        }
        if let Some(c) = &mut self.corr {
            *c |= self.exc;
        }
        Ok(())
    }

    // ------------------------------------------------------------ conditions

    fn collate(&self) -> Option<Rc<[u8; 256]>> {
        self.p.units[self.frames.last()?.unit].collate.clone()
    }
    pub fn compare(&mut self, a: &Expr, b: &Expr) -> R<Ordering> {
        let (x, y) = match (a, b) {
            (Expr::O(x), Expr::O(y)) => (x, y),
            (a, b) => {
                // With arithmetic in it, unless the other side is text
                for (e, o, flip) in [(a, b, false), (b, a, true)] {
                    if let Expr::O(k) = o
                        && let v = self.val(k)?
                        && !v.a.is_num()
                        && !matches!(k, Opnd::Fig(Fig::Zero))
                    {
                        let n = number(self.eval(e)?);
                        let c = compare(&n.a, &n.b, &v.a, &v.b, None);
                        return Ok(if flip { c.reverse() } else { c });
                    }
                }
                let (x, y) = (self.eval(a)?, self.eval(b)?);
                return Ok(x.cmp(&y));
            }
        };
        let order = self.collate();
        let order = order.as_deref();
        // The common case needs no copies
        if let (Opnd::Ref(r), Opnd::Ref(s)) = (x, y) {
            let ((a, n), (b, m)) = (self.at(r)?, self.at(s)?);
            let (p, q) = (if r.refmod.is_some() { &self.text1 } else { &r.attr }, if s.refmod.is_some() { &self.text1 } else { &s.attr });
            return Ok(compare(p, &self.mem[a..a + n], q, &self.mem[b..b + m], order));
        }
        if let (Opnd::Ref(r), Opnd::Lit(q, c)) = (x, y) {
            let (a, n) = self.at(r)?;
            let p = if r.refmod.is_some() { &self.text1 } else { &r.attr };
            return Ok(compare(p, &self.mem[a..a + n], q, c, order));
        }
        for (l, r, flip) in [(x, y, false), (y, x, true)] {
            let fill: Option<Vec<u8>> = match r {
                Opnd::Fig(f) => Some(vec![fig_byte(*f, b'"')]),
                Opnd::All(b) => Some(b.to_vec()),
                _ => None,
            };
            if let Some(f) = fill {
                let v = self.val(l)?;
                let c = if (v.a.is_num() || v.a.kind == Kind::Pointer) && matches!(r, Opnd::Fig(Fig::Zero | Fig::Null)) {
                    decode(&v.a, &v.b).cmp(&Dec::int(0))
                } else if v.a.is_num() && v.a.kind != Kind::Num && matches!(r, Opnd::Fig(_)) {
                    // GnuCOBOL compares the bytes as they lie in memory
                    cmp_text(&v.b, &vec![f[0]; v.b.len()], order)
                } else {
                    let t = if v.a.is_num() { digits_of(&v.a, &v.b) } else { v.b };
                    let mut w: Vec<u8> = f.iter().cycle().take(t.len()).copied().collect();
                    if t.is_empty() {
                        w = f;
                    }
                    cmp_text(&t, &w, order)
                };
                return Ok(if flip { c.reverse() } else { c });
            }
        }
        let (v, w) = (self.val(x)?, self.val(y)?);
        Ok(compare(&v.a, &v.b, &w.a, &w.b, order))
    }
    pub fn cond(&mut self, c: &Cond) -> R<bool> {
        Ok(match c {
            Cond::Const(b) => *b,
            Cond::Not(a) => !self.cond(a)?,
            Cond::And(a, b) => self.cond(a)? && self.cond(b)?,
            Cond::Or(a, b) => self.cond(a)? || self.cond(b)?,
            Cond::Switch(n, on) => self.switches[*n & 63] == *on,
            Cond::Omitted(n) => self.links[*n as usize] == 0,
            Cond::Cmp(r, a, b) => {
                let o = self.compare(a, b)?;
                holds(*r, o)
            }
            Cond::Sign(e, r) => {
                let o = self.eval(e)?.cmp(&Dec::int(0));
                holds(*r, o)
            }
            Cond::Names(r, v) => {
                let x = Expr::O(Opnd::Ref(r.clone()));
                for (a, b) in v.iter() {
                    let a = Expr::O(a.clone());
                    let hit = match b {
                        None => self.compare(&x, &a)? == Ordering::Equal,
                        Some(b) => self.compare(&x, &a)? != Ordering::Less && self.compare(&x, &Expr::O(b.clone()))? != Ordering::Greater,
                    };
                    if hit {
                        return Ok(true);
                    }
                }
                false
            }
            Cond::Is(e, k) => {
                let v = self.expr_val(e)?;
                match k {
                    Class::Numeric => is_numeric(&v.a, &v.b),
                    Class::Alphabetic => v.b.iter().all(|c| c.is_ascii_alphabetic() || *c == b' '),
                    Class::Lower => v.b.iter().all(|c| c.is_ascii_lowercase() || *c == b' '),
                    Class::Upper => v.b.iter().all(|c| c.is_ascii_uppercase() || *c == b' '),
                    Class::User(s) => v.b.iter().all(|c| s[*c as usize]),
                }
            }
        })
    }

    // ------------------------------------------------------------ moves

    pub fn store(&mut self, o: &Opnd, r: &Ref) -> R<()> {
        match o {
            Opnd::Lit(a, b) => {
                let (x, n) = self.at_to(r)?;
                let d = self.attr(r);
                mov(a, b, &d, &mut self.mem[x..x + n]);
            }
            Opnd::Fig(_) | Opnd::All(_) => {
                let (x, n) = self.at_to(r)?;
                let d = self.attr(r);
                self.fill(o, &d, x, n);
            }
            o => {
                let v = self.val(o)?;
                self.store_v(&v, r)?;
            }
        }
        Ok(())
    }
    fn fill(&mut self, o: &Opnd, d: &Attr, x: usize, n: usize) {
        let out = &mut self.mem[x..x + n];
        if let Opnd::All(b) = o
            && (d.is_num() || d.kind == Kind::NumEd)
            && b.iter().all(|c| c.is_ascii_digit())
        {
            // As many digits as the number has
            let t: Vec<u8> = b.iter().cycle().take((d.digits - d.scale.max(0)).max(1) as usize).copied().collect();
            mov(&Attr::num(t.len() as i32, 0, false), &t, d, out);
            return;
        }
        if matches!(d.kind, Kind::NumEd) && matches!(o, Opnd::Fig(Fig::Zero)) {
            mov(&Attr::num(1, 0, false), b"0", d, out);
            return;
        }
        if d.kind == Kind::AlnumEd {
            let b = match o {
                Opnd::Fig(f) => vec![fig_byte(*f, b'"')],
                Opnd::All(b) => b.to_vec(),
                _ => vec![],
            };
            let t: Vec<u8> = b.iter().cycle().take(n).copied().collect();
            mov(&Attr::text(n), &t, d, out);
            return;
        }
        store_const(d, o, out, b'"');
    }
    pub fn store_v(&mut self, v: &V, r: &Ref) -> R<()> {
        let (x, n) = self.at_to(r)?;
        let d = self.attr(r);
        mov(&v.a, &v.b, &d, &mut self.mem[x..x + n]);
        Ok(())
    }
    pub fn store_dec(&mut self, d: Dec, r: &Ref) -> R<()> {
        let (x, n) = self.at(r)?;
        if r.refmod.is_some() || !r.attr.is_num() && r.attr.kind != Kind::NumEd {
            let v = number(d);
            return self.store_v(&v, r);
        }
        encode(&r.attr, &d, Round::Trunc, false, &mut self.mem[x..x + n]);
        Ok(())
    }
    fn plan(&mut self, p: &[Plan], at: usize) -> R<()> {
        for x in p {
            match x {
                Plan::Put(off, a, o) => {
                    let at = at + *off as usize;
                    match o {
                        Opnd::Fig(_) | Opnd::All(_) => self.fill(o, a, at, a.size),
                        Opnd::Lit(..) => store_const(a, o, &mut self.mem[at..at + a.size], b'"'),
                        o => {
                            let v = self.val(o)?;
                            mov(&v.a, &v.b, a, &mut self.mem[at..at + a.size]);
                        }
                    }
                }
                Plan::Loop(off, n, s, inner) => {
                    let (at, s) = (at + *off as usize, *s as usize);
                    self.plan(inner, at)?;
                    for k in 1..*n as usize {
                        self.mem.copy_within(at..at + s, at + k * s);
                    }
                }
            }
        }
        Ok(())
    }

    // ------------------------------------------------------------ text

    fn text_of(&mut self, o: &Opnd, one: bool) -> R<Vec<u8>> {
        let v = self.val(o)?;
        let _ = one;
        Ok(if v.a.is_num() { digits_of(&v.a, &v.b) } else { v.b })
    }
    fn string(&mut self, from: &[(Opnd, Option<Opnd>)], to: &Ref, ptr: &Option<Ref>) -> R<()> {
        self.exc = 0;
        let (x, n) = self.at(to)?;
        let mut p = match ptr {
            Some(r) => self.int(&Expr::O(Opnd::Ref(r.clone())))?,
            None => 1,
        };
        if p < 1 || p > n as i64 {
            self.raise("EC-OVERFLOW-STRING");
            return Ok(());
        }
        'all: for (o, by) in from {
            let mut t = self.val(o)?.b;
            if let Some(d) = by {
                let d = self.text_of(d, true)?;
                if let Some(k) = find(&t, &d, 0) {
                    t.truncate(k);
                }
            }
            for c in t {
                if p > n as i64 {
                    self.raise("EC-OVERFLOW-STRING");
                    break 'all;
                }
                self.mem[x + p as usize - 1] = c;
                p += 1;
            }
        }
        if let Some(r) = ptr {
            self.store_dec(Dec::int(p as i128), r)?;
        }
        Ok(())
    }
    fn unstring(&mut self, from: &Opnd, delims: &[(Opnd, bool)], into: &[Into], ptr: &Option<Ref>, tally: &Option<Ref>) -> R<()> {
        self.exc = 0;
        let s = self.text_of(from, false)?;
        let mut p = match ptr {
            Some(r) => self.int(&Expr::O(Opnd::Ref(r.clone())))? - 1,
            None => 0,
        };
        if p < 0 || p >= s.len() as i64 {
            self.raise("EC-OVERFLOW-UNSTRING");
            return Ok(());
        }
        let mut ds = vec![];
        for (d, all) in delims {
            ds.push((self.text_of(d, true)?, *all));
        }
        let mut p = std::mem::take(&mut p) as usize;
        let mut filled = 0;
        for i in into {
            if p >= s.len() {
                break;
            }
            let start = p;
            let (mut end, mut which) = (s.len(), None);
            if delims.is_empty() {
                // As many characters as fit
                let (_, n) = self.at(&i.to)?;
                let a = self.attr(&i.to);
                let n = if a.kind == Kind::Num && a.sep { n - 1 } else if a.is_num() && a.kind != Kind::Num { a.digits as usize } else { n };
                end = (start + n).min(s.len());
                p = end;
            } else {
                let mut k = start;
                'scan: while k < s.len() {
                    for (d, all) in &ds {
                        if !d.is_empty() && s[k..].starts_with(d) {
                            end = k;
                            which = Some(d.clone());
                            k += d.len();
                            while *all && s[k..].starts_with(d) {
                                k += d.len();
                            }
                            break 'scan;
                        }
                    }
                    k += 1;
                }
                p = k.min(s.len());
                if which.is_none() {
                    end = s.len();
                    p = s.len();
                }
            }
            let part = V { a: self.text1.clone(), b: s[start..end].to_vec() };
            let da = self.attr(&i.to);
            if part.b.is_empty() {
                let (x, n) = self.at(&i.to)?;
                if da.is_num() {
                    encode(&da, &Dec::int(0), Round::Trunc, false, &mut self.mem[x..x + n]);
                } else {
                    self.mem[x..x + n].fill(b' ');
                }
            } else {
                self.store_v(&part, &i.to)?;
            }
            if let Some(d) = &i.delim {
                let v = V { a: self.text1.clone(), b: which.unwrap_or_default() };
                if v.b.is_empty() {
                    let (x, n) = self.at(d)?;
                    self.mem[x..x + n].fill(b' ');
                } else {
                    self.store_v(&v, d)?;
                }
            }
            if let Some(c) = &i.count {
                self.store_dec(Dec::int((end - start) as i128), c)?;
            }
            filled += 1;
        }
        if let Some(r) = ptr {
            self.store_dec(Dec::int(p as i128 + 1), r)?;
        }
        if let Some(r) = tally {
            let n = self.int(&Expr::O(Opnd::Ref(r.clone())))?;
            self.store_dec(Dec::int((n + filled) as i128), r)?;
        }
        if p < s.len() {
            self.raise("EC-OVERFLOW-UNSTRING");
        }
        Ok(())
    }
    fn window(&mut self, s: &[u8], before: &Option<Opnd>, after: &Option<Opnd>) -> R<(usize, usize)> {
        let (mut a, mut b) = (0, s.len());
        if let Some(o) = after {
            let t = self.text_of(o, true)?;
            a = find(s, &t, 0).map_or(s.len(), |k| k + t.len());
        }
        if let Some(o) = before {
            let t = self.text_of(o, true)?;
            if let Some(k) = find(s, &t, a) {
                b = k;
            }
        }
        Ok((a, b))
    }
    /// The text of what INSPECT works on, and where its digits are.
    fn inspected(&mut self, o: &Opnd) -> R<Vec<u8>> {
        self.text_of(o, false)
    }
    fn tallying(&mut self, o: &Opnd, v: &[Tally]) -> R<()> {
        let s = self.inspected(o)?;
        struct T {
            a: usize,
            b: usize,
            what: Vec<u8>,
            n: i64,
            on: bool,
            next: usize,
        }
        let mut t = vec![];
        for x in v {
            let (a, b) = self.window(&s, &x.before, &x.after)?;
            let what = match &x.what {
                Some(w) => self.text_of(w, true)?,
                None => vec![],
            };
            t.push(T { a, b, what, n: 0, on: true, next: a });
        }
        // TRAILING looks from the end
        for (x, t) in v.iter().zip(&mut t) {
            if x.kind == b'T' && !t.what.is_empty() {
                let mut e = t.b;
                while e >= t.a + t.what.len() && s[e - t.what.len()..e] == t.what[..] {
                    e -= t.what.len();
                    t.n += 1;
                }
                t.on = false;
            }
        }
        let mut k = 0;
        while k < s.len() {
            let mut step = 1;
            for (x, t) in v.iter().zip(&mut t) {
                if !t.on || k < t.a || k >= t.b {
                    continue;
                }
                if x.kind == b'C' {
                    t.n += 1;
                    break;
                }
                let hit = k + t.what.len() <= t.b && s[k..].starts_with(&t.what);
                if x.kind == b'L' && k != t.next {
                    if k > t.next {
                        t.on = false;
                    }
                    continue;
                }
                if hit {
                    t.n += 1;
                    step = t.what.len();
                    t.next = k + step;
                    break;
                } else if x.kind == b'L' {
                    t.on = false;
                }
            }
            k += step;
        }
        for (x, t) in v.iter().zip(&t) {
            let n = self.int(&Expr::O(Opnd::Ref(x.count.clone())))?;
            self.store_dec(Dec::int((n + t.n) as i128), &x.count)?;
        }
        Ok(())
    }
    /// Changed text back into the item that INSPECT works on; the sign of a number stays.
    fn put_back(&mut self, r: &Ref, t: &[u8]) -> R<()> {
        let (x, n) = self.at(r)?;
        let a = self.attr(r);
        if a.kind == Kind::Num && a.signed {
            let old = self.mem[x..x + n].to_vec();
            let neg = decode(&a, &old).is_neg();
            let body = if a.sep { n - 1 } else { n };
            let from = x + (a.sep && a.lead) as usize;
            self.mem[from..from + body].copy_from_slice(&t[..body]);
            if !a.sep && neg {
                let at = if a.lead { x } else { x + n - 1 };
                if self.mem[at].is_ascii_digit() {
                    self.mem[at] += 0x40;
                }
            }
        } else if a.is_num() && a.kind != Kind::Num {
            let d = Dec { v: Int::parse(t), scale: a.scale };
            encode(&a, &d, Round::Trunc, false, &mut self.mem[x..x + n]);
        } else {
            self.mem[x..x + n].copy_from_slice(&t[..n]);
        }
        Ok(())
    }
    fn replacing(&mut self, r: &Ref, v: &[Repl]) -> R<()> {
        let s = self.inspected(&Opnd::Ref(r.clone()))?;
        let mut out = s.clone();
        struct T {
            a: usize,
            b: usize,
            what: Vec<u8>,
            by: Vec<u8>,
            on: bool,
            next: usize,
        }
        let mut t = vec![];
        for x in v {
            let (a, b) = self.window(&s, &x.before, &x.after)?;
            let mut what = match &x.what {
                Some(w) => self.text_of(w, true)?,
                None => vec![0],
            };
            let mut by = self.text_of(&x.by, true)?;
            if matches!(x.by, Opnd::Fig(_)) {
                by = vec![by[0]; what.len()];
            }
            if matches!(x.what, Some(Opnd::Fig(_))) && by.len() > 1 {
                what = vec![what[0]; by.len()];
            }
            if by.len() != what.len() {
                return fail("INSPECT REPLACING with two different lengths");
            }
            t.push(T { a, b, what, by, on: true, next: a });
        }
        let mut done = vec![false; s.len()];
        for (x, t) in v.iter().zip(&mut t) {
            if x.kind == b'T' {
                let l = t.what.len();
                let mut e = t.b;
                while e >= t.a + l && s[e - l..e] == t.what[..] {
                    e -= l;
                    out[e..e + l].copy_from_slice(&t.by);
                    done[e..e + l].fill(true);
                }
                t.on = false;
            }
        }
        let mut k = 0;
        while k < s.len() {
            let mut step = 1;
            if !done[k] {
                for (x, t) in v.iter().zip(&mut t) {
                    if !t.on || k < t.a || k >= t.b {
                        continue;
                    }
                    if x.kind == b'C' {
                        out[k] = t.by[0];
                        break;
                    }
                    if x.kind == b'L' && k != t.next {
                        if k > t.next {
                            t.on = false;
                        }
                        continue;
                    }
                    if k + t.what.len() <= t.b && s[k..].starts_with(&t.what) {
                        step = t.what.len();
                        out[k..k + step].copy_from_slice(&t.by);
                        t.next = k + step;
                        if x.kind == b'F' {
                            t.on = false;
                        }
                        break;
                    } else if x.kind == b'L' {
                        t.on = false;
                    }
                }
            }
            k += step;
        }
        self.put_back(r, &out)
    }
    fn converting(&mut self, r: &Ref, a: &Opnd, b: &Opnd, before: &Option<Opnd>, after: &Option<Opnd>) -> R<()> {
        let mut s = self.inspected(&Opnd::Ref(r.clone()))?;
        let (x, y) = self.window(&s, before, after)?;
        let from = self.text_of(a, false)?;
        let mut to = self.text_of(b, false)?;
        if matches!(b, Opnd::Fig(_) | Opnd::All(_)) {
            to = to.iter().cycle().take(from.len()).copied().collect();
        }
        let mut map: [u8; 256] = std::array::from_fn(|i| i as u8);
        for (f, t) in from.iter().zip(&to).rev() {
            map[*f as usize] = *t;
        }
        for c in &mut s[x..y.max(x)] {
            *c = map[*c as usize];
        }
        self.put_back(r, &s)
    }

    // ------------------------------------------------------------ files

    fn keys(&self, d: &FileDef) -> Keys {
        Keys { spans: if d.org == Org::Idx { d.key.iter().map(|k| (k, false)).chain(d.alts.iter().map(|a| (&a.0, a.1))).map(|(k, dup)| ((k.off - d.rec.off) as usize, k.len as usize, dup)).collect() } else { vec![] } }
    }
    fn status(&mut self, f: usize, s: &str) -> R<()> {
        let d = self.p.files[f].clone();
        self.exc = match s.as_bytes()[0] {
            b'0' => 0,
            b'1' | b'2' => 1,
            _ => 2,
        };
        self.last_file = Some(f);
        match s.as_bytes()[0] {
            b'0' => {}
            b'1' => self.why = "EC-I-O-AT-END",
            b'2' => self.why = "EC-I-O-INVALID-KEY",
            b'3' => self.why = "EC-I-O-PERMANENT-ERROR",
            b'4' => self.why = "EC-I-O-LOGIC-ERROR",
            _ => self.why = "EC-I-O-IMP",
        }
        if let Some(r) = &d.status {
            let v = V { a: self.text1.clone(), b: s.as_bytes().to_vec() };
            self.store_v(&v, r)?;
        }
        self.host.trace(&format!("file {} {s}", d.name));
        self.last_status = s.to_string();
        Ok(())
    }
    fn file_name(&mut self, d: &FileDef) -> R<String> {
        let Some(o) = &d.assign else { return Ok(d.name.clone()) };
        let v = self.val(o)?;
        let s = String::from_utf8_lossy(&v.b).trim_end_matches([' ', '\0']).to_string();
        Ok(s)
    }
    fn rel_key(&mut self, d: &FileDef) -> R<u64> {
        match &d.key {
            Some(k) => Ok(self.int(&Expr::O(Opnd::Ref(k.clone())))?.max(0) as u64),
            None => Ok(0),
        }
    }
    /// Everything written so far goes to the files, for a command or for another FD of the same file.
    pub fn flush(&mut self) {
        let p = self.p.clone();
        for (f, d) in self.files.iter_mut().zip(&p.files) {
            f.flush(self.host, d);
        }
    }
    /// Brings in what another open FD of the same file wrote.
    fn meet(&mut self, f: usize) {
        if self.files[f].mode != Some(Mode::Input) || !(0..self.files.len()).any(|g| g != f && self.files[g].is_open() && self.files[g].name() == self.files[f].name()) {
            return;
        }
        self.flush();
        self.files[f].reload(self.host);
    }
    fn open(&mut self, mode: Mode, f: usize) -> R<()> {
        let d = self.p.files[f].clone();
        let name = self.file_name(&d)?;
        if (0..self.files.len()).any(|g| g != f && self.files[g].is_open() && self.files[g].name() == name) {
            self.flush();
        }
        let k = self.keys(&d);
        let s = if name.is_empty() { "31" } else { self.files[f].open(self.host, &d, &name, mode, &k) };
        if s.starts_with('0')
            && let Some(l) = &d.linage
        {
            self.files[f].top = true;
            self.files[f].lines = 1;
            self.store_dec(Dec::int(1), &l.counter)?;
        }
        self.status(f, s)
    }
    fn got(&mut self, d: &FileDef, n: usize) -> R<()> {
        if let Some(v) = &d.varying {
            self.store_dec(Dec::int(n as i128), v)?;
        }
        Ok(())
    }
    fn read(&mut self, f: usize, next: i8, into: &Option<Ref>, key: Option<usize>) -> R<()> {
        let d = self.p.files[f].clone();
        let (a, n) = (d.rec.off as usize, d.max as usize);
        let mut read = n;
        let s = match d.org {
            Org::Seq | Org::Line => {
                self.meet(f);
                let (s, got) = self.files[f].read_seq(&d, &mut self.mem[a..a + n]);
                if s.starts_with('0') {
                    self.got(&d, got)?;
                    if d.org == Org::Seq {
                        read = got.min(n);
                    }
                }
                s
            }
            _ => {
                let (s, r) = if next != 0 {
                    self.files[f].read_next(next < 0)
                } else if d.org == Org::Rel {
                    let k = self.rel_key(&d)?;
                    self.files[f].read_key(0, &[], k)
                } else {
                    let k = key.unwrap_or(0);
                    let r = if k == 0 { d.key.as_ref().unwrap() } else { &d.alts[k - 1].0 };
                    let v = self.mem[r.off as usize..(r.off + r.len) as usize].to_vec();
                    self.files[f].read_key(k, &v, 0)
                };
                if let Some((r, num)) = r {
                    let m = r.len().min(n);
                    self.mem[a..a + m].copy_from_slice(&r[..m]);
                    self.mem[a + m..a + n].fill(b' ');
                    self.got(&d, r.len())?;
                    if d.org == Org::Rel
                        && let Some(k) = &d.key
                    {
                        self.store_dec(Dec::int(num as i128), k)?;
                    }
                }
                s
            }
        };
        self.status(f, s)?;
        if s.starts_with('0')
            && let Some(r) = into
        {
            let exc = self.exc;
            // INTO moves the record as text, whatever it is made of
            let v = V { a: self.text1.clone(), b: self.mem[a..a + read].to_vec() };
            self.store_v(&v, r)?;
            self.exc = exc;
        }
        Ok(())
    }
    fn record(&mut self, d: &FileDef, rec: &Ref, from: &Option<Opnd>) -> R<Vec<u8>> {
        if let Some(o) = from {
            self.store(o, rec)?;
        }
        let (a, mut n) = self.at(rec)?;
        if let Some(v) = &d.varying {
            n = (self.int(&Expr::O(Opnd::Ref(v.clone())))?.max(0) as usize).min(d.max as usize);
        }
        Ok(self.mem[a..a + n].to_vec())
    }
    fn write(&mut self, f: usize, rec: &Ref, from: &Option<Opnd>, adv: &Option<(bool, Advance)>) -> R<()> {
        let d = self.p.files[f].clone();
        let r = self.record(&d, rec, from)?;
        self.eop = false;
        if matches!(d.org, Org::Rel | Org::Idx) {
            let k = self.keys(&d);
            let num = if d.org == Org::Rel && d.access != Access::Seq { Some(self.rel_key(&d)?) } else { None };
            let (s, n) = self.files[f].write_key(&d, &k, &r, num);
            if s == "00"
                && d.org == Org::Rel
                && num.is_none()
                && let Some(k) = &d.key
            {
                self.store_dec(Dec::int(n as i128), k)?;
            }
            return self.status(f, s);
        }
        if !matches!(self.files[f].mode, Some(Mode::Output | Mode::Extend)) {
            return self.status(f, "48");
        }
        if let Some(l) = &d.linage {
            return self.write_linage(f, &d, l, &r, adv);
        }
        if d.varying.is_some() && (r.len() as u32) < d.min {
            return self.status(f, "44");
        }
        let one = Some((true, Advance::Lines(crate::parse::int_lit(1))));
        let adv = if d.print && adv.is_none() { &one } else { adv };
        let mut n = 0;
        if let Some((_, Advance::Lines(o))) = adv {
            n = self.int(&Expr::O(o.clone()))?.max(0) as usize;
        }
        let feed = |a: &Advance| if matches!(a, Advance::Page) { vec![0x0c] } else if n == 0 { vec![b'\r'] } else { vec![b'\n'; n] };
        if let Some((true, a)) = adv {
            self.files[f].raw(&feed(a));
        }
        let s = self.files[f].write_seq(&d, &r);
        if s == "00" {
            self.files[f].nl = matches!(adv, Some((true, _)));
            match adv {
                Some((false, a)) => self.files[f].raw(&feed(a)),
                None if d.org == Org::Line => self.files[f].raw(b"\n"),
                _ => {}
            }
            self.files[f].show(self.host, &d);
        }
        self.status(f, s)
    }
    fn write_linage(&mut self, f: usize, d: &FileDef, l: &Linage, r: &[u8], adv: &Option<(bool, Advance)>) -> R<()> {
        let get = |vm: &mut Self, o: &Option<Opnd>| -> R<i64> {
            match o {
                Some(o) => vm.int(&Expr::O(o.clone())),
                None => Ok(0),
            }
        };
        let body = get(self, &Some(l.body.clone()))?;
        let (foot, top, bottom) = (get(self, &l.footing)?, get(self, &l.top)?, get(self, &l.bottom)?);
        let mut at = self.files[f].lines as i64;
        let (after, n, page) = match adv {
            None => (true, 1, false),
            Some((a, Advance::Page)) => (*a, 0, true),
            Some((a, Advance::Lines(o))) => (*a, self.int(&Expr::O(o.clone()))?.max(0), false),
        };
        if std::mem::take(&mut self.files[f].top) {
            self.files[f].raw(&vec![b'\n'; top.max(0) as usize]);
        }
        if std::mem::take(&mut self.files[f].nl) {
            self.files[f].raw(b"\n");
        }
        // The line end of the record before counts as the first line of AFTER
        let less = (after && adv.is_some()) as i64;
        let advance = |vm: &mut Self, at: &mut i64| {
            if page || *at + n > body {
                let rest = body - *at + bottom + top + 1 - less;
                vm.files[f].raw(&vec![b'\n'; rest.max(0) as usize]);
                *at = 1;
                vm.eop = !page;
            } else {
                vm.files[f].raw(&vec![b'\n'; (n - less).max(0) as usize]);
                *at += n;
                if foot > 0 && *at >= foot {
                    vm.eop = true;
                }
            }
        };
        let s;
        if after && adv.is_some() {
            advance(self, &mut at);
            s = self.files[f].write_seq(d, r);
        } else {
            s = self.files[f].write_seq(d, r);
            advance(self, &mut at);
        }
        self.files[f].nl = s == "00" && (less > 0 || n == 0 && !page);
        self.files[f].lines = at as i32;
        self.store_dec(Dec::int(at as i128), &l.counter)?;
        self.status(f, s)
    }

    // ------------------------------------------------------------ sorting

    fn sorted(keys: &[SortKey], order: Option<&[u8; 256]>, recs: &mut [Vec<u8>]) {
        recs.sort_by(|a, b| {
            for k in keys {
                let (o, n) = (k.off as usize, k.attr.size);
                let (Some(x), Some(y)) = (a.get(o..o + n), b.get(o..o + n)) else { continue };
                let c = compare(&k.attr, x, &k.attr, y, order);
                let c = if k.asc { c } else { c.reverse() };
                if c != Ordering::Equal {
                    return c;
                }
            }
            Ordering::Equal
        });
    }
    /// All records of a file, for USING.
    fn all(&mut self, g: usize) -> R<Vec<Vec<u8>>> {
        let d = self.p.files[g].clone();
        self.open(Mode::Input, g)?;
        self.io_check(g, false)?;
        let mut v = vec![];
        if self.exc == 0 {
            loop {
                self.read(g, 1, &None, None)?;
                if self.exc != 0 {
                    break;
                }
                let a = d.rec.off as usize;
                v.push(self.mem[a..a + d.max as usize].to_vec());
            }
            self.files[g].close(self.host, &d, false);
        }
        self.exc = 0;
        Ok(v)
    }

    /// What happens after an input or output statement that went wrong.
    fn io_check(&mut self, f: usize, handled: bool) -> R<()> {
        if self.exc == 0 || self.exc == 1 && handled {
            return Ok(());
        }
        let d = self.p.files[f].clone();
        // The USE procedure for this file, then the one for the way it was opened
        let mode = self.files[f].mode.or(self.opening);
        let unit = self.frames.last().unwrap().unit;
        let found = d.uses.or_else(|| mode.and_then(|m| self.p.units[unit].uses[m as usize]));
        if let Some(s) = found {
            let start = self.p.units[self.frames.last().unwrap().unit].procs[s].start;
            let exc = self.exc;
            let fr = self.frames.last_mut().unwrap();
            fr.performs.push(PFrame { exit: s, ret: fr.ip, exc: Some(exc) });
            fr.ip = start;
            return Ok(());
        }
        if d.status.is_some() || self.exc == 1 && false {
            return Ok(());
        }
        let s = self.last_status.clone();
        let why = match s.as_str() {
            "35" => "file not found",
            "10" => "end of file",
            "23" => "record not found",
            "22" => "the key is there already",
            "21" => "the keys are out of order",
            "41" => "the file is open already",
            "42" | "47" | "48" | "49" => "the file isn't open for this",
            _ => "input or output went wrong",
        };
        fail(format!("{}: status {s}, {why}", d.name))
    }

    // ------------------------------------------------------------ running

    pub fn perform_now(&mut self, section: usize) -> R<()> {
        let u = self.frames.last().unwrap().unit;
        let start = self.p.units[u].procs[section].start;
        let depth = self.frames.len() - 1;
        let fr = self.frames.last_mut().unwrap();
        let back = fr.ip;
        fr.performs.push(PFrame { exit: section, ret: usize::MAX, exc: Some(self.exc) });
        fr.ip = start;
        self.run(depth)?;
        self.frames.last_mut().unwrap().ip = back;
        Ok(())
    }

    /// Runs until the frame at `depth` is left.
    fn run(&mut self, depth: usize) -> R<()> {
        while self.frames.len() > depth {
            let u = self.p.units[self.frames.last().unwrap().unit].clone();
            let level = self.frames.len();
            // The same program goes on: no need to look it up each time
            while self.frames.len() == level {
                let fr = self.frames.last_mut().unwrap();
                let ip = fr.ip;
                fr.ip += 1;
                self.steps += 1;
                match self.step(&u, ip) {
                    Ok(true) => {}
                    Ok(false) => return Ok(()),
                    Err(Stop::Size) => {
                        // Division by zero in a subscript or a condition
                        self.exc = 1;
                    }
                    Err(e) => return Err(e),
                }
                if self.frames.len() != level || self.frames.last().unwrap().ip == usize::MAX {
                    break;
                }
            }
        }
        Ok(())
    }

    fn step(&mut self, u: &Rc<Unit>, ip: usize) -> R<bool> {
        macro_rules! jump {
            ($t:expr) => {
                self.frames.last_mut().unwrap().ip = $t
            };
        }
        match &u.ops[ip] {
            Op::Nop => {}
            Op::Move(o, to) => {
                if let [r] = &to[..] {
                    self.store(o, r)?;
                } else {
                    match o {
                        Opnd::Lit(..) | Opnd::Fig(_) | Opnd::All(_) => {
                            for r in to {
                                self.store(o, r)?;
                            }
                        }
                        o => {
                            let v = self.val(o)?;
                            for r in to {
                                self.store_v(&v, r)?;
                            }
                        }
                    }
                }
            }
            Op::Arith { e, to, strict } => self.arith(e, to, *strict)?,
            Op::DivRem { a, b, q, r, strict } => {
                self.exc = 0;
                let (x, y) = (self.eval(a)?, self.eval(b)?);
                if y.is_zero() {
                    self.raise("EC-SIZE-ZERO-DIVIDE");
                    return Ok(true);
                }
                let v = x.div(&y);
                let (at, n) = self.at(&q.0)?;
                // The remainder goes with the quotient as it was cut, not rounded
                let cut = Dec { v: v.rescale(q.0.attr.scale, Round::Trunc).0, scale: q.0.attr.scale };
                // GnuCOBOL stores the remainder even if the quotient didn't fit
                if !encode(&q.0.attr, &v, q.1, *strict, &mut self.mem[at..at + n]) {
                    self.raise("EC-SIZE-OVERFLOW");
                }
                let rem = x.sub(&cut.mul(&y));
                let (at, n) = self.at(r)?;
                if !encode(&r.attr, &rem, Round::Trunc, *strict, &mut self.mem[at..at + n]) {
                    self.raise("EC-SIZE-OVERFLOW");
                }
            }
            Op::SetIdx(r, how, e) => {
                let v = self.eval(e)?;
                let (at, n) = self.at(r)?;
                let v = match how {
                    0 => v,
                    1 => decode(&r.attr, &self.mem[at..at + n]).add(&v),
                    _ => decode(&r.attr, &self.mem[at..at + n]).sub(&v),
                };
                encode(&r.attr, &v, Round::Trunc, false, &mut self.mem[at..at + n]);
            }
            Op::SetAddr(r, slot, of) => {
                let (at, n) = self.at(r)?;
                self.links[*slot as usize] = if *of { if r.len == 0 { 0 } else { at as u32 } } else { decode(&r.attr, &self.mem[at..at + n]).to_i64() as u32 };
            }
            Op::SetPtr(to, o) => {
                let v = match o {
                    Opnd::Fig(_) => vec![0; 8],
                    o => self.val(o)?.b,
                };
                for r in to {
                    let (at, n) = self.at(r)?;
                    self.mem[at..at + n].copy_from_slice(&v[..n]);
                }
            }
            Op::SetSwitch(n, on) => self.switches[*n & 63] = *on,
            Op::Init(r, p) => {
                let (at, _) = self.at(r)?;
                self.plan(p, at)?;
            }
            Op::Jump(t) => jump!(*t),
            Op::IfNot(c, t) => {
                if !self.cond(c)? {
                    jump!(*t);
                }
            }
            Op::If(c, t) => {
                if self.cond(c)? {
                    jump!(*t);
                }
            }
            Op::IfExc(k, t) => {
                // The phrase runs only for the case it names: an error of another kind goes to neither
                if if *k == 0 { self.exc != 1 } else { self.exc != 0 } {
                    jump!(*t);
                }
            }
            Op::IfEop(not, t) => {
                if self.eop == *not {
                    jump!(*t);
                }
            }
            Op::Perform(a, b) => {
                let start = u.procs[*a].start;
                let fr = self.frames.last_mut().unwrap();
                if fr.performs.len() > 100_000 {
                    return fail("PERFORM never comes back");
                }
                fr.performs.push(PFrame { exit: *b, ret: ip + 1, exc: None });
                fr.ip = start;
            }
            Op::End(p) => {
                let fr = self.frames.last_mut().unwrap();
                if fr.performs.last().is_some_and(|f| f.exit == *p) {
                    let f = fr.performs.pop().unwrap();
                    if let Some(e) = f.exc {
                        self.exc = e;
                    }
                    if f.ret == usize::MAX {
                        return Ok(false);
                    }
                    fr.ip = f.ret;
                }
            }
            Op::Goto(p) => jump!(u.procs[*p].start),
            Op::GotoDep(v, e) => {
                let n = self.int(e)?;
                if n >= 1 && n <= v.len() as i64 {
                    jump!(u.procs[v[n as usize - 1]].start);
                }
            }
            Op::GotoAlter(p) => {
                let un = self.frames.last().unwrap().unit;
                match self.alters[un].get(p) {
                    Some(&t) => jump!(u.procs[t].start),
                    None => return fail(format!("GO TO in {} has no target yet", u.procs[*p].name)),
                }
            }
            Op::Alter(a, b) => {
                let un = self.frames.last().unwrap().unit;
                self.alters[un].insert(*a, *b);
            }
            Op::TempSet(t, e) => {
                if *t == usize::MAX {
                    self.corr = Some(0);
                } else {
                    let n = self.int(e)?;
                    self.frames.last_mut().unwrap().temps[*t] = n;
                }
            }
            Op::TempDec(t, out) => {
                if *t == usize::MAX {
                    self.exc = self.corr.take().unwrap_or(0);
                } else {
                    let fr = self.frames.last_mut().unwrap();
                    fr.temps[*t] -= 1;
                    if fr.temps[*t] < 0 {
                        fr.ip = *out;
                    }
                }
            }
            Op::Display { what, newline, err } => {
                let mut out = vec![];
                for o in what {
                    match o {
                        Opnd::Lit(a, b) => out.extend(display(a, b)),
                        o => {
                            let v = self.val(o)?;
                            out.extend(display(&v.a, &v.b));
                        }
                    }
                }
                if *newline {
                    out.push(b'\n');
                }
                self.exc = 0;
                if *err { self.host.err(&out) } else { self.host.out(&out) }
            }
            Op::Accept(r) => {
                let l = self.host.line();
                self.exc = l.is_none() as u8;
                let v = V { a: self.text1.clone(), b: l.unwrap_or_default() };
                self.accept(v, r)?;
            }
            Op::AcceptNow(r, w) => self.accept_now(r, w)?,
            Op::SetEnv(o, name) => {
                let v = self.val(o)?;
                let s = String::from_utf8_lossy(&v.b).trim_end().to_string();
                if *name {
                    self.env = s;
                } else {
                    let n = self.env.clone();
                    self.host.set_env(&n, &s);
                }
            }
            Op::Str { from, to, ptr } => self.string(from, to, ptr)?,
            Op::Unstr { from, delims, into, ptr, tally } => self.unstring(from, delims, into, ptr, tally)?,
            Op::Tallying(o, v) => self.tallying(o, v)?,
            Op::Replacing(r, v) => self.replacing(r, v)?,
            Op::Converting(r, a, b, before, after) => self.converting(r, a, b, before, after)?,
            Op::SearchAll { idx, count, keys, more } => {
                let n = self.int(count)?;
                let (mut lo, mut hi) = (0, n + 1);
                self.exc = 1;
                while hi - lo > 1 {
                    let mid = (lo + hi) / 2;
                    self.store_dec(Dec::int(mid as i128), idx)?;
                    let mut c = Ordering::Equal;
                    for (k, v, asc) in keys {
                        c = self.compare(k, v)?;
                        if !asc {
                            c = c.reverse();
                        }
                        if c != Ordering::Equal {
                            break;
                        }
                    }
                    match c {
                        Ordering::Less => lo = mid,
                        Ordering::Greater => hi = mid,
                        Ordering::Equal => {
                            let ok = match more {
                                Some(m) => self.cond(m)?,
                                None => true,
                            };
                            self.exc = !ok as u8;
                            break;
                        }
                    }
                }
            }
            Op::Call { name, args, ret, handled } => self.call(name, args, ret, *handled)?,
            Op::Cancel(o) => {
                let v = self.val(o)?;
                let n = String::from_utf8_lossy(&v.b).to_string();
                if let Some(u) = self.find_unit(&n) {
                    let mut all = vec![u];
                    while let Some(u) = all.pop() {
                        self.close_files(u);
                        self.ready[u] = false;
                        all.extend((0..self.p.units.len()).filter(|&k| self.p.units[k].parent == Some(u)));
                    }
                }
            }
            Op::ExitProgram => {
                if self.frames.len() > 1 {
                    self.leave()?;
                }
            }
            Op::Goback => {
                if self.frames.len() == 1 {
                    self.frames.pop();
                } else {
                    self.leave()?;
                }
            }
            Op::Stop(e) => {
                if let Some(e) = e {
                    let c = self.int(e)? as i32;
                    self.set_return_code(c);
                }
                return Err(Stop::Run(self.return_code()));
            }
            Op::StopText(o) => {
                let v = self.val(o)?;
                let mut t = display(&v.a, &v.b);
                t.push(b'\n');
                self.host.out(&t);
                self.host.line();
            }
            Op::Open(m, f) => {
                self.opening = Some(*m);
                self.open(*m, *f)?;
            }
            Op::Close(f, lock) => {
                let d = self.p.files[*f].clone();
                self.opening = self.files[*f].mode;
                let s = self.files[*f].close(self.host, &d, *lock);
                self.status(*f, s)?;
            }
            Op::Read { file, next, into, key } => self.read(*file, *next, into, *key)?,
            Op::Write { file, rec, from, adv } => self.write(*file, rec, from, adv)?,
            Op::Rewrite { file, rec, from } => {
                let d = self.p.files[*file].clone();
                let r = self.record(&d, rec, from)?;
                let s = if matches!(d.org, Org::Rel | Org::Idx) {
                    let k = self.keys(&d);
                    let n = if d.org == Org::Rel { Some(self.rel_key(&d)?) } else { None };
                    self.files[*file].rewrite_key(&d, &k, &r, n)
                } else {
                    self.files[*file].rewrite_seq(&d, &r)
                };
                self.status(*file, s)?;
            }
            Op::Delete(f) => {
                let d = self.p.files[*f].clone();
                let k = self.keys(&d);
                let n = if d.org == Org::Rel { Some(self.rel_key(&d)?) } else { None };
                let a = d.rec.off as usize;
                let r = self.mem[a..a + d.max as usize].to_vec();
                let s = self.files[*f].delete(&d, &k, &r, n);
                self.status(*f, s)?;
            }
            Op::DeleteFile(f) => {
                let d = self.p.files[*f].clone();
                let n = self.file_name(&d)?;
                let s = if self.files[*f].is_open() {
                    "41"
                } else if self.host.remove(&n) {
                    "00"
                } else {
                    "35"
                };
                self.status(*f, s)?;
            }
            Op::Start { file, rel, key, first } => {
                let d = self.p.files[*file].clone();
                let (k, len) = key.unwrap_or((0, 0));
                let s = if d.org == Org::Rel {
                    let n = self.rel_key(&d)?;
                    self.files[*file].start(0, *rel, &[], n, *first)
                } else if d.org == Org::Idx {
                    let r = if k == 0 { d.key.as_ref().unwrap() } else { &d.alts[k - 1].0 };
                    let l = if len == 0 { r.len } else { len };
                    let v = self.mem[r.off as usize..(r.off + l) as usize].to_vec();
                    self.files[*file].start(k, *rel, &v, 0, *first)
                } else {
                    "47"
                };
                self.status(*file, s)?;
            }
            Op::IoCheck { file, handled } => self.io_check(*file, *handled)?,
            Op::SortStart { file, keys, order } => {
                self.sorts.insert(*file, SortFile { keys: keys.clone(), order: order.clone(), recs: vec![], at: 0 });
            }
            Op::SortUse(f, g) => {
                let v = self.all(*g)?;
                let n = self.p.files[*f].max as usize;
                let s = self.sorts.get_mut(f).unwrap();
                s.recs.extend(v.into_iter().map(|mut r| {
                    r.resize(n, b' ');
                    r
                }));
            }
            Op::MergeUse(f, from) => {
                // Sorting all of them, stable, is a merge if they are in order. GnuCOBOL does the same.
                for g in from {
                    let v = self.all(*g)?;
                    let n = self.p.files[*f].max as usize;
                    let s = self.sorts.get_mut(f).unwrap();
                    s.recs.extend(v.into_iter().map(|mut r| {
                        r.resize(n, b' ');
                        r
                    }));
                }
            }
            Op::SortRun(f) => {
                let s = self.sorts.get_mut(f).unwrap();
                Self::sorted(&s.keys, s.order.as_deref(), &mut s.recs);
                s.at = 0;
            }
            Op::SortGive(f, g) => {
                self.opening = Some(Mode::Output);
                self.open(Mode::Output, *g)?;
                self.io_check(*g, false)?;
                let d = self.p.files[*g].clone();
                let recs = std::mem::take(&mut self.sorts.get_mut(f).unwrap().recs);
                for r in &recs {
                    let mut r = r.clone();
                    r.resize(d.max as usize, b' ');
                    if matches!(d.org, Org::Rel | Org::Idx) {
                        let k = self.keys(&d);
                        self.files[*g].write_key(&d, &k, &r, None);
                    } else {
                        self.files[*g].write_seq(&d, &r);
                        if d.org == Org::Line {
                            self.files[*g].raw(b"\n");
                        }
                    }
                }
                self.sorts.get_mut(f).unwrap().recs = recs;
                self.files[*g].close(self.host, &d, false);
            }
            Op::SortEnd(f) => {
                self.sorts.remove(f);
                self.exc = 0;
            }
            Op::Release { file, rec, from } => {
                let d = self.p.files[*file].clone();
                let mut r = self.record(&d, rec, from)?;
                r.resize(d.max as usize, b' ');
                match self.sorts.get_mut(file) {
                    Some(s) => s.recs.push(r),
                    None => return fail("RELEASE outside the INPUT PROCEDURE of a SORT"),
                }
            }
            Op::Return { file, into } => {
                let d = self.p.files[*file].clone();
                let Some(s) = self.sorts.get_mut(file) else { return fail("RETURN outside the OUTPUT PROCEDURE of a SORT") };
                match s.recs.get(s.at) {
                    Some(r) => {
                        s.at += 1;
                        let a = d.rec.off as usize;
                        self.mem[a..a + r.len()].copy_from_slice(r);
                        let v = V { a: self.text1.clone(), b: r.clone() };
                        if let Some(t) = into {
                            self.store_v(&v, t)?;
                        }
                        self.exc = 0;
                    }
                    None => self.exc = 1,
                }
            }
            Op::SortTable { base, count, stride, keys, order } => {
                let n = self.int(count)?.max(0) as usize;
                let (a, _) = self.at(base)?;
                let w = *stride as usize;
                let mut recs: Vec<Vec<u8>> = (0..n).map(|k| self.mem[a + k * w..a + (k + 1) * w].to_vec()).collect();
                Self::sorted(keys, order.as_deref(), &mut recs);
                for (k, r) in recs.iter().enumerate() {
                    self.mem[a + k * w..a + (k + 1) * w].copy_from_slice(r);
                }
            }
            Op::Initiate(r) => self.initiate(*r)?,
            Op::Generate(r, g) => self.generate(*r, *g)?,
            Op::Terminate(r) => self.terminate(*r)?,
            Op::Suppress => self.suppress = true,
        }
        Ok(true)
    }

    fn accept(&mut self, v: V, r: &Ref) -> R<()> {
        let (x, n) = self.at(r)?;
        let a = self.attr(r);
        if a.is_float() {
            encode(&a, &crate::func::numval(&v.b), Round::Trunc, false, &mut self.mem[x..x + n]);
        } else if a.is_num() || a.kind == Kind::NumEd {
            // Like a MOVE of the text, but a DISPLAY number takes no more characters than it has
            let cut = if a.kind == Kind::Num { v.b.len().min(n) } else { v.b.len() };
            let from = Attr::text(cut);
            mov(&from, &v.b[..cut], &a, &mut self.mem[x..x + n]);
        } else {
            put_text(&v.b, a.just, &mut self.mem[x..x + n]);
        }
        Ok(())
    }
    fn accept_now(&mut self, r: &Ref, w: &Now) -> R<()> {
        let t = self.host.now();
        self.exc = 0;
        let days = crate::func::days_of(t.year, t.month, t.day);
        let yday = days - crate::func::days_of(t.year, 1, 1) + 1;
        let s = match w {
            Now::Date => format!("{:02}{:02}{:02}", t.year % 100, t.month, t.day),
            Now::Date8 => format!("{:04}{:02}{:02}", t.year, t.month, t.day),
            Now::Day => format!("{:02}{yday:03}", t.year % 100),
            Now::Day8 => format!("{:04}{yday:03}", t.year),
            Now::Time => format!("{:02}{:02}{:02}{:02}", t.hour, t.minute, t.second, t.hundredths),
            // Day 1 of COBOL, January 1, 1601, was a Monday
            Now::Weekday => ((days - 1).rem_euclid(7) + 1).to_string(),
            Now::Args => {
                let b = self.host.args().join(" ").into_bytes();
                let v = V { a: self.text1.clone(), b };
                return self.store_v(&v, r);
            }
            Now::ArgCount => self.host.args().len().to_string(),
            Now::Env(o) => {
                let v = self.val(o)?;
                let n = String::from_utf8_lossy(&v.b).trim().to_string();
                match self.host.env(&n) {
                    Some(s) => {
                        let v = V { a: self.text1.clone(), b: s.into_bytes() };
                        return self.store_v(&v, r);
                    }
                    None => {
                        self.raise("EC-IMP-ACCEPT");
                        return Ok(());
                    }
                }
            }
            Now::Nothing => {
                let n = self.env.clone();
                let b = self.host.env(&n).unwrap_or_default().into_bytes();
                let v = V { a: self.text1.clone(), b };
                return self.store_v(&v, r);
            }
        };
        let v = V { a: Rc::new(Attr::num(s.len() as i32, 0, false)), b: s.into_bytes() };
        self.store_v(&v, r)
    }
    pub fn stop_reason(&self) -> &str {
        &self.last_status
    }
}

fn holds(r: Rel, o: Ordering) -> bool {
    match r {
        Rel::Eq => o == Ordering::Equal,
        Rel::Ne => o != Ordering::Equal,
        Rel::Lt => o == Ordering::Less,
        Rel::Le => o != Ordering::Greater,
        Rel::Gt => o == Ordering::Greater,
        Rel::Ge => o != Ordering::Less,
    }
}
pub fn find(s: &[u8], t: &[u8], from: usize) -> Option<usize> {
    if t.is_empty() || s.len() < t.len() {
        return None;
    }
    (from..=s.len() - t.len()).find(|&k| s[k..].starts_with(t))
}

/// A number as GnuCOBOL describes the results of its functions: 9 or 20 digits if they are enough, or all there are.
pub fn number(d: Dec) -> V {
    let d = d.trim();
    let neg = d.is_neg();
    let bits = d.v.bits();
    let digits = if bits <= 31 {
        9
    } else if bits <= 64 {
        20
    } else {
        // How GMP counts: it can say one too many
        ((bits as f64 * std::f64::consts::LOG10_2) as i32) + 1
    };
    let digits = digits.max(d.scale).max(d.v.digits().len() as i32);
    let mut t = d.v.digits().into_bytes();
    if t.len() < digits as usize {
        let mut z = vec![b'0'; digits as usize - t.len()];
        z.extend(&t);
        t = z;
    }
    if neg {
        *t.last_mut().unwrap() += 0x40;
    }
    V { a: Rc::new(Attr::num(digits, d.scale, neg)), b: t }
}

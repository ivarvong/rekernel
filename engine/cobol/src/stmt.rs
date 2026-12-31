// SPDX-License-Identifier: MIT
//! The PROCEDURE DIVISION: statements to operations.
use crate::field::{Attr, Kind};
use crate::ir::*;
use crate::lex::{Tok, reserved};
use crate::num::Round;
use crate::parse::{Compiler, FUNCTIONS, Loop, NameQ, ProcRef, int_lit, plain};
use crate::pre::Res;
use std::rc::Rc;

const VERBS: &[&str] = &[
    "ACCEPT", "ADD", "ALTER", "CALL", "CANCEL", "CLOSE", "COMPUTE", "CONTINUE", "DELETE", "DISPLAY", "DIVIDE", "EVALUATE", "EXIT", "GENERATE", "GO", "GOBACK", "IF", "INITIALIZE", "INITIATE", "INSPECT", "MERGE", "MOVE", "MULTIPLY", "NEXT", "OPEN", "PERFORM", "READ", "RELEASE", "RETURN",
    "REWRITE", "SEARCH", "SET", "SORT", "START", "STOP", "STRING", "SUBTRACT", "SUPPRESS", "TERMINATE", "UNLOCK", "UNSTRING", "WRITE",
];

impl Compiler<'_> {
    pub fn emit(&mut self, op: Op) -> usize {
        self.u.ops.push(op);
        let l = self.line();
        self.u.lines.push(l);
        self.u.ops.len() - 1
    }
    fn here(&self) -> usize {
        self.u.ops.len()
    }
    fn land(&mut self, at: usize) {
        let h = self.here();
        match &mut self.u.ops[at] {
            Op::Jump(t) | Op::IfNot(_, t) | Op::If(_, t) | Op::IfExc(_, t) | Op::IfEop(_, t) | Op::TempDec(_, t) => *t = h,
            o => unreachable!("{o:?}"),
        }
    }
    fn is_verb(&self) -> bool {
        matches!(self.peek(), Tok::Word(w) if VERBS.contains(&w.as_str()))
    }

    // ------------------------------------------------------------ paragraphs

    pub fn procedure(&mut self) -> Res<()> {
        self.i += 1;
        self.need("DIVISION")?;
        if self.eat("USING") || self.eat("CHAINING") {
            let mut pass = Pass::Ref;
            while !self.is_dot() && !self.is("RETURNING") {
                if self.eat("BY") {
                    continue;
                }
                if self.eat("REFERENCE") {
                    pass = Pass::Ref;
                    continue;
                }
                if self.eat("VALUE") {
                    pass = Pass::Value;
                    continue;
                }
                self.eat("OPTIONAL");
                let r = self.refer()?;
                let Base::Link(n) = r.base else { return self.err(&format!("{} isn't in the LINKAGE SECTION", self.name_of(&r))) };
                if self.u.params.iter().any(|p| p.0 == n) {
                    return self.err(&format!("{} is there twice", self.name_of(&r)));
                }
                if self.items[r.item].parent.is_some() {
                    return self.err(&format!("{} is part of a record: a parameter has level 01 or 77", self.name_of(&r)));
                }
                let any = if self.items[r.item].any { r.odo.as_ref().map(|o| o.dep.off) } else { None };
                self.u.params.push((n, pass, r.len, any));
            }
        }
        if self.eat("RETURNING") {
            let r = self.refer()?;
            self.u.returning = Some(r);
        }
        self.dot()?;
        if self.eat("DECLARATIVES") {
            self.dot()?;
            while !(self.is("END") && self.is_at(1, "DECLARATIVES")) {
                if self.at_unit_end() {
                    return self.err("END DECLARATIVES is missing");
                }
                if !self.header()? {
                    if self.is("USE") {
                        self.use_()?;
                    } else {
                        self.sentence()?;
                    }
                }
            }
            self.i += 2;
            self.dot()?;
            self.close_section();
            self.section = None;
        }
        self.u.begin = self.here();
        while !self.at_unit_end() {
            if !self.header()? {
                self.sentence()?;
            }
        }
        self.close_section();
        Ok(())
    }
    /// A section or paragraph name.
    fn header(&mut self) -> Res<bool> {
        let name = match self.peek() {
            Tok::Word(w) if !VERBS.contains(&w.as_str()) && w != "USE" => w,
            Tok::Num(n) if !n.contains('.') => n,
            _ => return Ok(false),
        };
        let section = self.is_at(1, "SECTION");
        if !section && !matches!(self.peek_at(1), Tok::Dot) {
            return Ok(false);
        }
        if reserved(&name) && !section || reserved(&name) {
            return self.err(&format!("{name} isn't expected here"));
        }
        self.i += 1;
        if section {
            self.i += 1;
            if matches!(self.peek(), Tok::Num(_)) {
                self.i += 1; // a segment number
            }
            self.dot()?;
            self.close_section();
            if self.u.procs.iter().any(|p| p.name == name && p.is_section) {
                return self.err(&format!("there are two sections {name}"));
            }
            let start = self.here();
            self.u.procs.push(Proc { name, section: None, start, is_section: true });
            self.section = Some(self.u.procs.len() - 1);
        } else {
            self.i += 1;
            self.close_para();
            let start = self.here();
            self.u.procs.push(Proc { name, section: self.section, start, is_section: false });
            self.para = Some(self.u.procs.len() - 1);
        }
        Ok(true)
    }
    fn close_para(&mut self) {
        for x in std::mem::take(&mut self.para_exits) {
            self.land(x);
        }
        if let Some(p) = self.para.take() {
            self.emit(Op::End(p));
        }
    }
    fn close_section(&mut self) {
        self.close_para();
        for x in std::mem::take(&mut self.sect_exits) {
            self.land(x);
        }
        if let Some(s) = self.section.take() {
            self.emit(Op::End(s));
        }
    }
    fn sentence(&mut self) -> Res<()> {
        self.stmts()?;
        if !self.at_unit_end() || self.peek() == Tok::Dot {
            if self.peek() != Tok::Dot {
                let what = self.show();
                return self.err(&match what.as_str() {
                    w if w.starts_with("END-") => format!("{w} closes nothing"),
                    w => format!("{w} isn't expected here"),
                });
            }
            self.i += 1;
        }
        for x in std::mem::take(&mut self.sentence) {
            self.land(x);
        }
        Ok(())
    }
    pub fn stmts(&mut self) -> Res<()> {
        while self.is_verb() {
            self.stmt()?;
        }
        Ok(())
    }
    /// At least one statement.
    fn block(&mut self) -> Res<()> {
        if !self.is_verb() {
            return self.err(&format!("a statement is expected before {}", self.show()));
        }
        self.stmts()
    }
    fn use_(&mut self) -> Res<()> {
        self.i += 1;
        self.eat("GLOBAL");
        if self.eat("BEFORE") {
            self.need("REPORTING")?;
            let q = self.name_q()?;
            let s = self.section.ok_or("USE outside a section")?;
            self.use_report(&q, s)?;
            return self.dot();
        }
        if self.is("FOR") || self.is("DEBUGGING") {
            while !self.is_dot() {
                self.i += 1;
            }
            return self.dot();
        }
        self.eat("AFTER");
        self.eat("STANDARD");
        if !(self.eat("ERROR") || self.eat("EXCEPTION")) {
            return self.err("USE needs ERROR or EXCEPTION");
        }
        self.eat("PROCEDURE");
        self.eat("ON");
        let s = self.section.ok_or("USE outside a section")?;
        while !self.is_dot() {
            let w = self.word()?;
            match w.as_str() {
                "INPUT" => self.u.uses[0] = Some(s),
                "OUTPUT" => self.u.uses[1] = Some(s),
                "I-O" => self.u.uses[2] = Some(s),
                "EXTEND" => self.u.uses[3] = Some(s),
                _ => {
                    let Some(&f) = self.file_names.get(&w) else { return self.err(&format!("there is no file {w}")) };
                    self.files[f].uses = Some(s);
                }
            }
        }
        self.dot()
    }
    fn proc_ref(&mut self, last: bool) -> Res<usize> {
        let line = self.line();
        let n = match self.next() {
            Tok::Word(w) if !reserved(&w) => w,
            Tok::Num(n) => n,
            _ => {
                self.i -= 1;
                return self.err(&format!("a paragraph name is expected before {}", self.show()));
            }
        };
        let mut q = vec![];
        if self.eat("OF") || self.eat("IN") {
            q.push(self.word()?);
        }
        self.refs.push(ProcRef { name: NameQ(n, q), section: self.section, line, last });
        Ok(self.refs.len() - 1)
    }
    pub fn finish_procs(&mut self) -> Res<()> {
        let mut found = vec![];
        for r in &self.refs {
            let all: Vec<usize> = (0..self.u.procs.len()).filter(|&i| self.u.procs[i].name == r.name.0).collect();
            let hits: Vec<usize> = match r.name.1.first() {
                Some(s) => all.iter().copied().filter(|&i| self.u.procs[i].section.is_some_and(|x| self.u.procs[x].name == *s)).collect(),
                None => {
                    let near: Vec<usize> = all.iter().copied().filter(|&i| !self.u.procs[i].is_section && self.u.procs[i].section == r.section).collect();
                    if near.len() == 1 { near } else { all }
                }
            };
            match hits.len() {
                0 => return Err(format!("line {}: {} is not defined", r.line, r.name.0)),
                1 => found.push(hits[0]),
                _ => return Err(format!("line {}: {} is ambiguous", r.line, r.name.0)),
            }
        }
        let altered: Vec<usize> = self.alters.iter().map(|&r| found[r]).collect();
        for p in &self.u.procs {
            if self.names[self.unit].contains_key(&p.name) || self.file_names.get(&p.name).is_some_and(|f| self.u.files.contains(f)) {
                return Err(format!("{} is a data name and a procedure name", p.name));
            }
        }
        // Every paragraph name must be unique in its section
        for i in 0..self.u.procs.len() {
            for j in 0..i {
                let (a, b) = (&self.u.procs[i], &self.u.procs[j]);
                if a.name == b.name && (a.is_section || b.is_section || a.section == b.section) {
                    return Err(format!("there are two procedures {}", a.name));
                }
            }
        }
        for op in &mut self.u.ops {
            match op {
                Op::Perform(a, b) => {
                    *a = found[*a];
                    *b = found[*b];
                }
                Op::Goto(a) => *a = found[*a],
                Op::Alter(a, b) => {
                    *a = found[*a];
                    *b = found[*b];
                }
                Op::GotoDep(v, _) => v.iter_mut().for_each(|a| *a = found[*a]),
                _ => {}
            }
        }
        for p in altered {
            let at = self.u.procs[p].start;
            match self.u.ops.get(at).cloned() {
                Some(Op::Goto(to)) => {
                    self.u.ops[at] = Op::GotoAlter(p);
                    self.u.procs[p].start = at;
                    self.u.alters.push((p, to));
                }
                Some(Op::GotoAlter(_)) => {}
                _ => return Err(format!("ALTER {}: the paragraph is not a GO TO", self.u.procs[p].name)),
            }
        }
        Ok(())
    }

    // ------------------------------------------------------------ statements

    /// Which phrase begins here: with NOT, and its kind.
    fn phrase(&self) -> Option<(bool, u8, usize)> {
        let not = self.is("NOT");
        let mut k = not as usize;
        let prep = self.is_at(k, "ON") || self.is_at(k, "AT");
        if prep {
            k += 1;
        }
        let Tok::Word(w) = self.peek_at(k) else { return None };
        let (kind, n) = match w.as_str() {
            "SIZE" => (b'S', if self.is_at(k + 1, "ERROR") { 2 } else { return None }),
            "END" if self.is_at(k + 1, "PROGRAM") || self.is_at(k + 1, "DECLARATIVES") => return None,
            "END" => (b'E', 1),
            "INVALID" => (b'I', 1 + self.is_at(k + 1, "KEY") as usize),
            "OVERFLOW" => (b'O', 1),
            "EXCEPTION" => (b'X', 1),
            "END-OF-PAGE" | "EOP" => (b'P', 1),
            _ => return None,
        };
        Some((not, kind, k + n))
    }
    /// The phrases after a statement. Answers whether there were some, and whether one was without NOT.
    fn handlers(&mut self, kinds: &[u8]) -> Res<(bool, bool)> {
        let (mut any, mut plain, mut ends) = (false, false, vec![]);
        while let Some((not, kind, n)) = self.phrase() {
            if !kinds.contains(&kind) {
                break;
            }
            self.i += n;
            any = true;
            plain |= !not && kind != b'P';
            let skip = if kind == b'P' { self.emit(Op::IfEop(not, 0)) } else { self.emit(Op::IfExc(if not { 1 } else { 0 }, 0)) };
            self.block()?;
            ends.push(self.emit(Op::Jump(0)));
            self.land(skip);
        }
        for e in ends {
            self.land(e);
        }
        Ok((any, plain))
    }
    fn round(&mut self) -> Res<Round> {
        if !self.eat("ROUNDED") {
            return Ok(Round::Trunc);
        }
        if !self.eat("MODE") {
            return Ok(Round::NearestAway);
        }
        self.eat("IS");
        Ok(match self.word()?.as_str() {
            "AWAY-FROM-ZERO" => Round::AwayFromZero,
            "NEAREST-AWAY-FROM-ZERO" => Round::NearestAway,
            "NEAREST-EVEN" => Round::NearestEven,
            "NEAREST-TOWARD-ZERO" => Round::NearestToward,
            "PROHIBITED" => Round::Prohibited,
            "TOWARD-GREATER" => Round::Up,
            "TOWARD-LESSER" => Round::Down,
            "TRUNCATION" => Round::Trunc,
            w => return self.err(&format!("there is no rounding {w}")),
        })
    }
    fn targets(&mut self, how: To) -> Res<Vec<(Ref, Round, To)>> {
        let mut v = vec![];
        while v.is_empty() || self.is_name() {
            let r = self.num_ref()?;
            if how != To::Set && r.attr.kind == Kind::NumEd {
                return self.err(&format!("{} is edited and can only take a result", self.name_of(&r)));
            }
            v.push((r, self.round()?, how));
        }
        Ok(v)
    }
    fn arith(&mut self, e: Expr, to: Vec<(Ref, Round, To)>, end: &str) -> Res<()> {
        let at = self.emit(Op::Arith { e, to, strict: false });
        self.arith_end(&[at], end)
    }
    fn arith_end(&mut self, at: &[usize], end: &str) -> Res<()> {
        let (any, _) = self.handlers(b"S")?;
        for &a in at {
            match &mut self.u.ops[a] {
                Op::Arith { strict, .. } | Op::DivRem { strict, .. } => *strict = any,
                _ => {}
            }
        }
        self.eat(end);
        Ok(())
    }
    fn sum(&mut self, stop: &[&str]) -> Res<Expr> {
        let mut e: Option<Expr> = None;
        while !stop.iter().any(|s| self.is(s)) {
            let o = Expr::O(self.opnd()?);
            self.check_num(&o)?;
            let o = plain(o);
            e = Some(match e {
                None => o,
                Some(a) => Expr::Bin(b'+', Box::new(a), Box::new(o)),
            });
            if self.is_dot() {
                break;
            }
        }
        match e {
            Some(e) => Ok(e),
            None => self.err("a number is expected"),
        }
    }
    /// The pairs of items with the same name in two groups.
    fn pairs(&self, a: usize, b: usize, arith: bool, out: &mut Vec<(usize, usize)>) {
        for &x in &self.items[a].kids {
            let i = &self.items[x];
            if i.name.is_empty() || i.redefines.is_some() || i.occurs.is_some() || i.level >= 66 {
                continue;
            }
            for &y in &self.items[b].kids {
                let j = &self.items[y];
                if j.name != i.name || j.redefines.is_some() || j.occurs.is_some() || j.level >= 66 {
                    continue;
                }
                if !i.kids.is_empty() && !j.kids.is_empty() {
                    self.pairs(x, y, arith, out);
                } else if arith {
                    if i.attr.is_num() && j.attr.is_num() {
                        out.push((x, y));
                    }
                } else {
                    out.push((x, y));
                }
            }
        }
    }
    fn corr(&mut self, arith: bool, to: &str) -> Res<Vec<(Ref, Ref)>> {
        let a = self.refer()?;
        self.need(to)?;
        let mut all = vec![];
        loop {
            let b = self.refer()?;
            for r in [&a, &b] {
                if r.attr.kind != Kind::Group {
                    return self.err(&format!("CORRESPONDING needs groups, and {} is none", self.name_of(r)));
                }
            }
            let mut p = vec![];
            self.pairs(a.item, b.item, arith, &mut p);
            let part = |c: &Self, g: &Ref, i: usize| {
                let it = &c.items[i];
                Ref { base: g.base, off: g.off + it.off - c.items[g.item].off, len: it.size, subs: g.subs.clone(), odo: it.odo.clone(), attr: it.attr.clone(), refmod: None, item: i }
            };
            all.extend(p.into_iter().map(|(x, y)| (part(self, &a, x), part(self, &b, y))));
            if arith || !self.is_name() {
                return Ok(all);
            }
        }
    }

    fn need_display(&self, o: &Opnd) -> Res<()> {
        match o {
            Opnd::Ref(r) if r.attr.is_num() && r.attr.kind != Kind::Num => self.err(&format!("{} isn't USAGE DISPLAY", self.name_of(r))),
            _ => Ok(()),
        }
    }
    pub fn check_move(&self, from: &Opnd, to: &Ref) -> Res<()> {
        let k = if to.refmod.is_some() { Kind::Alnum } else { to.attr.kind };
        let numeric = to.refmod.is_none() && (to.attr.is_num() || k == Kind::NumEd);
        let bad = match from {
            Opnd::Ref(r) => {
                let s = if r.refmod.is_some() { Kind::Alnum } else { r.attr.kind };
                let num = r.refmod.is_none() && r.attr.is_num();
                match s {
                    Kind::Group => false,
                    _ if k == Kind::Group => false,
                    Kind::Alpha | Kind::AlnumEd => numeric,
                    _ if num && k == Kind::Alpha => true,
                    _ if num && matches!(k, Kind::Alnum | Kind::AlnumEd) => r.attr.scale > 0 && !r.attr.is_float(),
                    Kind::Pointer => k != Kind::Pointer,
                    Kind::NumEd => k == Kind::Alpha,
                    _ => false,
                }
            }
            Opnd::Lit(a, _) if a.is_num() => k == Kind::Alpha,
            Opnd::Lit(_, b) => k == Kind::Alpha && b.iter().any(|c| c.is_ascii_digit()),
            Opnd::Fig(Fig::Zero) => k == Kind::Alpha,
            Opnd::Fig(Fig::Space) => numeric,
            Opnd::Fig(Fig::Quote) => numeric,
            _ => false,
        };
        if bad {
            return self.err(&format!("this can't be moved to {}", self.name_of(to)));
        }
        Ok(())
    }

    fn stmt(&mut self) -> Res<()> {
        let v = self.word()?;
        match v.as_str() {
            "CONTINUE" => {}
            "MOVE" => {
                if self.eat("CORRESPONDING") || self.eat("CORR") {
                    for (a, b) in self.corr(false, "TO")? {
                        self.check_move(&Opnd::Ref(a.clone()), &b)?;
                        self.emit(Op::Move(Opnd::Ref(a), vec![b]));
                    }
                    return Ok(());
                }
                let from = self.opnd()?;
                self.need("TO")?;
                let mut to = vec![self.refer()?];
                while self.is_name() {
                    to.push(self.refer()?);
                }
                for t in &to {
                    self.check_move(&from, t)?;
                }
                if let Opnd::Lit(a, b) = &from
                    && !a.is_num()
                    && !b.iter().all(|c| c.is_ascii_digit())
                {
                    // GnuCOBOL puts the characters of a literal into a whole DISPLAY number as they are
                    for t in std::mem::take(&mut to) {
                        let raw = t.attr.kind == Kind::Num && t.attr.scale == 0 && !t.attr.sep && t.refmod.is_none();
                        let from = if raw {
                            let n = t.attr.size;
                            let mut v = vec![b'0'; n.saturating_sub(b.len())];
                            v.extend(&b[b.len().saturating_sub(n)..]);
                            if let Some(l) = v.last_mut()
                                && t.attr.signed
                                && !l.is_ascii_digit()
                            {
                                *l = b'0';
                            }
                            Opnd::Lit(Rc::new(Attr { kind: Kind::Group, ..Attr::text(n) }), v.into())
                        } else {
                            from.clone()
                        };
                        self.emit(Op::Move(from, vec![t]));
                    }
                    return Ok(());
                }
                self.emit(Op::Move(from, to));
            }
            "ADD" | "SUBTRACT" => {
                let how = if v == "ADD" { To::Add } else { To::Sub };
                let prep = if v == "ADD" { "TO" } else { "FROM" };
                let end = if v == "ADD" { "END-ADD" } else { "END-SUBTRACT" };
                if self.eat("CORRESPONDING") || self.eat("CORR") {
                    let p = self.corr(true, prep)?;
                    let round = self.round()?;
                    // One statement with one ON SIZE ERROR for all of them
                    let first = self.emit(Op::TempSet(usize::MAX, Expr::Num(crate::num::Dec::int(0))));
                    let at: Vec<usize> = p.into_iter().map(|(a, b)| self.emit(Op::Arith { e: Expr::O(Opnd::Ref(a)), to: vec![(b, round, how)], strict: false })).collect();
                    let last = self.emit(Op::TempDec(usize::MAX, first));
                    self.u.ops[last] = Op::TempDec(usize::MAX, last + 1);
                    return self.arith_end(&at, end);
                }
                let e = self.sum(&[prep, "GIVING"])?;
                if self.eat("GIVING") {
                    if v == "SUBTRACT" {
                        return self.err("SUBTRACT needs FROM");
                    }
                    let to = self.targets(To::Set)?;
                    return self.arith(e, to, end);
                }
                self.i += 1;
                let at = self.i;
                let b = Expr::O(self.opnd()?);
                if self.eat("GIVING") {
                    self.check_num(&b)?;
                    let to = self.targets(To::Set)?;
                    let e = if v == "ADD" { Expr::Bin(b'+', Box::new(e), Box::new(plain(b))) } else { Expr::Bin(b'-', Box::new(plain(b)), Box::new(e)) };
                    return self.arith(e, to, end);
                }
                self.i = at;
                let to = self.targets(how)?;
                self.arith(e, to, end)?;
            }
            "MULTIPLY" => {
                let a = plain(Expr::O(self.opnd()?));
                self.check_num(&a)?;
                self.need("BY")?;
                let at = self.i;
                let b = plain(Expr::O(self.opnd()?));
                if self.eat("GIVING") {
                    self.check_num(&b)?;
                    let to = self.targets(To::Set)?;
                    return self.arith(Expr::Bin(b'*', Box::new(a), Box::new(b)), to, "END-MULTIPLY");
                }
                self.i = at;
                let to = self.targets(To::Mul)?;
                self.arith(a, to, "END-MULTIPLY")?;
            }
            "DIVIDE" => {
                let a = plain(Expr::O(self.opnd()?));
                self.check_num(&a)?;
                let into = self.eat("INTO");
                if !into {
                    self.need("BY")?;
                }
                let at = self.i;
                let b = plain(Expr::O(self.opnd()?));
                if self.eat("GIVING") {
                    self.check_num(&b)?;
                    let to = self.targets(To::Set)?;
                    let (x, y) = if into { (b, a) } else { (a, b) };
                    if self.eat("REMAINDER") {
                        let r = self.num_ref()?;
                        if to.len() != 1 {
                            return self.err("REMAINDER goes with one quotient");
                        }
                        let (q, round, _) = to.into_iter().next().unwrap();
                        let at = self.emit(Op::DivRem { a: x, b: y, q: (q, round), r, strict: false });
                        return self.arith_end(&[at], "END-DIVIDE");
                    }
                    return self.arith(Expr::Bin(b'/', Box::new(x), Box::new(y)), to, "END-DIVIDE");
                }
                if !into {
                    return self.err("DIVIDE BY needs GIVING");
                }
                self.i = at;
                let to = self.targets(To::Div)?;
                self.arith(a, to, "END-DIVIDE")?;
            }
            "COMPUTE" => {
                let to = self.targets(To::Set)?;
                if !self.eat_sym("=") && !self.eat("EQUAL") {
                    return self.err(&format!("= is expected before {}", self.show()));
                }
                let e = self.num_expr()?;
                self.arith(e, to, "END-COMPUTE")?;
            }
            "IF" => {
                let c = self.cond()?;
                self.eat("THEN");
                let no = self.emit(Op::IfNot(c, 0));
                self.branch()?;
                if self.eat("ELSE") {
                    let out = self.emit(Op::Jump(0));
                    self.land(no);
                    self.branch()?;
                    self.land(out);
                } else {
                    self.land(no);
                }
                self.eat("END-IF");
            }
            "NEXT" => {
                self.need("SENTENCE")?;
                let j = self.emit(Op::Jump(0));
                self.sentence.push(j);
            }
            "EVALUATE" => self.evaluate()?,
            "PERFORM" => self.perform()?,
            "GO" => {
                self.eat("TO");
                if self.is_dot() {
                    let p = self.para.ok_or("GO TO without a name needs a paragraph")?;
                    self.emit(Op::GotoAlter(p));
                    return Ok(());
                }
                let mut v = vec![];
                while matches!(self.peek(), Tok::Num(_)) || matches!(self.peek(), Tok::Word(w) if !reserved(&w)) {
                    v.push(self.proc_ref(false)?);
                }
                if self.eat("DEPENDING") {
                    self.eat("ON");
                    let r = Expr::O(Opnd::Ref(self.refer()?));
                    self.check_num(&r)?;
                    self.emit(Op::GotoDep(v, r));
                } else if v.is_empty() {
                    return self.err("a paragraph name is expected");
                } else if v.len() > 1 {
                    return self.err("GO TO with several names needs DEPENDING ON");
                } else {
                    self.emit(Op::Goto(v[0]));
                }
            }
            "ALTER" => {
                while !self.is_dot() && !self.is_verb() {
                    let a = self.proc_ref(false)?;
                    self.need("TO")?;
                    if self.eat("PROCEED") {
                        self.need("TO")?;
                    }
                    let b = self.proc_ref(false)?;
                    self.alters.insert(a);
                    self.emit(Op::Alter(a, b));
                }
            }
            "EXIT" => match self.peek() {
                Tok::Word(w) => match w.as_str() {
                    "PROGRAM" | "FUNCTION" => {
                        self.i += 1;
                        if self.eat("RETURNING") || self.eat("GIVING") {
                            let e = self.num_expr()?;
                            let rc = self.mk_ref(self.specials["RETURN-CODE"], vec![], None)?;
                            self.emit(Op::Arith { e, to: vec![(rc, Round::Trunc, To::Set)], strict: false });
                        }
                        self.emit(Op::ExitProgram);
                    }
                    "PARAGRAPH" => {
                        self.i += 1;
                        let j = self.emit(Op::Jump(0));
                        if self.para.is_none() {
                            return self.err("EXIT PARAGRAPH outside a paragraph");
                        }
                        self.para_exits.push(j);
                    }
                    "SECTION" => {
                        self.i += 1;
                        let j = self.emit(Op::Jump(0));
                        if self.section.is_none() {
                            return self.err("EXIT SECTION outside a section");
                        }
                        self.sect_exits.push(j);
                    }
                    "PERFORM" => {
                        self.i += 1;
                        let cycle = self.eat("CYCLE");
                        let j = self.emit(Op::Jump(0));
                        let Some(l) = self.loops.last_mut() else { return self.err("EXIT PERFORM outside an inline PERFORM") };
                        if cycle { l.cycles.push(j) } else { l.exits.push(j) }
                    }
                    _ => {}
                },
                _ => {}
            },
            "STOP" => {
                if self.eat("RUN") {
                    let with = self.eat("WITH");
                    if self.is("NORMAL") || self.is("ERROR") {
                        let bad = self.is("ERROR");
                        self.i += 1;
                        self.eat("STATUS");
                        let e = if self.operand_here() { self.num_expr()? } else { Expr::Num(crate::num::Dec::int(bad as i128)) };
                        self.emit(Op::Stop(Some(e)));
                        return Ok(());
                    } else if with {
                        return self.err("NORMAL or ERROR is expected");
                    }
                    self.i += (self.is("RETURNING") || self.is("GIVING")) as usize;
                    let e = if self.operand_here() { Some(self.num_expr()?) } else { None };
                    self.emit(Op::Stop(e));
                } else {
                    let l = self.literal()?;
                    self.emit(Op::StopText(l));
                }
            }
            "GOBACK" => {
                if self.eat("RETURNING") || self.eat("GIVING") {
                    let e = self.num_expr()?;
                    let rc = self.mk_ref(self.specials["RETURN-CODE"], vec![], None)?;
                    self.emit(Op::Arith { e, to: vec![(rc, Round::Trunc, To::Set)], strict: false });
                }
                self.emit(Op::Goback);
            }
            "DISPLAY" => {
                let mut what = vec![];
                while self.operand_here() {
                    what.push(self.opnd()?);
                }
                if what.is_empty() {
                    return self.err("DISPLAY needs something to show");
                }
                let (mut newline, mut err) = (true, false);
                loop {
                    if self.eat("UPON") {
                        let w = self.word()?;
                        let d = self.devices.get(&w).cloned().unwrap_or(w);
                        match d.as_str() {
                            "SYSERR" => err = true,
                            "ENVIRONMENT-NAME" | "ENVIRONMENT-VALUE" => {
                                self.emit(Op::SetEnv(what[0].clone(), d == "ENVIRONMENT-NAME"));
                                return Ok(());
                            }
                            d if crate::data::is_device(d) => {}
                            d => return self.err(&format!("there is no device {d}")),
                        }
                    } else if self.is("NO") || self.is("WITH") && self.is_at(1, "NO") {
                        self.eat("WITH");
                        self.i += 1;
                        self.eat("ADVANCING");
                        newline = false;
                    } else {
                        break;
                    }
                }
                self.emit(Op::Display { what, newline, err });
                // ON EXCEPTION after a DISPLAY belongs to it, also inside a CALL ... ON EXCEPTION
                self.handlers(b"X")?;
                self.eat("END-DISPLAY");
            }
            "ACCEPT" => {
                let r = self.refer()?;
                if self.eat("FROM") {
                    let w = self.word()?;
                    let d = self.devices.get(&w).cloned().unwrap_or(w);
                    let now = match d.as_str() {
                        "DATE" => {
                            if self.eat("YYYYMMDD") {
                                Now::Date8
                            } else {
                                Now::Date
                            }
                        }
                        "DAY" => {
                            if self.eat("YYYYDDD") {
                                Now::Day8
                            } else {
                                Now::Day
                            }
                        }
                        "TIME" => Now::Time,
                        "DAY-OF-WEEK" => Now::Weekday,
                        "COMMAND-LINE" | "ARGUMENT-VALUE" => Now::Args,
                        "ARGUMENT-NUMBER" => Now::ArgCount,
                        "ENVIRONMENT" => Now::Env(self.opnd()?),
                        "ENVIRONMENT-VALUE" => Now::Nothing,
                        "CONSOLE" | "SYSIN" | "SYSIPT" => {
                            self.emit(Op::Accept(r));
                            return Ok(());
                        }
                        d => return self.err(&format!("ACCEPT FROM {d} isn't supported")),
                    };
                    self.emit(Op::AcceptNow(r, now));
                } else {
                    self.emit(Op::Accept(r));
                }
                self.handlers(b"X")?;
                self.eat("END-ACCEPT");
            }
            "INITIALIZE" => self.initialize()?,
            "SET" => self.set()?,
            "STRING" => {
                let mut from: Vec<(Opnd, Option<Opnd>)> = vec![];
                loop {
                    let mut group = vec![];
                    while self.operand_here() {
                        let o = self.opnd()?;
                        self.need_display(&o)?;
                        group.push(o);
                    }
                    if group.is_empty() {
                        return self.err("STRING needs something to join");
                    }
                    let mut by = None;
                    if self.eat("DELIMITED") {
                        self.eat("BY");
                        by = if self.eat("SIZE") { None } else { Some(self.opnd()?) };
                    }
                    from.extend(group.into_iter().map(|g| (g, by.clone())));
                    if self.eat("INTO") {
                        break;
                    }
                }
                let to = self.refer()?;
                let mut ptr = None;
                if self.eat("WITH") || self.is("POINTER") {
                    self.need("POINTER")?;
                    ptr = Some(self.num_ref()?);
                }
                self.emit(Op::Str { from, to, ptr });
                self.handlers(b"O")?;
                self.eat("END-STRING");
            }
            "UNSTRING" => {
                let from = self.opnd()?;
                let mut delims = vec![];
                if self.eat("DELIMITED") {
                    self.eat("BY");
                    loop {
                        let all = self.eat("ALL");
                        delims.push((self.opnd()?, all));
                        if !self.eat("OR") {
                            break;
                        }
                    }
                }
                self.need("INTO")?;
                let mut into = vec![];
                while self.is_name() {
                    let to = self.refer()?;
                    let (mut delim, mut count) = (None, None);
                    if self.eat("DELIMITER") {
                        self.eat("IN");
                        delim = Some(self.refer()?);
                    }
                    if self.eat("COUNT") {
                        self.eat("IN");
                        count = Some(self.num_ref()?);
                    }
                    into.push(Into { to, delim, count });
                }
                let (mut ptr, mut tally) = (None, None);
                if self.eat("WITH") || self.is("POINTER") {
                    self.need("POINTER")?;
                    ptr = Some(self.num_ref()?);
                }
                if self.eat("TALLYING") {
                    self.eat("IN");
                    tally = Some(self.num_ref()?);
                }
                self.emit(Op::Unstr { from, delims, into, ptr, tally });
                self.handlers(b"O")?;
                self.eat("END-UNSTRING");
            }
            "INSPECT" => self.inspect()?,
            "SEARCH" => self.search()?,
            "CALL" => self.call()?,
            "CANCEL" => {
                while self.operand_here() {
                    let o = self.opnd()?;
                    self.emit(Op::Cancel(o));
                }
            }
            "OPEN" => {
                let mut mode = None;
                loop {
                    if self.eat("INPUT") {
                        mode = Some(Mode::Input);
                    } else if self.eat("OUTPUT") {
                        mode = Some(Mode::Output);
                    } else if self.eat("I-O") {
                        mode = Some(Mode::IO);
                    } else if self.eat("EXTEND") {
                        mode = Some(Mode::Extend);
                    } else if self.is_name() && mode.is_some() {
                        let f = self.real_file()?;
                        if self.eat("WITH") || self.is("REVERSED") || self.is("NO") || self.is("LOCK") {
                            self.eat("REVERSED");
                            if self.eat("NO") {
                                self.eat("REWIND");
                            }
                            self.eat("LOCK");
                        }
                        self.emit(Op::Open(mode.unwrap(), f));
                        self.emit(Op::IoCheck { file: f, handled: false });
                    } else {
                        break;
                    }
                }
                if mode.is_none() {
                    return self.err("OPEN needs INPUT, OUTPUT, I-O or EXTEND");
                }
            }
            "CLOSE" => {
                while self.is_name() {
                    let f = self.real_file()?;
                    let mut lock = false;
                    loop {
                        if self.eat("WITH") || self.eat("NO") || self.eat("REWIND") || self.eat("REEL") || self.eat("UNIT") || self.eat("FOR") || self.eat("REMOVAL") {
                        } else if self.eat("LOCK") {
                            lock = true;
                        } else {
                            break;
                        }
                    }
                    self.emit(Op::Close(f, lock));
                    self.emit(Op::IoCheck { file: f, handled: false });
                }
            }
            "READ" => {
                let f = self.real_file()?;
                let mut next = 0;
                if self.eat("NEXT") {
                    next = 1;
                } else if self.eat("PREVIOUS") {
                    if matches!(self.files[f].org, Org::Seq | Org::Line) {
                        return self.err("READ PREVIOUS needs an indexed or relative file");
                    }
                    next = -1;
                }
                self.eat("RECORD");
                let into = if self.eat("INTO") { Some(self.refer()?) } else { None };
                self.lock_phrase();
                let mut key = None;
                if self.eat("KEY") {
                    self.eat("IS");
                    let r = self.refer()?;
                    key = Some(self.key_of(f, &r)?.0);
                }
                self.lock_phrase();
                let d = &self.files[f];
                if next == 0 && (matches!(d.org, Org::Seq | Org::Line) || d.access == Access::Seq) {
                    next = 1;
                }
                // AT END on a READ that could be either makes it sequential
                if next == 0 && matches!(self.phrase(), Some((_, b'E', _))) {
                    next = 1;
                }
                self.emit(Op::Read { file: f, next, into, key });
                self.io_end(f, b"EI", "END-READ")?;
            }
            "WRITE" => {
                let rec = self.record()?;
                let f = self.items[rec.item].file.unwrap();
                if self.files[f].sort {
                    return self.err(&format!("{} is a sort file", self.files[f].name));
                }
                let from = if self.eat("FROM") { Some(self.opnd()?) } else { None };
                let mut adv = None;
                if self.is("BEFORE") || self.is("AFTER") {
                    let after = self.is("AFTER");
                    self.i += 1;
                    self.eat("ADVANCING");
                    let a = if self.eat("PAGE") {
                        Advance::Page
                    } else if matches!(self.peek(), Tok::Word(w) if self.devices.contains_key(&w)) {
                        self.i += 1;
                        Advance::Page
                    } else {
                        let o = self.opnd()?;
                        self.check_num(&Expr::O(o.clone()))?;
                        self.i += (self.is("LINE") || self.is("LINES")) as usize;
                        Advance::Lines(o)
                    };
                    adv = Some((after, a));
                }
                self.emit(Op::Write { file: f, rec, from, adv });
                self.io_end(f, b"IP", "END-WRITE")?;
            }
            "REWRITE" => {
                let rec = self.record()?;
                let f = self.items[rec.item].file.unwrap();
                if self.files[f].sort {
                    return self.err(&format!("{} is a sort file", self.files[f].name));
                }
                let from = if self.eat("FROM") { Some(self.opnd()?) } else { None };
                self.lock_phrase();
                self.emit(Op::Rewrite { file: f, rec, from });
                self.io_end(f, b"I", "END-REWRITE")?;
            }
            "DELETE" => {
                if self.eat("FILE") {
                    while self.is_name() {
                        let f = self.real_file()?;
                        self.emit(Op::DeleteFile(f));
                        self.emit(Op::IoCheck { file: f, handled: false });
                    }
                    self.eat("END-DELETE");
                    return Ok(());
                }
                let f = self.real_file()?;
                self.eat("RECORD");
                if self.files[f].org == Org::Line {
                    return self.err("DELETE needs an indexed or relative file");
                }
                self.emit(Op::Delete(f));
                self.io_end(f, b"I", "END-DELETE")?;
            }
            "START" => {
                let f = self.real_file()?;
                let (mut rel, mut key, mut first) = (Rel::Eq, None, 0);
                if self.eat("FIRST") {
                    first = 1;
                } else if self.eat("LAST") {
                    first = -1;
                } else if self.eat("KEY") {
                    self.eat("IS");
                    let not = self.eat("NOT");
                    let Some(r) = self.relation() else { return self.err("START needs a comparison") };
                    rel = if not { crate::parse::negate(r) } else { r };
                    let k = self.refer()?;
                    key = Some(self.key_of(f, &k)?);
                }
                if self.files[f].access == Access::Random {
                    return self.err("START needs ACCESS SEQUENTIAL or DYNAMIC");
                }
                self.emit(Op::Start { file: f, rel, key, first });
                self.io_end(f, b"I", "END-START")?;
            }
            "UNLOCK" => {
                self.real_file()?;
                self.i += (self.is("RECORD") || self.is("RECORDS")) as usize;
            }
            "SORT" | "MERGE" => self.sort(v == "MERGE")?,
            "RELEASE" => {
                let rec = self.record()?;
                let f = self.items[rec.item].file.unwrap();
                if !self.files[f].sort {
                    return self.err(&format!("{} isn't a sort file", self.files[f].name));
                }
                let from = if self.eat("FROM") { Some(self.opnd()?) } else { None };
                self.emit(Op::Release { file: f, rec, from });
            }
            "RETURN" => {
                let f = self.file()?;
                self.eat("RECORD");
                let into = if self.eat("INTO") { Some(self.refer()?) } else { None };
                self.emit(Op::Return { file: f, into });
                self.handlers(b"E")?;
                self.eat("END-RETURN");
            }
            "INITIATE" | "TERMINATE" => {
                while self.is_name() {
                    let w = self.word()?;
                    let Some(&r) = self.report_names.get(&w) else { return self.err(&format!("there is no report {w}")) };
                    self.emit(if v == "INITIATE" { Op::Initiate(r) } else { Op::Terminate(r) });
                }
            }
            "GENERATE" => {
                let q = self.name_q()?;
                let op = self.generate(&q)?;
                self.emit(op);
            }
            "SUPPRESS" => {
                self.eat("PRINTING");
                self.emit(Op::Suppress);
            }
            _ => return self.err(&format!("{v} isn't supported")),
        }
        Ok(())
    }
    fn lock_phrase(&mut self) {
        while self.is("LOCK") || self.is("WITH") && (self.is_at(1, "LOCK") || self.is_at(1, "NO") || self.is_at(1, "KEPT")) || self.is("NO") && self.is_at(1, "LOCK") {
            self.i += 1;
        }
    }
    fn branch(&mut self) -> Res<()> {
        if !self.is_verb() {
            return self.err(&format!("a statement is expected before {}", self.show()));
        }
        self.stmts()
    }
    fn io_end(&mut self, f: usize, kinds: &[u8], end: &str) -> Res<()> {
        let at = self.emit(Op::IoCheck { file: f, handled: false });
        if matches!(self.files[f].org, Org::Seq | Org::Line) && matches!(self.phrase(), Some((_, b'I', _))) && kinds.contains(&b'I') {
            return self.err("INVALID KEY needs an indexed or relative file");
        }
        let (_, plain) = self.handlers(kinds)?;
        self.u.ops[at] = Op::IoCheck { file: f, handled: plain };
        self.eat(end);
        Ok(())
    }
    /// A file for OPEN, READ and the others: not one that only SORT uses.
    fn real_file(&mut self) -> Res<usize> {
        let f = self.file()?;
        if self.files[f].sort {
            self.i -= 1;
            return self.err(&format!("{} is a sort file", self.files[f].name));
        }
        Ok(f)
    }
    fn file(&mut self) -> Res<usize> {
        let w = self.word()?;
        match self.file_names.get(&w) {
            Some(&f) => Ok(f),
            None => {
                self.i -= 1;
                self.err(&format!("{w} isn't a file"))
            }
        }
    }
    fn record(&mut self) -> Res<Ref> {
        if self.eat("FILE") {
            let f = self.file()?;
            let r = self.files[f].records[0];
            return self.mk_ref(r, vec![], None);
        }
        let r = self.refer()?;
        if self.items.get(r.item).is_none_or(|i| i.file.is_none() || i.parent.is_some()) {
            return self.err(&format!("{} isn't the record of a file", self.name_of(&r)));
        }
        Ok(r)
    }
    /// Which key of a file this is: 0 the record key, then the alternate ones; and the length to compare.
    fn key_of(&self, f: usize, r: &Ref) -> Res<(usize, u32)> {
        let d = &self.files[f];
        if d.org == Org::Rel {
            return Ok((0, 0));
        }
        for (i, k) in d.key.iter().chain(d.alts.iter().map(|a| &a.0)).enumerate() {
            if k.off == r.off && r.len <= k.len {
                return Ok((i, r.len));
            }
        }
        self.err(&format!("{} isn't a key of {}", self.name_of(r), d.name))
    }

    fn evaluate(&mut self) -> Res<()> {
        enum S {
            Bool(bool),
            Cond(Cond),
            Expr(Expr),
        }
        let mut subjects = vec![];
        loop {
            subjects.push(if self.eat("TRUE") {
                S::Bool(true)
            } else if self.eat("FALSE") {
                S::Bool(false)
            } else {
                let at = self.i;
                match self.cond() {
                    Ok(c) if self.is("ALSO") || self.is("WHEN") => S::Cond(c),
                    _ => {
                        self.i = at;
                        S::Expr(self.expr()?)
                    }
                }
            });
            if !self.eat("ALSO") {
                break;
            }
        }
        if !self.is("WHEN") {
            return self.err(&format!("WHEN is expected before {}", self.show()));
        }
        let mut outs = vec![];
        let mut other = false;
        while self.is("WHEN") {
            if other {
                return self.err("WHEN OTHER must be the last");
            }
            let mut hits = vec![];
            while self.eat("WHEN") {
                if self.eat("OTHER") {
                    other = true;
                    break;
                }
                let mut all: Option<Cond> = None;
                for (n, s) in subjects.iter().enumerate() {
                    if n > 0 {
                        self.need("ALSO")?;
                    }
                    let c = if self.eat("ANY") {
                        Cond::Const(true)
                    } else {
                        match s {
                            S::Bool(b) => {
                                let c = if self.eat("TRUE") {
                                    Cond::Const(true)
                                } else if self.eat("FALSE") {
                                    Cond::Const(false)
                                } else {
                                    self.cond()?
                                };
                                if *b { c } else { Cond::Not(Box::new(c)) }
                            }
                            S::Cond(c) => {
                                let not = self.eat("NOT");
                                if self.eat("TRUE") {
                                    if not { Cond::Not(Box::new(c.clone())) } else { c.clone() }
                                } else if self.eat("FALSE") {
                                    if not { c.clone() } else { Cond::Not(Box::new(c.clone())) }
                                } else {
                                    return self.err("WHEN needs TRUE or FALSE here");
                                }
                            }
                            S::Expr(e) => {
                                let not = self.eat("NOT");
                                let c = if let Some(r) = self.relation() {
                                    let b = self.expr()?;
                                    Cond::Cmp(r, e.clone(), b)
                                } else {
                                    let a = self.expr()?;
                                    if self.eat("THRU") || self.eat("THROUGH") {
                                        let b = self.expr()?;
                                        Cond::And(Box::new(Cond::Cmp(Rel::Ge, e.clone(), a)), Box::new(Cond::Cmp(Rel::Le, e.clone(), b)))
                                    } else {
                                        Cond::Cmp(Rel::Eq, e.clone(), a)
                                    }
                                };
                                if not { Cond::Not(Box::new(c)) } else { c }
                            }
                        }
                    };
                    all = Some(match all {
                        None => c,
                        Some(a) => Cond::And(Box::new(a), Box::new(c)),
                    });
                }
                hits.push(self.emit(Op::If(all.unwrap(), 0)));
            }
            let skip = if other { None } else { Some(self.emit(Op::Jump(0))) };
            for h in hits {
                self.land(h);
            }
            self.stmts()?;
            outs.push(self.emit(Op::Jump(0)));
            if let Some(s) = skip {
                self.land(s);
            }
        }
        for o in outs {
            self.land(o);
        }
        self.eat("END-EVALUATE");
        Ok(())
    }

    fn perform(&mut self) -> Res<()> {
        // Out of line, if a paragraph name stands here
        let mut target = None;
        let inline_times = {
            let at = self.i;
            let r = if matches!(self.peek(), Tok::Num(_)) && self.is_at(1, "TIMES") {
                true
            } else if self.is_name() && !matches!(self.peek_at(1), Tok::Dot) {
                self.refer().is_ok() && self.is("TIMES")
            } else {
                false
            };
            self.i = at;
            r
        };
        let forever = matches!(self.peek(), Tok::Word(w) if w == "FOREVER");
        if !inline_times && !forever && (self.is_name() || matches!(self.peek(), Tok::Num(_))) {
            let a = self.proc_ref(false)?;
            let b = if self.eat("THRU") || self.eat("THROUGH") { self.proc_ref(true)? } else { a };
            target = Some((a, b));
        }
        let mut after = false;
        if self.eat("WITH") || self.is("TEST") {
            self.need("TEST")?;
            after = self.eat("AFTER");
            if !after {
                self.need("BEFORE")?;
            }
        }
        if target.is_none() {
            self.loops.push(Loop::default());
        }
        let body = |c: &mut Self| -> Res<()> {
            match target {
                Some((a, b)) => {
                    c.emit(Op::Perform(a, b));
                }
                None => {
                    c.stmts()?;
                    let l = std::mem::take(&mut c.loops.last_mut().unwrap().cycles);
                    for x in l {
                        c.land(x);
                    }
                }
            }
            Ok(())
        };
        let forever = target.is_none() && matches!(self.peek(), Tok::Word(w) if w == "FOREVER");
        if forever || self.eat("UNTIL") {
            if forever || self.is("EXIT") {
                self.i += 1;
                let top = self.here();
                body(self)?;
                self.emit(Op::Jump(top));
            } else {
                let c = self.cond()?;
                let top = self.here();
                if after {
                    body(self)?;
                    self.emit(Op::IfNot(c, top));
                } else {
                    let out = self.emit(Op::If(c, 0));
                    body(self)?;
                    self.emit(Op::Jump(top));
                    self.land(out);
                }
            }
        } else if self.eat("VARYING") {
            let mut v = vec![];
            loop {
                let r = self.num_ref()?;
                self.need("FROM")?;
                let from = self.num_expr()?;
                self.need("BY")?;
                let by = self.num_expr()?;
                self.need("UNTIL")?;
                let c = self.cond()?;
                v.push((r, from, by, c));
                if !self.eat("AFTER") {
                    break;
                }
            }
            let set = |c: &mut Self, r: &Ref, e: &Expr, how: To| {
                c.emit(Op::Arith { e: e.clone(), to: vec![(r.clone(), Round::Trunc, how)], strict: false });
            };
            for (r, from, ..) in &v {
                set(self, r, from, To::Set);
            }
            let n = v.len();
            if after {
                let top = self.here();
                body(self)?;
                for k in (0..n).rev() {
                    let done = self.emit(Op::If(v[k].3.clone(), 0));
                    set(self, &v[k].0, &v[k].2, To::Add);
                    for w in &v[k + 1..] {
                        set(self, &w.0, &w.1, To::Set);
                    }
                    self.emit(Op::Jump(top));
                    self.land(done);
                }
            } else {
                let tops: Vec<usize> = v
                    .iter()
                    .map(|x| self.emit(Op::If(x.3.clone(), 0)))
                    .collect();
                body(self)?;
                for k in (0..n).rev() {
                    // The outer one goes on first, then the inner one starts again, maybe from the outer one
                    set(self, &v[k].0, &v[k].2, To::Add);
                    if k + 1 < n {
                        set(self, &v[k + 1].0, &v[k + 1].1, To::Set);
                    }
                    self.emit(Op::Jump(tops[k]));
                    self.land(tops[k]);
                }
            }
        } else if target.is_some() && !self.operand_here() || target.is_none() && !inline_times {
            if target.is_none() && !self.is_verb() && !self.is("END-PERFORM") {
                return self.err(&format!("{} isn't expected after PERFORM", self.show()));
            }
            body(self)?;
        } else {
            let n = self.num_expr()?;
            self.need("TIMES")?;
            let t = self.u.temps;
            self.u.temps += 1;
            self.emit(Op::TempSet(t, n));
            let top = self.emit(Op::TempDec(t, 0));
            body(self)?;
            self.emit(Op::Jump(top));
            self.land(top);
        }
        if target.is_none() {
            self.need("END-PERFORM")?;
            for x in self.loops.pop().unwrap().exits {
                self.land(x);
            }
        }
        Ok(())
    }

    fn initialize(&mut self) -> Res<()> {
        let mut to = vec![];
        while self.is_name() {
            to.push(self.refer()?);
        }
        let filler = self.is("WITH") && self.is_at(1, "FILLER") || self.is("FILLER");
        if filler {
            self.eat("WITH");
            self.i += 1;
        }
        let mut value = None; // TO VALUE: categories, or all
        let mut repl: Vec<(String, Opnd)> = vec![];
        let mut default = false;
        let cat = |c: &mut Self| -> Res<String> {
            let w = c.word()?;
            if matches!(w.as_str(), "ALPHABETIC" | "ALPHANUMERIC" | "NUMERIC" | "ALPHANUMERIC-EDITED" | "NUMERIC-EDITED") { Ok(w) } else { c.err(&format!("{w} isn't a category")) }
        };
        loop {
            if self.is("ALL") || self.is("ALPHABETIC") || self.is("ALPHANUMERIC") || self.is("NUMERIC") || self.is("ALPHANUMERIC-EDITED") || self.is("NUMERIC-EDITED") {
                let c = if self.eat("ALL") { "ALL".to_string() } else { cat(self)? };
                self.eat("TO");
                self.need("VALUE")?;
                value = Some(c);
            } else if self.eat("THEN") {
            } else if self.eat("REPLACING") {
                while matches!(self.peek(), Tok::Word(w) if w.starts_with("ALPHA") || w.starts_with("NUMERIC")) {
                    let c = cat(self)?;
                    self.eat("DATA");
                    self.need("BY")?;
                    repl.push((c, self.opnd()?));
                }
            } else if self.eat("TO") {
                self.need("DEFAULT")?;
                default = true;
            } else if self.eat("DEFAULT") {
                default = true;
            } else {
                break;
            }
        }
        for r in to {
            let mut plan = vec![];
            self.init_plan(r.item, r.off_of(self), true, filler, &value, &repl, default, &mut plan);
            if r.refmod.is_some() {
                self.emit(Op::Move(Opnd::Fig(Fig::Space), vec![r]));
                continue;
            }
            self.emit(Op::Init(r, Rc::new(plan)));
        }
        Ok(())
    }
    #[allow(clippy::too_many_arguments)]
    fn init_plan(&self, id: usize, base: u32, top: bool, filler: bool, value: &Option<String>, repl: &[(String, Opnd)], default: bool, out: &mut Vec<Plan>) {
        let it = &self.items[id];
        if it.level == 88 || it.level == 66 || !top && (it.redefines.is_some() || matches!(it.attr.kind, Kind::Index | Kind::Pointer)) || it.kids.is_empty() && it.name.is_empty() && !filler {
            return;
        }
        let mut mine = vec![];
        let off = it.off - base;
        if it.kids.is_empty() {
            let k = it.attr.kind;
            let cat = match k {
                Kind::Alpha => "ALPHABETIC",
                Kind::Alnum | Kind::Group => "ALPHANUMERIC",
                Kind::AlnumEd => "ALPHANUMERIC-EDITED",
                Kind::NumEd => "NUMERIC-EDITED",
                _ => "NUMERIC",
            };
            // GnuCOBOL takes every VALUE, whatever category stands before TO VALUE
            let v = if let (Some(_), Some((v, _))) = (value, it.values.first()) {
                Some(v.clone())
            } else if let Some((_, v)) = repl.iter().find(|r| r.0 == cat) {
                Some(match v {
                    Opnd::Lit(a, b) => {
                        let mut t = vec![0; it.attr.size];
                        crate::field::mov(a, b, &it.attr, &mut t);
                        Opnd::Lit(it.attr.clone(), t.into())
                    }
                    v => v.clone(),
                })
            } else if value.is_none() && repl.is_empty() || default {
                Some(Opnd::Fig(if cat.starts_with("NUMERIC") { Fig::Zero } else { Fig::Space }))
            } else {
                None
            };
            if let Some(v) = v {
                mine.push(Plan::Put(0, it.attr.clone(), v));
            }
        } else {
            for &k in &it.kids {
                self.init_plan(k, it.off, false, filler, value, repl, default, &mut mine);
            }
        }
        if mine.is_empty() {
            return;
        }
        // The item's own place
        let times = if top { 1 } else { it.occurs.as_ref().map_or(1, |o| o.max) };
        fn moved(p: Plan, by: u32) -> Plan {
            match p {
                Plan::Put(o, a, v) => Plan::Put(o + by, a, v),
                Plan::Loop(o, n, s, v) => Plan::Loop(o + by, n, s, v),
            }
        }
        if times > 1 { out.push(Plan::Loop(off, times, it.size, mine)) } else { out.extend(mine.into_iter().map(|p| moved(p, off))) }
    }

    fn set(&mut self) -> Res<()> {
        loop {
            if self.eat("ENVIRONMENT") {
                let name = self.opnd()?;
                self.need("TO")?;
                let v = self.opnd()?;
                self.emit(Op::SetEnv(name, true));
                self.emit(Op::SetEnv(v, false));
            } else if self.eat("ADDRESS") {
                self.need("OF")?;
                let r = self.refer()?;
                let Base::Link(n) = r.base else { return self.err("only the address of a LINKAGE item can be set") };
                self.need("TO")?;
                if self.eat("ADDRESS") {
                    self.need("OF")?;
                    let b = self.refer()?;
                    self.emit(Op::SetAddr(b, n, true));
                } else if self.eat("NULL") || self.eat("NULLS") {
                    let rc = self.mk_ref(self.specials["RETURN-CODE"], vec![], None)?;
                    self.emit(Op::SetAddr(Ref { len: 0, ..rc }, n, true));
                } else {
                    let b = self.refer()?;
                    self.emit(Op::SetAddr(b, n, false));
                }
            } else {
                if let Tok::Word(w) = self.peek()
                    && self.switches.contains_key(&w)
                {
                    let mut v = vec![];
                    while let Tok::Word(w) = self.peek() {
                        let Some(&n) = self.switches.get(&w) else { break };
                        v.push(n);
                        self.i += 1;
                    }
                    self.need("TO")?;
                    let on = self.eat("ON");
                    if !on {
                        self.need("OFF")?;
                    }
                    for n in v {
                        self.emit(Op::SetSwitch(n, on));
                    }
                } else {
                    // Condition names, or items
                    let mut names = vec![];
                    let mut items = vec![];
                    while self.is_name() {
                        let q = self.name_q()?;
                        let id = self.find(&q)?;
                        if self.items[id].level == 88 {
                            let p = self.items[id].parent.unwrap();
                            names.push((id, self.refer_rest(p)?));
                        } else {
                            items.push(self.refer_rest(id)?);
                        }
                    }
                    if !names.is_empty() {
                        if !items.is_empty() {
                            return self.err("SET mixes conditions and items");
                        }
                        self.need("TO")?;
                        let yes = self.eat("TRUE");
                        if !yes {
                            self.need("FALSE")?;
                        }
                        for (id, r) in names {
                            let v = if yes { self.items[id].values[0].0.clone() } else { self.items[id].constant.clone().ok_or("this condition has no value for FALSE")? };
                            self.emit(Op::Move(v, vec![r]));
                        }
                    } else {
                        if items.is_empty() {
                            return self.err(&format!("SET {} isn't supported", self.show()));
                        }
                        let how = if self.eat("TO") {
                            0
                        } else if self.eat("UP") {
                            self.need("BY")?;
                            1
                        } else {
                            self.need("DOWN")?;
                            self.need("BY")?;
                            -1
                        };
                        if items[0].attr.kind == Kind::Pointer && how == 0 {
                            let o = if self.is("ADDRESS") || self.is("NULL") || self.is("NULLS") || self.is_name() { self.opnd()? } else { return self.err("a pointer is expected") };
                            self.emit(Op::SetPtr(items, o));
                        } else {
                            for r in &items {
                                if !r.attr.is_num() {
                                    return self.err(&format!("{} can't be set to a number", self.name_of(r)));
                                }
                            }
                            let e = self.num_expr()?;
                            for r in items {
                                self.emit(Op::SetIdx(r, how, e.clone()));
                            }
                        }
                    }
                }
            }
            if !self.is_name() && !self.is("ADDRESS") {
                return Ok(());
            }
        }
    }

    fn limits(&mut self) -> Res<(Option<Opnd>, Option<Opnd>)> {
        let (mut b, mut a) = (None, None);
        loop {
            if self.eat("BEFORE") {
                self.eat("INITIAL");
                b = Some(self.opnd()?);
            } else if self.eat("AFTER") {
                self.eat("INITIAL");
                a = Some(self.opnd()?);
            } else {
                return Ok((b, a));
            }
        }
    }
    fn inspect(&mut self) -> Res<()> {
        let what = self.opnd()?;
        let target = |c: &Self| match &what {
            Opnd::Ref(r) => Ok(r.clone()),
            _ => c.err("INSPECT can't change this"),
        };
        let mut some = false;
        if self.eat("TALLYING") {
            some = true;
            let mut v: Vec<Tally> = vec![];
            let mut count = self.num_ref()?;
            self.need("FOR")?;
            loop {
                if self.eat("CHARACTERS") {
                    let (before, after) = self.limits()?;
                    v.push(Tally { count: count.clone(), kind: b'C', what: None, before, after });
                } else if self.is("ALL") || self.is("LEADING") || self.is("TRAILING") {
                    let kind = if self.is("ALL") {
                        b'A'
                    } else if self.is("LEADING") {
                        b'L'
                    } else {
                        b'T'
                    };
                    self.i += 1;
                    let mut any = false;
                    while self.operand_here() && !(any && self.is("ALL")) {
                        let at = self.i;
                        let w = self.opnd()?;
                        if self.is("FOR") {
                            self.i = at;
                            break;
                        }
                        any = true;
                        let (before, after) = self.limits()?;
                        v.push(Tally { count: count.clone(), kind, what: Some(w), before, after });
                    }
                    if !any {
                        return self.err("INSPECT TALLYING needs something to count");
                    }
                } else if self.is_name() {
                    count = self.num_ref()?;
                    self.need("FOR")?;
                } else {
                    break;
                }
            }
            if v.is_empty() {
                return self.err("INSPECT TALLYING needs something to count");
            }
            self.emit(Op::Tallying(what.clone(), v));
        }
        if self.eat("REPLACING") {
            some = true;
            let mut v = vec![];
            loop {
                if self.eat("CHARACTERS") {
                    self.need("BY")?;
                    let by = self.opnd()?;
                    let (before, after) = self.limits()?;
                    v.push(Repl { kind: b'C', what: None, by, before, after });
                } else if self.is("ALL") || self.is("LEADING") || self.is("FIRST") || self.is("TRAILING") {
                    let Tok::Word(k) = self.next() else { unreachable!() };
                    while self.operand_here() {
                        let w = self.opnd()?;
                        self.need("BY")?;
                        let by = self.opnd()?;
                        if let (Opnd::Lit(_, a), Opnd::Lit(_, b)) = (&w, &by)
                            && a.len() != b.len()
                        {
                            return self.err("INSPECT REPLACING needs two of the same length");
                        }
                        let (before, after) = self.limits()?;
                        v.push(Repl { kind: k.as_bytes()[0], what: Some(w), by, before, after });
                        if self.is("ALL") {
                            break;
                        }
                    }
                } else {
                    break;
                }
            }
            if v.is_empty() {
                return self.err("INSPECT REPLACING needs something to replace");
            }
            let t = target(self)?;
            self.emit(Op::Replacing(t, v));
        }
        if self.eat("CONVERTING") {
            some = true;
            let a = self.opnd()?;
            self.need("TO")?;
            let b = self.opnd()?;
            if let (Opnd::Lit(_, a), Opnd::Lit(_, b)) = (&a, &b)
                && a.len() != b.len()
            {
                return self.err("INSPECT CONVERTING needs two of the same length");
            }
            let (before, after) = self.limits()?;
            let t = target(self)?;
            self.emit(Op::Converting(t, a, b, before, after));
        }
        if some { Ok(()) } else { self.err("INSPECT needs TALLYING, REPLACING or CONVERTING") }
    }

    fn search(&mut self) -> Res<()> {
        let all = self.eat("ALL");
        let q = self.name_q()?;
        let id = self.find(&q)?;
        let Some(o) = self.items[id].occurs.clone() else { return self.err(&format!("{} isn't a table", q.0)) };
        if self.sym("(") {
            // SEARCH takes the bare name; a subscript for the outer levels does no harm
            let mut d = 0;
            loop {
                if self.sym("(") {
                    d += 1
                } else if self.sym(")") {
                    d -= 1
                }
                self.i += 1;
                if d == 0 {
                    break;
                }
            }
        }
        let mut also = None;
        let mut index = o.indexes.first().copied();
        if self.eat("VARYING") {
            let r = self.refer()?;
            if o.indexes.contains(&r.item) { index = Some(r.item) } else { also = Some(r) }
        }
        let Some(ix) = index else { return self.err(&format!("{} has no index", q.0)) };
        let ix = self.mk_ref(ix, vec![], None)?;
        let count = match &o.dep {
            Some(d) => {
                let i = self.find(d)?;
                Expr::O(Opnd::Ref(self.mk_ref(i, vec![], None)?))
            }
            None => Expr::Num(crate::num::Dec::int(o.max as i128)),
        };
        let mut at_end = None;
        let over = self.emit(Op::Jump(0));
        if self.is("END") || self.is("AT") {
            self.eat("AT");
            self.need("END")?;
            at_end = Some(self.here());
            self.block()?;
        }
        let end_out = self.emit(Op::Jump(0));
        self.land(over);
        let mut outs = vec![end_out];
        if all {
            self.need("WHEN")?;
            let c = self.cond()?;
            let mut keys = vec![];
            let mut more = None;
            self.key_conds(&o.keys, c, &mut keys, &mut more)?;
            if keys.is_empty() {
                return self.err(&format!("SEARCH ALL {} needs a condition on its key", q.0));
            }
            self.emit(Op::SearchAll { idx: ix, count, keys, more });
            let fail = self.emit(Op::IfExc(0, at_end.unwrap_or(end_out)));
            let _ = fail;
            // IfExc(0, t) jumps if all went well: turn it round
            let t = at_end.unwrap_or(end_out);
            self.u.ops[fail] = Op::IfExc(1, t);
            if !self.eat("NEXT") {
                self.stmts()?;
            } else {
                self.need("SENTENCE")?;
                let j = self.emit(Op::Jump(0));
                self.sentence.push(j);
            }
        } else {
            let top = self.here();
            let ixe = Expr::O(Opnd::Ref(ix.clone()));
            self.emit(Op::If(Cond::Or(Box::new(Cond::Cmp(Rel::Gt, ixe.clone(), count)), Box::new(Cond::Cmp(Rel::Lt, ixe, Expr::Num(crate::num::Dec::int(1))))), at_end.unwrap_or(end_out)));
            if !self.is("WHEN") {
                return self.err("SEARCH needs WHEN");
            }
            while self.eat("WHEN") {
                let c = self.cond()?;
                let no = self.emit(Op::IfNot(c, 0));
                self.stmts()?;
                outs.push(self.emit(Op::Jump(0)));
                self.land(no);
            }
            let one = Expr::Num(crate::num::Dec::int(1));
            self.emit(Op::SetIdx(ix, 1, one.clone()));
            if let Some(r) = also {
                self.emit(Op::SetIdx(r, 1, one));
            }
            self.emit(Op::Jump(top));
        }
        for o in outs {
            self.land(o);
        }
        self.eat("END-SEARCH");
        Ok(())
    }
    fn key_conds(&self, keys: &[(bool, NameQ)], c: Cond, out: &mut Vec<(Expr, Expr, bool)>, more: &mut Option<Cond>) -> Res<()> {
        let asc = |e: &Expr| match e {
            Expr::O(Opnd::Ref(r)) => keys.iter().find(|k| self.find(&k.1).ok() == Some(r.item)).map(|k| k.0),
            _ => None,
        };
        match c {
            Cond::And(a, b) => {
                self.key_conds(keys, *a, out, more)?;
                self.key_conds(keys, *b, out, more)?;
            }
            Cond::Cmp(Rel::Eq, a, b) if asc(&a).is_some() => {
                let d = asc(&a).unwrap();
                out.push((a, b, d));
            }
            Cond::Cmp(Rel::Eq, a, b) if asc(&b).is_some() => {
                let d = asc(&b).unwrap();
                out.push((b, a, d));
            }
            Cond::Names(r, v) if v.len() == 1 && v[0].1.is_none() && asc(&Expr::O(Opnd::Ref(r.clone()))).is_some() => {
                let e = Expr::O(Opnd::Ref(r));
                let d = asc(&e).unwrap();
                out.push((e, Expr::O(v[0].0.clone()), d));
            }
            c => {
                *more = Some(match more.take() {
                    None => c,
                    Some(m) => Cond::And(Box::new(m), Box::new(c)),
                });
            }
        }
        Ok(())
    }

    fn call(&mut self) -> Res<()> {
        let name = self.opnd()?;
        let mut args = vec![];
        if self.eat("USING") {
            let mut pass = Pass::Ref;
            loop {
                if self.eat("BY") {
                } else if self.eat("REFERENCE") {
                    pass = Pass::Ref;
                } else if self.eat("CONTENT") {
                    pass = Pass::Content;
                } else if self.eat("VALUE") {
                    pass = Pass::Value;
                } else if self.eat("OMITTED") {
                    args.push(Arg { pass, what: None });
                } else if self.operand_here() && !(matches!(self.peek(), Tok::Sym(_)) && !self.signed_number()) {
                    let length = self.is("LENGTH");
                    let mut what = self.opnd()?;
                    if length && let Opnd::Lit(a, b) = &what {
                        // LENGTH OF goes as a binary number of four bytes
                        let n = crate::field::decode(a, b).to_i64() as i32;
                        what = Opnd::Lit(Rc::new(Attr { kind: Kind::Native, digits: 9, signed: true, ..Attr::text(4) }), n.to_le_bytes().to_vec().into());
                    }
                    if pass != Pass::Value
                        && let Opnd::Lit(a, b) = &what
                        && a.is_num()
                        && !length
                    {
                        // A number goes as a binary one, without its point, in four bytes if it fits
                        let n = crate::field::decode(a, b);
                        let n = crate::num::Dec { scale: 0, ..n }.to_i64();
                        let size = if (i32::MIN as i64..u32::MAX as i64).contains(&n) { 4 } else { 8 };
                        what = Opnd::Lit(Rc::new(Attr { kind: Kind::Native, digits: 9, signed: true, ..Attr::text(size) }), n.to_le_bytes()[..size].to_vec().into());
                    }
                    args.push(Arg { pass, what: Some(what) });
                } else {
                    break;
                }
            }
        }
        let ret = if self.eat("RETURNING") || self.eat("GIVING") {
            self.eat("INTO");
            let r = self.refer()?;
            if !(r.attr.is_num() || r.attr.kind == Kind::Pointer) || r.refmod.is_some() {
                return self.err(&format!("{} can't take a RETURN-CODE", self.name_of(&r)));
            }
            Some(r)
        } else {
            None
        };
        let at = self.emit(Op::Nop);
        let (_, plain) = self.handlers(b"XO")?;
        self.u.ops[at] = Op::Call { name, args, ret, handled: plain };
        self.eat("END-CALL");
        Ok(())
    }

    fn sort_keys(&mut self, group: Option<usize>, base: u32) -> Res<Vec<SortKey>> {
        let mut keys = vec![];
        loop {
            let at = self.i;
            self.eat("ON");
            let asc = self.is("ASCENDING");
            if !asc && !self.is("DESCENDING") {
                self.i = at;
                return Ok(keys);
            }
            self.i += 1;
            self.eat("KEY");
            self.eat("IS");
            while self.is_name() {
                let q = self.name_q()?;
                let id = self.find(&q)?;
                let it = &self.items[id];
                if let Some(g) = group
                    && !(it.off >= self.items[g].off && it.off + it.size <= self.items[g].off + self.items[g].size)
                {
                    return self.err(&format!("{} isn't in the table", q.0));
                }
                keys.push(SortKey { asc, off: it.off - base, attr: it.attr.clone() });
            }
        }
    }
    fn sort(&mut self, merge: bool) -> Res<()> {
        let Tok::Word(w) = self.peek() else { return self.err("SORT needs a file or a table") };
        let order = |c: &mut Self| -> Res<Option<Rc<[u8; 256]>>> {
            if c.eat("WITH") || c.is("DUPLICATES") {
                c.need("DUPLICATES")?;
                c.eat("IN");
                c.eat("ORDER");
            }
            if c.eat("COLLATING") || c.is("SEQUENCE") {
                c.need("SEQUENCE")?;
                c.eat("IS");
                let n = c.word()?;
                return match c.alphabets.get(&n) {
                    Some(a) => Ok(Some(a.clone())),
                    None => c.err(&format!("there is no alphabet {n}")),
                };
            }
            Ok(c.u.collate.clone())
        };
        if !self.file_names.contains_key(&w) {
            let q = self.name_q()?;
            let id = self.find(&q)?;
            let it = self.items[id].clone();
            let Some(o) = it.occurs else { return self.err(&format!("{} isn't a table", q.0)) };
            let mut keys = self.sort_keys(Some(id), it.off)?;
            if keys.is_empty() {
                for (asc, k) in &o.keys {
                    let i = self.find(k)?;
                    keys.push(SortKey { asc: *asc, off: self.items[i].off - it.off, attr: self.items[i].attr.clone() });
                }
            }
            if keys.is_empty() {
                keys.push(SortKey { asc: true, off: 0, attr: it.attr.clone() });
            }
            let order = order(self)?;
            let count = match &o.dep {
                Some(d) => {
                    let i = self.find(d)?;
                    Expr::O(Opnd::Ref(self.mk_ref(i, vec![], None)?))
                }
                None => Expr::Num(crate::num::Dec::int(o.max as i128)),
            };
            let base = Ref { base: it.base, off: it.off, len: it.size, subs: vec![], odo: None, attr: it.attr.clone(), refmod: None, item: id };
            self.emit(Op::SortTable { base, count, stride: it.size, keys, order });
            return Ok(());
        }
        let f = self.file()?;
        if self.files[f].org != Org::Sort {
            return self.err(&format!("{w} has no SD"));
        }
        let base = self.files[f].rec.off;
        let keys = self.sort_keys(None, base)?;
        if keys.is_empty() {
            return self.err("SORT needs a key");
        }
        let order = order(self)?;
        self.emit(Op::SortStart { file: f, keys, order });
        if self.eat("USING") {
            let mut from = vec![];
            while self.is_name() {
                from.push(self.file()?);
            }
            if merge {
                self.emit(Op::MergeUse(f, from));
            } else {
                for g in from {
                    self.emit(Op::SortUse(f, g));
                }
            }
        } else if self.eat("INPUT") {
            self.need("PROCEDURE")?;
            self.eat("IS");
            let a = self.proc_ref(false)?;
            let b = if self.eat("THRU") || self.eat("THROUGH") { self.proc_ref(true)? } else { a };
            self.emit(Op::Perform(a, b));
        } else {
            return self.err("SORT needs USING or INPUT PROCEDURE");
        }
        self.emit(Op::SortRun(f));
        if self.eat("GIVING") {
            while self.is_name() {
                let g = self.file()?;
                self.emit(Op::SortGive(f, g));
            }
        } else if self.eat("OUTPUT") {
            self.need("PROCEDURE")?;
            self.eat("IS");
            let a = self.proc_ref(false)?;
            let b = if self.eat("THRU") || self.eat("THROUGH") { self.proc_ref(true)? } else { a };
            self.emit(Op::Perform(a, b));
        } else {
            return self.err("SORT needs GIVING or OUTPUT PROCEDURE");
        }
        self.emit(Op::SortEnd(f));
        Ok(())
    }
}

impl Ref {
    /// Where the item itself lies, without this reference's subscripts.
    fn off_of(&self, c: &Compiler) -> u32 {
        c.items[self.item].off
    }
}

#[allow(dead_code)]
fn unused(_: &Attr, _: &[(&str, usize, usize)]) {
    let _ = (FUNCTIONS, int_lit(0));
}

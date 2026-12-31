// SPDX-License-Identifier: MIT
//! The REPORT SECTION.
use crate::data::Item;
use crate::field::{Attr, Kind, Pic};
use crate::ir::*;
use crate::lex::{Tok, reserved};
use crate::num::Round;
use crate::parse::{Compiler, NameQ};
use crate::pre::Res;
use std::rc::Rc;

#[derive(Clone, Debug)]
pub enum Raw {
    Value(Opnd),
    Source(usize, Round), // where the operand stands among the tokens
    Sum(usize),
}
#[derive(Clone, Debug)]
pub struct RawCol {
    pub line: usize,
    pub group: usize,
    pub col: Column,
    pub raw: Raw,
    pub present: Option<usize>,
}
#[derive(Clone, Debug)]
pub struct RawSum {
    pub names: Vec<NameQ>,
    pub upon: Vec<NameQ>,
    pub reset: Option<NameQ>, // FINAL as such
    pub group: usize,
    pub item: usize,
}
#[derive(Clone, Debug)]
pub struct RepInfo {
    pub report: usize,
    pub controls: Vec<NameQ>,
    pub cols: Vec<RawCol>,
    pub sums: Vec<RawSum>,
    pub on: Vec<(usize, NameQ)>, // the control of a heading or footing
    pub line: u32,
    pub done: bool,
}

impl Compiler<'_> {
    fn line_clause(&mut self) -> Res<Line> {
        self.i += (self.is("NUMBER") || self.is("NUMBERS")) as usize;
        self.i += (self.is("IS") || self.is("ARE")) as usize;
        if self.eat("NEXT") {
            self.need("PAGE")?;
            return Ok(Line::NextPage);
        }
        if self.eat("PLUS") || self.eat_sym("+") {
            return Ok(Line::Plus(self.int()? as i32));
        }
        let n = self.int()? as i32;
        self.eat("ON");
        let next = self.eat("NEXT");
        if next {
            self.need("PAGE")?;
        }
        Ok(Line::At(n, next))
    }

    pub fn report(&mut self) -> Res<()> {
        self.i += 1;
        let name = self.word()?;
        let line = self.line();
        let Some(&file) = self.report_files.get(&name) else { return self.err(&format!("no FD names the report {name}")) };
        let rid = self.reports.len();
        self.report_names.insert(name.clone(), rid);
        let mut controls = vec![];
        let (mut final_, mut page, mut heading, mut first, mut last, mut footing, mut width) = (false, 0, 0, 0, 0, 0, 0usize);
        while !self.is_dot() {
            let w = self.word()?;
            match w.as_str() {
                "IS" | "ARE" => {}
                "GLOBAL" => {}
                "CODE" => {
                    self.eat("IS");
                    self.i += 1;
                }
                "CONTROL" | "CONTROLS" => {
                    self.i += (self.is("IS") || self.is("ARE")) as usize;
                    final_ = self.eat("FINAL");
                    while matches!(self.peek(), Tok::Word(w) if !reserved(&w)) {
                        controls.push(self.name_q()?);
                    }
                }
                "PAGE" => {
                    self.i += (self.is("LIMIT") || self.is("LIMITS")) as usize;
                    self.i += (self.is("IS") || self.is("ARE")) as usize;
                    page = self.int()? as i32;
                    self.i += (self.is("LINE") || self.is("LINES")) as usize;
                    if matches!(self.peek(), Tok::Num(_)) {
                        width = self.int()? as usize;
                        self.i += 1;
                    }
                }
                "HEADING" => {
                    self.eat("IS");
                    heading = self.int()? as i32;
                }
                "FIRST" => {
                    self.i += (self.is("DETAIL") || self.is("DE")) as usize;
                    self.eat("IS");
                    first = self.int()? as i32;
                }
                "LAST" => {
                    self.i += (self.is("DETAIL") || self.is("DE")) as usize;
                    self.eat("IS");
                    last = self.int()? as i32;
                }
                "FOOTING" => {
                    self.eat("IS");
                    footing = self.int()? as i32;
                }
                _ => return self.err(&format!("RD {name}: {w} isn't expected")),
            }
        }
        self.dot()?;
        let heading = heading.max(1);
        let first = if first == 0 { heading } else { first };
        let (last, footing) = match (last, footing) {
            (0, 0) => (page, page),
            (0, f) => (f, f),
            (l, 0) => (l, l),
            x => x,
        };
        let counter = |c: &mut Self, n: &str| {
            let id = c.special(n, Attr { kind: Kind::Native, digits: 9, ..Attr::text(4) });
            c.items[id].report = Some(rid);
            id
        };
        let (pc, lc) = (counter(self, "PAGE-COUNTER"), counter(self, "LINE-COUNTER"));
        let mut r = Report {
            name: name.clone(),
            file,
            controls: vec![],
            final_,
            page,
            heading,
            first,
            last,
            footing,
            width,
            groups: vec![],
            sums: vec![],
            page_counter: self.mk_ref(pc, vec![], None)?,
            line_counter: self.mk_ref(lc, vec![], None)?,
        };
        let mut info = RepInfo { report: rid, controls, cols: vec![], sums: vec![], on: vec![], line, done: false };
        while let Tok::Num(n) = self.peek() {
            let level: u32 = n.parse().unwrap_or(0);
            if !(1..=49).contains(&level) {
                return self.err(&format!("level {n} isn't expected in a report"));
            }
            self.i += 1;
            let mut name = String::new();
            if self.eat("FILLER") {
            } else if let Tok::Word(w) = self.peek()
                && !reserved(&w)
                && w != "COL"
                && w != "COLS"
            {
                name = w;
                self.i += 1;
            }
            if level == 1 {
                r.groups.push(Group { name: name.clone(), kind: GroupKind::Detail, lines: vec![], next: Line::None, before: None });
            }
            let Some(g) = r.groups.len().checked_sub(1) else { return self.err("a report group begins at level 01") };
            let (mut line, mut col, mut pic, mut raw) = (None, None, None, None);
            let (mut indicate, mut just, mut bwz, mut reset, mut upon, mut present) = (false, false, false, None, vec![], None);
            let mut sum: Option<Vec<NameQ>> = None;
            while !self.is_dot() {
                let t = self.next();
                let Tok::Word(w) = t else { return self.err(&format!("{t:?} isn't expected in a report")) };
                match w.as_str() {
                    "TYPE" => {
                        self.eat("IS");
                        let w = self.word()?;
                        let on = |c: &mut Self, info: &mut RepInfo, rid: usize| -> Res<usize> {
                            let _ = rid;
                            c.i += (c.is("ON") || c.is("FOR")) as usize;
                            if c.eat("FINAL") {
                                return Ok(usize::MAX);
                            }
                            let q = c.name_q()?;
                            info.on.push((g, q));
                            Ok(0)
                        };
                        r.groups[g].kind = match w.as_str() {
                            "REPORT" => {
                                if self.eat("HEADING") {
                                    GroupKind::ReportHeading
                                } else {
                                    self.need("FOOTING")?;
                                    GroupKind::ReportFooting
                                }
                            }
                            "PAGE" => {
                                if self.eat("HEADING") {
                                    GroupKind::PageHeading
                                } else {
                                    self.need("FOOTING")?;
                                    GroupKind::PageFooting
                                }
                            }
                            "CONTROL" => {
                                let h = self.eat("HEADING");
                                if !h {
                                    self.need("FOOTING")?;
                                }
                                let k = on(self, &mut info, rid)?;
                                if h { GroupKind::ControlHeading(k) } else { GroupKind::ControlFooting(k) }
                            }
                            "RH" => GroupKind::ReportHeading,
                            "RF" => GroupKind::ReportFooting,
                            "PH" => GroupKind::PageHeading,
                            "PF" => GroupKind::PageFooting,
                            "CH" => GroupKind::ControlHeading(on(self, &mut info, rid)?),
                            "CF" => GroupKind::ControlFooting(on(self, &mut info, rid)?),
                            "DETAIL" | "DE" => GroupKind::Detail,
                            _ => return self.err(&format!("there is no report group {w}")),
                        };
                    }
                    "LINE" | "LINES" => line = Some(self.line_clause()?),
                    "NEXT" => {
                        self.need("GROUP")?;
                        self.eat("IS");
                        r.groups[g].next = self.line_clause()?;
                    }
                    "COLUMN" | "COL" | "COLUMNS" | "COLS" => {
                        self.i += (self.is("NUMBER") || self.is("NUMBERS")) as usize;
                        self.i += (self.is("IS") || self.is("ARE")) as usize;
                        let plus = self.eat("PLUS") || self.eat_sym("+");
                        col = Some((self.int()? as i32, plus));
                    }
                    "PIC" => {
                        let Tok::Pic(p) = self.next() else { return self.err("PICTURE without a picture") };
                        let p = self.pic_text(&p)?;
                        pic = Some(Rc::new(Pic::parse(&p, self.currency, self.comma).map_err(|e| format!("line {}: {e}", self.line()))?));
                    }
                    "VALUE" => {
                        self.eat("IS");
                        raw = Some(Raw::Value(self.literal()?));
                    }
                    "SOURCE" => {
                        self.eat("IS");
                        // The names can come later: remember the place, and step over it
                        let at = self.i;
                        let mut depth = 0;
                        let mut n = 0;
                        while !self.is_dot() {
                            match self.peek() {
                                Tok::Sym("(") => depth += 1,
                                Tok::Sym(")") => depth -= 1,
                                Tok::Word(w) if depth == 0 && n > 0 && matches!(w.as_str(), "PIC" | "COLUMN" | "COL" | "LINE" | "GROUP" | "JUST" | "JUSTIFIED" | "BLANK" | "USAGE" | "PRESENT" | "VALUE" | "ROUNDED" | "SIGN" | "SUM") => break,
                                _ => {}
                            }
                            n += 1;
                            self.i += 1;
                        }
                        let round = if self.eat("ROUNDED") { Round::NearestAway } else { Round::Trunc };
                        raw = Some(Raw::Source(at, round));
                    }
                    "SUM" => {
                        self.eat("OF");
                        let mut v = vec![];
                        while matches!(self.peek(), Tok::Word(w) if !reserved(&w)) {
                            v.push(self.name_q()?);
                            if self.sym("(") {
                                return self.err("SUM of a table element isn't supported");
                            }
                        }
                        sum.get_or_insert_default().extend(v);
                        if self.eat("UPON") {
                            while matches!(self.peek(), Tok::Word(w) if !reserved(&w)) {
                                upon.push(self.name_q()?);
                            }
                        }
                    }
                    "RESET" => {
                        self.eat("ON");
                        reset = Some(if self.eat("FINAL") { NameQ("FINAL".into(), vec![]) } else { self.name_q()? });
                    }
                    "GROUP" => {
                        self.i += (self.is("INDICATE")) as usize;
                        indicate = true;
                    }
                    "JUST" | "JUSTIFIED" => {
                        self.eat("RIGHT");
                        just = true;
                    }
                    "BLANK" => {
                        self.eat("WHEN");
                        self.i += 1;
                        bwz = true;
                    }
                    "PRESENT" => {
                        self.need("WHEN")?;
                        present = Some(self.i);
                        while !self.is_dot() && !matches!(self.peek(), Tok::Word(w) if matches!(w.as_str(), "PIC" | "COLUMN" | "COL" | "LINE" | "SOURCE" | "SUM")) {
                            self.i += 1;
                        }
                    }
                    "USAGE" | "DISPLAY" | "IS" => {}
                    _ => return self.err(&format!("{w} isn't expected in a report")),
                }
            }
            self.dot()?;
            if let Some(l) = line {
                r.groups[g].lines.push(PrintLine { line: l, cols: vec![] });
            }
            if let Some(p) = pic {
                if r.groups[g].lines.is_empty() {
                    r.groups[g].lines.push(PrintLine { line: Line::None, cols: vec![] });
                }
                let mut a = Attr { kind: p.kind, digits: p.digits, scale: p.scale, signed: p.signed, just, bwz, pic: Some(p.clone()), ..Attr::text(p.size) };
                if a.bwz && a.kind == Kind::Num {
                    a.kind = Kind::NumEd;
                }
                let raw = match (raw, sum) {
                    (_, Some(names)) => {
                        // The counter is an item of its own
                        let mut it = Item::new(&name, 77, self.unit);
                        let ca = Attr::num((p.digits + 2).min(38), p.scale, true);
                        it.size = ca.size as u32;
                        it.off = self.alloc(it.size);
                        self.u.init.push((it.off, vec![b'0'; ca.size].into()));
                        it.attr = Rc::new(ca);
                        it.report = Some(rid);
                        let item = self.add_item(it);
                        info.sums.push(RawSum { names, upon, reset, group: g, item });
                        Raw::Sum(info.sums.len() - 1)
                    }
                    (Some(r), None) => r,
                    (None, None) => return self.err("a report item needs SOURCE, SUM or VALUE"),
                };
                let (c, plus) = col.unwrap_or((0, false));
                info.cols.push(RawCol { line: r.groups[g].lines.len() - 1, group: g, raw, present, col: Column { col: c, plus, attr: Rc::new(a), source: Source::Sum(0), indicate, present: None } });
            }
        }
        self.reports.push(r);
        self.rep_info.push(info);
        Ok(())
    }

    /// Everything that reports name is known now.
    pub fn finish_reports(&mut self) -> Res<()> {
        let mut infos = std::mem::take(&mut self.rep_info);
        for info in infos.iter_mut().filter(|i| !i.done) {
            info.done = true;
            let mut r = self.reports[info.report].clone();
            for q in &info.controls {
                let i = self.find(q)?;
                r.controls.push(self.mk_ref(i, vec![], None)?);
            }
            for (g, q) in &info.on {
                let i = self.find(q)?;
                let Some(k) = r.controls.iter().position(|c| c.item == i) else { return Err(format!("line {}: {} isn't a control of the report", info.line, q.0)) };
                r.groups[*g].kind = match r.groups[*g].kind {
                    GroupKind::ControlHeading(_) => GroupKind::ControlHeading(k),
                    _ => GroupKind::ControlFooting(k),
                };
            }
            for (n, s) in info.sums.iter().enumerate() {
                let (mut what, mut sums) = (vec![], vec![]);
                for q in &s.names {
                    let i = self.find(q)?;
                    match info.sums.iter().position(|x| x.item == i) {
                        Some(k) if k != n => sums.push(k),
                        _ => what.push(Expr::O(Opnd::Ref(self.mk_ref(i, vec![], None)?))),
                    }
                }
                let mut upon = vec![];
                for q in &s.upon {
                    upon.push(r.groups.iter().position(|g| g.name == q.0).ok_or_else(|| format!("line {}: there is no group {}", info.line, q.0))?);
                }
                let reset = match &s.reset {
                    None => None,
                    Some(q) if q.0 == "FINAL" => Some(usize::MAX),
                    Some(q) => {
                        let i = self.find(q)?;
                        Some(r.controls.iter().position(|c| c.item == i).ok_or_else(|| format!("line {}: {} isn't a control", info.line, q.0))?)
                    }
                };
                r.sums.push(SumDef { what, sums, upon, group: s.group, reset, store: self.mk_ref(s.item, vec![], None)? });
            }
            let back = self.i;
            for c in &info.cols {
                let mut col = c.col.clone();
                col.source = match &c.raw {
                    Raw::Value(v) => Source::Value(v.clone()),
                    Raw::Sum(k) => Source::Sum(*k),
                    Raw::Source(at, round) => {
                        self.i = *at;
                        match self.expr()? {
                            Expr::O(o) if *round == Round::Trunc => Source::Value(o),
                            e => Source::Expr(e, *round),
                        }
                    }
                };
                if let Some(p) = c.present {
                    self.i = p;
                    col.present = Some(self.cond()?);
                }
                r.groups[c.group].lines[c.line].cols.push(col);
            }
            self.i = back;
            self.reports[info.report] = r;
        }
        self.rep_info = infos;
        Ok(())
    }
    pub fn generate(&mut self, q: &NameQ) -> Res<Op> {
        if let Some(&r) = self.report_names.get(&q.0) {
            return Ok(Op::Generate(r, None));
        }
        for &r in self.report_names.values() {
            if let Some(g) = self.reports[r].groups.iter().position(|g| g.name == q.0 && g.kind == GroupKind::Detail) {
                return Ok(Op::Generate(r, Some(g)));
            }
        }
        self.err(&format!("{} is neither a report nor a detail group", q.0))
    }
    pub fn use_report(&mut self, q: &NameQ, section: usize) -> Res<()> {
        for r in self.report_names.values().copied().collect::<Vec<_>>() {
            if let Some(g) = self.reports[r].groups.iter().position(|g| g.name == q.0) {
                self.reports[r].groups[g].before = Some(section);
                return Ok(());
            }
        }
        self.err(&format!("there is no report group {}", q.0))
    }
}

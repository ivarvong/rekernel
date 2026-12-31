// SPDX-License-Identifier: MIT
//! Report Writer, while the program runs.
use crate::field::*;
use crate::ir::*;
use crate::num::{Dec, Int, Round};
use crate::vm::{R, Vm, fail};
use std::rc::Rc;

#[derive(Default)]
pub struct State {
    active: bool,
    started: bool,
    page: i64,
    line: i32, // the last line that was printed on this page
    fresh: bool, // no body group on this page yet
    old: Vec<Vec<u8>>, // the controls, as they were
    indicate: bool,
    short: bool, // the page ends one line early: its last body line was a detail on LAST DETAIL
    ending: bool, // TERMINATE is at work
    next: Option<Line>,
}
impl State {
    pub fn new(_: &Rc<Report>) -> State {
        State::default()
    }
}

impl Vm<'_> {
    fn rep(&self, r: usize) -> Rc<Report> {
        self.p.reports[r].clone()
    }
    fn counters(&mut self, d: &Report, r: usize) -> R<()> {
        // Without a page there is no line to count
        let (p, l) = (self.reports[r].page, if d.page > 0 { self.reports[r].line } else { 0 });
        self.store_dec(Dec::int(p as i128), &d.page_counter)?;
        self.store_dec(Dec::int(l as i128), &d.line_counter)
    }
    fn zero(&mut self, s: &SumDef) -> R<()> {
        self.store_dec(Dec::int(0), &s.store)
    }
    pub fn initiate(&mut self, r: usize) -> R<()> {
        let d = self.rep(r);
        if self.reports[r].active {
            return fail(format!("INITIATE {}: the report has begun already", d.name));
        }
        self.reports[r] = State { active: true, page: 1, fresh: true, indicate: true, ..Default::default() };
        for s in &d.sums {
            self.zero(s)?;
        }
        self.counters(&d, r)
    }

    fn controls(&mut self, d: &Report) -> R<Vec<Vec<u8>>> {
        let mut v = vec![];
        for c in &d.controls {
            let (a, n) = self.at(c)?;
            v.push(self.mem[a..a + n].to_vec());
        }
        Ok(v)
    }
    fn set_controls(&mut self, d: &Report, v: &[Vec<u8>]) -> R<()> {
        for (c, b) in d.controls.iter().zip(v) {
            let (a, n) = self.at(c)?;
            self.mem[a..a + n].copy_from_slice(b);
        }
        Ok(())
    }

    fn feed(&mut self, d: &Report, r: usize, to: i32) {
        let n = to - self.reports[r].line;
        if n > 0 {
            self.files[d.file].raw(&vec![b'\n'; n as usize]);
            self.reports[r].line = to;
        }
    }
    /// The end of a page: its footing, or empty lines.
    fn end_page(&mut self, d: &Rc<Report>, r: usize) -> R<()> {
        if let Some(g) = d.groups.iter().position(|g| g.kind == GroupKind::PageFooting) {
            self.print(d, r, g)?;
            if self.reports[r].line >= d.page - 1 {
                return Ok(());
            }
        }
        let less = (self.reports[r].short || self.reports[r].ending) as i32;
        self.feed(d, r, d.page - less);
        Ok(())
    }
    fn new_page(&mut self, d: &Rc<Report>, r: usize) -> R<()> {
        self.end_page(d, r)?;
        self.reports[r].page += 1;
        self.reports[r].line = 0;
        self.reports[r].fresh = true;
        self.reports[r].short = false;
        self.reports[r].indicate = true;
        self.counters(d, r)?;
        self.headings(d, r)
    }
    fn headings(&mut self, d: &Rc<Report>, r: usize) -> R<()> {
        for (g, x) in d.groups.iter().enumerate() {
            if x.kind == GroupKind::PageHeading {
                self.print(d, r, g)?;
            }
        }
        Ok(())
    }

    /// Print one group, with a new page before it if it doesn't fit.
    fn print(&mut self, d: &Rc<Report>, r: usize, g: usize) -> R<()> {
        let grp = &d.groups[g];
        self.suppress = false;
        if let Some(s) = grp.before {
            self.perform_now(s)?;
            if std::mem::take(&mut self.suppress) {
                return Ok(());
            }
        }
        if grp.lines.is_empty() {
            return Ok(());
        }
        let body = matches!(grp.kind, GroupKind::Detail | GroupKind::ControlHeading(_) | GroupKind::ControlFooting(_));
        if body && d.page > 0 {
            if let Some(n) = self.reports[r].next.take() {
                match n {
                    Line::NextPage => self.new_page(d, r)?,
                    Line::Plus(k) => {
                        let to = self.reports[r].line + k;
                        if to <= d.footing.max(d.last) {
                            self.reports[r].fresh = false;
                            self.feed(d, r, to);
                        }
                    }
                    Line::At(k, _) => {
                        if k <= self.reports[r].line {
                            self.new_page(d, r)?;
                        }
                        self.feed(d, r, k);
                    }
                    Line::None => {}
                }
            }
            let limit = d.last;
            let mut at = self.reports[r].line.max(if self.reports[r].fresh { d.first - 1 } else { 0 });
            let mut new = false;
            for (k, l) in grp.lines.iter().enumerate() {
                match l.line {
                    Line::At(n, next) => {
                        if k == 0 && (n <= self.reports[r].line || next) && !(self.reports[r].fresh && !next && n > self.reports[r].line) {
                            new = true;
                            break;
                        }
                        at = n;
                    }
                    Line::Plus(n) => {
                        // The first body group of a page begins on the first detail line
                        if k == 0 && self.reports[r].fresh {
                            at = at.max(d.first);
                        } else {
                            at += n;
                        }
                    }
                    Line::NextPage => {
                        new = true;
                        break;
                    }
                    Line::None => at += (k == 0) as i32,
                }
            }
            if new || at > limit && !self.reports[r].fresh {
                self.new_page(d, r)?;
            }
        } else if grp.kind == GroupKind::ReportFooting && d.page > 0 {
            // On a page of its own
            self.reports[r].line = 0;
        } else if grp.kind == GroupKind::PageHeading && self.reports[r].line > 0 {
            // Below the report heading. If its line has passed, GnuCOBOL prints it at the end of this page and again on the next
            if let Line::At(n, _) = grp.lines[0].line
                && n <= self.reports[r].line
            {
                let foot = d.groups.iter().position(|g| g.kind == GroupKind::PageFooting);
                if let Some(f) = foot {
                    self.reports[r].ending = true;
                    self.print(d, r, f)?;
                    self.reports[r].ending = false;
                }
                self.feed(d, r, d.page - foot.is_none() as i32);
                for l in grp.lines.iter().filter(|_| foot.is_none()) {
                    let text = self.report_line(d, r, l)?;
                    self.files[d.file].raw(&text);
                    self.files[d.file].raw(b"\n");
                }
                self.reports[r].line = 0;
            }
        }
        for (k, l) in grp.lines.iter().enumerate() {
            let line = self.reports[r].line;
            let to = match l.line {
                Line::At(n, _) => n,
                Line::Plus(_) if d.page == 0 => line + 1,
                Line::Plus(n) => {
                    if k == 0 && body && d.page > 0 && self.reports[r].fresh && line < d.first {
                        d.first
                    } else if k == 0 && line == 0 && d.page > 0 && !body {
                        (line + n).max(d.heading)
                    } else if k == 0 && grp.kind == GroupKind::PageFooting && !self.reports[r].ending {
                        line.max(d.last) + n
                    } else {
                        line + n
                    }
                }
                Line::NextPage | Line::None => {
                    if self.reports[r].fresh && body && d.page > 0 {
                        d.first.max(line + 1)
                    } else {
                        line + 1
                    }
                }
            };
            if to > line + 1 {
                self.feed(d, r, to - 1);
            }
            self.reports[r].line = to;
            self.counters(d, r)?;
            let text = self.report_line(d, r, l)?;
            let same = to == line && line > 0;
            let _ = same;
            self.files[d.file].raw(&text);
            self.files[d.file].raw(b"\n");
        }
        if body {
            self.reports[r].fresh = false;
            self.reports[r].short = grp.kind == GroupKind::Detail && self.reports[r].line >= d.last;
            match grp.next {
                Line::None => {}
                _ if self.reports[r].ending => {}
                Line::Plus(n) if d.page == 0 => {
                    let to = self.reports[r].line + n;
                    self.feed(d, r, to);
                }
                n => self.reports[r].next = Some(n),
            }
        } else if !matches!(grp.next, Line::None) {
            match grp.next {
                Line::Plus(n) => {
                    let to = self.reports[r].line + n;
                    self.feed(d, r, to);
                }
                Line::At(n, _) => self.feed(d, r, n),
                Line::NextPage if grp.kind == GroupKind::ReportHeading => {
                    self.feed(d, r, d.page);
                    self.reports[r].page += 1;
                    self.reports[r].line = 0;
                }
                _ => {}
            }
        }
        self.counters(d, r)
    }
    fn report_line(&mut self, d: &Rc<Report>, r: usize, l: &PrintLine) -> R<Vec<u8>> {
        let mut out: Vec<u8> = vec![];
        for c in &l.cols {
            if let Some(p) = &c.present
                && !self.cond(p)?
            {
                continue;
            }
            if c.indicate && !self.reports[r].indicate && d.page > 0 {
                continue;
            }
            let mut b = vec![b' '; c.attr.size];
            match &c.source {
                Source::Value(o) => match o {
                    Opnd::Fig(_) | Opnd::All(_) | Opnd::Lit(..) => crate::data::store_const(&c.attr, o, &mut b, b'"'),
                    o => {
                        let v = self.val(o)?;
                        mov(&v.a, &v.b, &c.attr, &mut b);
                    }
                },
                Source::Expr(e, round) => {
                    let v = self.eval(e)?;
                    if c.attr.is_num() || c.attr.kind == Kind::NumEd {
                        encode(&c.attr, &v, *round, false, &mut b);
                    } else {
                        let v = crate::vm::number(v);
                        mov(&v.a, &v.b, &c.attr, &mut b);
                    }
                }
                Source::Sum(k) => {
                    let (a, n) = self.at(&d.sums[*k].store)?;
                    let at = d.sums[*k].store.attr.clone();
                    let s = self.mem[a..a + n].to_vec();
                    mov(&at, &s, &c.attr, &mut b);
                }
            }
            if c.col == 0 {
                continue;
            }
            let from = if c.plus { out.len() + c.col as usize - 1 } else { c.col as usize - 1 };
            if out.len() < from + b.len() {
                out.resize(from + b.len(), b' ');
            }
            out[from..from + b.len()].copy_from_slice(&b);
        }
        while out.last() == Some(&b' ') {
            out.pop();
        }
        Ok(out)
    }

    /// Print a control footing, and pass its sums on.
    fn footing(&mut self, d: &Rc<Report>, r: usize, level: usize) -> R<()> {
        for (g, x) in d.groups.iter().enumerate() {
            if x.kind != GroupKind::ControlFooting(level) {
                continue;
            }
            // The sums of this group go into those that name them
            for (k, s) in d.sums.iter().enumerate() {
                for &from in &s.sums {
                    if d.sums[from].group == g && s.group != g {
                        self.add_sum(d, k, &Expr::O(Opnd::Ref(d.sums[from].store.clone())))?;
                    }
                }
            }
            self.print(d, r, g)?;
        }
        for s in &d.sums {
            let own = match d.groups[s.group].kind {
                GroupKind::ControlFooting(k) => Some(k),
                _ => None,
            };
            if s.reset.or(own) == Some(level) {
                self.zero(s)?;
            }
        }
        Ok(())
    }
    fn add_sum(&mut self, d: &Report, k: usize, e: &Expr) -> R<()> {
        let old = self.eval(&Expr::O(Opnd::Ref(d.sums[k].store.clone())))?;
        let v = self.eval(e)?;
        self.store_dec(old.add(&v), &d.sums[k].store)
    }

    pub fn generate(&mut self, r: usize, detail: Option<usize>) -> R<()> {
        let d = self.rep(r);
        if !self.reports[r].active {
            return fail(format!("GENERATE before INITIATE {}", d.name));
        }
        let now = self.controls(&d)?;
        let n = d.controls.len();
        let heading = |vm: &mut Self, level: usize| -> R<()> {
            for (g, x) in d.groups.iter().enumerate() {
                // GnuCOBOL never prints the heading for FINAL
                if x.kind == GroupKind::ControlHeading(level) && level != usize::MAX {
                    vm.print(&d, r, g)?;
                }
            }
            Ok(())
        };
        if !self.reports[r].started {
            self.reports[r].started = true;
            for (g, x) in d.groups.iter().enumerate() {
                if x.kind == GroupKind::ReportHeading {
                    self.print(&d, r, g)?;
                }
            }
            self.headings(&d, r)?;
            heading(self, usize::MAX)?;
            for k in 0..n {
                heading(self, k)?;
            }
        } else {
            let old = self.reports[r].old.clone();
            if let Some(k) = (0..n).find(|&k| old[k] != now[k]) {
                self.set_controls(&d, &old)?;
                for level in (k..n).rev() {
                    self.footing(&d, r, level)?;
                }
                self.set_controls(&d, &now)?;
                // A new value shows again only if a control group stands between, as in GnuCOBOL
                self.reports[r].indicate |= d.groups.iter().any(|g| matches!(g.kind, GroupKind::ControlHeading(l) | GroupKind::ControlFooting(l) if l >= k && l < n));
                for level in k..n {
                    heading(self, level)?;
                }
            }
        }
        self.reports[r].old = now;
        for (k, s) in d.sums.iter().enumerate() {
            if s.upon.is_empty() || detail.is_some_and(|g| s.upon.contains(&g)) {
                for e in &s.what {
                    self.add_sum(&d, k, e)?;
                }
            }
        }
        if let Some(g) = detail {
            self.print(&d, r, g)?;
            self.reports[r].indicate = false;
        }
        Ok(())
    }

    pub fn terminate(&mut self, r: usize) -> R<()> {
        let d = self.rep(r);
        if !self.reports[r].active {
            return fail(format!("TERMINATE before INITIATE {}", d.name));
        }
        self.reports[r].active = false;
        if !self.reports[r].started {
            return Ok(());
        }
        // From here on GnuCOBOL's line counter is one line behind
        self.reports[r].ending = true;
        if d.page > 0 {
            self.reports[r].line -= 1;
        }
        let now = self.controls(&d)?;
        let old = self.reports[r].old.clone();
        self.set_controls(&d, &old)?;
        for level in (0..d.controls.len()).rev() {
            self.footing(&d, r, level)?;
        }
        self.footing(&d, r, usize::MAX)?;
        if d.page > 0 {
            self.end_page(&d, r)?;
        }
        for (g, x) in d.groups.iter().enumerate() {
            if x.kind == GroupKind::ReportFooting {
                self.print(&d, r, g)?;
            }
        }
        self.set_controls(&d, &now)
    }
}
#[allow(dead_code)]
fn unused() -> Int {
    let _ = Round::Trunc;
    Int::S(0)
}

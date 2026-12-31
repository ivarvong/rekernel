// SPDX-License-Identifier: MIT
//! The compiler: programs, names, expressions, conditions. Statements are in stmt.rs, data in data.rs, reports in rep.rs.
use crate::data::{FileInfo, Item, Select, const_value};
use crate::field::{Attr, Kind};
use crate::ir::*;
use crate::lex::{Tok, Token, reserved};
use crate::num::{Dec, Int};
use crate::pre::Res;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

/// A name and what qualifies it, nearest first.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct NameQ(pub String, pub Vec<String>);

#[derive(Clone, Debug)]
pub struct ProcRef {
    pub name: NameQ,
    pub section: Option<usize>,
    pub line: u32,
    pub last: bool, // the end of a THRU
}
#[derive(Default)]
pub struct Loop {
    pub exits: Vec<usize>,
    pub cycles: Vec<usize>,
}

pub struct Compiler<'a> {
    pub toks: &'a [Token],
    pub i: usize,
    pub items: Vec<Item>,
    pub names: Vec<HashMap<String, Vec<usize>>>,
    pub parents: Vec<Option<usize>>,
    pub unit: usize,
    pub u: Unit,
    pub units: Vec<Option<Unit>>,
    pub files: Vec<FileDef>,
    pub file_info: Vec<FileInfo>,
    pub reports: Vec<Report>,
    pub mem: u32,
    pub links: u32,
    pub externals: HashMap<String, u32>,
    pub ext_sizes: HashMap<u32, u32>,
    pub specials: HashMap<String, usize>,
    // of the program that is compiled now; nested ones start with a copy
    pub currency: u8,
    pub comma: bool,
    pub collate_name: Option<String>,
    pub all_functions: bool,
    pub own_functions: Vec<String>,
    pub classes: HashMap<String, Rc<[bool; 256]>>,
    pub alphabets: HashMap<String, Rc<[u8; 256]>>,
    pub switches: HashMap<String, usize>,
    pub switch_conds: HashMap<String, (usize, bool)>,
    pub devices: HashMap<String, String>,
    // of this program alone
    pub selects: Vec<(String, Select)>,
    pub file_names: HashMap<String, usize>,
    pub same: Vec<Vec<String>>, // SAME RECORD AREA
    pub report_files: HashMap<String, usize>,
    pub report_names: HashMap<String, usize>,
    pub rep_info: Vec<crate::rep::RepInfo>,
    pub pending_indexes: Vec<String>,
    pub renames: Vec<(usize, NameQ, Option<NameQ>)>,
    pub grown: Option<usize>,
    pub refs: Vec<ProcRef>,
    pub loops: Vec<Loop>,
    pub sentence: Vec<usize>, // NEXT SENTENCE
    pub para_exits: Vec<usize>,
    pub sect_exits: Vec<usize>,
    pub section: Option<usize>,
    pub para: Option<usize>,
    pub alters: HashSet<usize>, // refs that ALTER changes
    pub abbr: Option<(Expr, Rel)>,
}

pub fn int_lit(v: i128) -> Opnd {
    let s = v.unsigned_abs().to_string();
    num_lit(&s, if v < 0 { Some(true) } else { None })
}
/// "1.50" with its sign, if it has one: true for minus.
pub fn num_lit(s: &str, sign: Option<bool>) -> Opnd {
    let (a, b) = s.split_once('.').unwrap_or((s, ""));
    let mut d: Vec<u8> = format!("{a}{b}").into_bytes();
    if sign == Some(true) {
        *d.last_mut().unwrap() += 0x40;
    }
    Opnd::Lit(Rc::new(Attr::num(d.len() as i32, b.len() as i32, sign.is_some())), d.into())
}

pub const FUNCTIONS: &[(&str, usize, usize)] = &[
    ("ABS", 1, 1),
    ("ACOS", 1, 1),
    ("ANNUITY", 2, 2),
    ("ASIN", 1, 1),
    ("ATAN", 1, 1),
    ("BIT-OF", 1, 1),
    ("BIT-TO-CHAR", 1, 1),
    ("BYTE-LENGTH", 1, 1),
    ("CHAR", 1, 1),
    ("CONCATENATE", 1, 99),
    ("COMBINED-DATETIME", 2, 2),
    ("CONCAT", 1, 99),
    ("COS", 1, 1),
    ("CURRENCY-SYMBOL", 0, 0),
    ("CURRENT-DATE", 0, 0),
    ("DATE-OF-INTEGER", 1, 1),
    ("DATE-TO-YYYYMMDD", 1, 3),
    ("DAY-OF-INTEGER", 1, 1),
    ("DAY-TO-YYYYDDD", 1, 3),
    ("E", 0, 0),
    ("EXCEPTION-FILE", 0, 0),
    ("EXCEPTION-LOCATION", 0, 0),
    ("EXCEPTION-STATEMENT", 0, 0),
    ("EXCEPTION-STATUS", 0, 0),
    ("EXP", 1, 1),
    ("EXP10", 1, 1),
    ("FACTORIAL", 1, 1),
    ("FORMATTED-CURRENT-DATE", 1, 1),
    ("FORMATTED-DATE", 2, 2),
    ("FORMATTED-DATETIME", 3, 4),
    ("FORMATTED-TIME", 2, 3),
    ("FRACTION-PART", 1, 1),
    ("HEX-TO-CHAR", 1, 1),
    ("HEX-OF", 1, 1),
    ("HIGHEST-ALGEBRAIC", 1, 1),
    ("INTEGER", 1, 1),
    ("INTEGER-OF-DATE", 1, 1),
    ("INTEGER-OF-DAY", 1, 1),
    ("INTEGER-OF-FORMATTED-DATE", 2, 2),
    ("INTEGER-PART", 1, 1),
    ("LENGTH", 1, 2),
    ("LOCALE-COMPARE", 2, 2),
    ("LOCALE-DATE", 1, 1),
    ("LOCALE-TIME", 1, 1),
    ("LOCALE-TIME-FROM-SECONDS", 1, 1),
    ("LOG", 1, 1),
    ("LOG10", 1, 1),
    ("LOWER-CASE", 1, 1),
    ("LOWEST-ALGEBRAIC", 1, 1),
    ("MAX", 1, 999),
    ("MEAN", 1, 999),
    ("MEDIAN", 1, 999),
    ("MIDRANGE", 1, 999),
    ("MIN", 1, 999),
    ("MOD", 2, 2),
    ("MODULE-CALLER-ID", 0, 0),
    ("MODULE-ID", 0, 0),
    ("MONETARY-DECIMAL-POINT", 0, 0),
    ("MONETARY-THOUSANDS-SEPARATOR", 0, 0),
    ("NUMERIC-DECIMAL-POINT", 0, 0),
    ("NUMERIC-THOUSANDS-SEPARATOR", 0, 0),
    ("NUMVAL", 1, 1),
    ("NUMVAL-C", 1, 2),
    ("NUMVAL-F", 1, 1),
    ("ORD", 1, 1),
    ("ORD-MAX", 1, 999),
    ("ORD-MIN", 1, 999),
    ("PI", 0, 0),
    ("PRESENT-VALUE", 2, 999),
    ("RANDOM", 0, 1),
    ("RANGE", 1, 999),
    ("REM", 2, 2),
    ("REVERSE", 1, 1),
    ("SECONDS-FROM-FORMATTED-TIME", 2, 2),
    ("SECONDS-PAST-MIDNIGHT", 0, 0),
    ("SIGN", 1, 1),
    ("SIN", 1, 1),
    ("SQRT", 1, 1),
    ("STANDARD-DEVIATION", 1, 999),
    ("STORED-CHAR-LENGTH", 1, 1),
    ("SUBSTITUTE", 3, 99),
    ("SUBSTITUTE-CASE", 3, 99),
    ("SUM", 1, 999),
    ("TAN", 1, 1),
    ("TEST-DATE-YYYYMMDD", 1, 1),
    ("TEST-DAY-YYYYDDD", 1, 1),
    ("TEST-FORMATTED-DATETIME", 2, 2),
    ("TEST-NUMVAL", 1, 1),
    ("TEST-NUMVAL-C", 1, 2),
    ("TEST-NUMVAL-F", 1, 1),
    ("TRIM", 1, 1),
    ("UPPER-CASE", 1, 1),
    ("VARIANCE", 1, 999),
    ("WHEN-COMPILED", 0, 0),
    ("YEAR-TO-YYYY", 1, 3),
];
/// These take numbers only.
const NUMERIC_FUNCTIONS: &[&str] = &[
    "ABS", "ACOS", "ASIN", "ATAN", "COS", "DATE-OF-INTEGER", "DAY-OF-INTEGER", "EXP", "EXP10", "FACTORIAL", "FRACTION-PART", "INTEGER", "INTEGER-OF-DATE", "INTEGER-OF-DAY", "INTEGER-PART", "LOG", "LOG10", "SIGN", "SIN", "SQRT",
    "TAN", "TEST-DATE-YYYYMMDD", "TEST-DAY-YYYYDDD", "HIGHEST-ALGEBRAIC", "LOWEST-ALGEBRAIC",
];
const TEXT_FUNCTIONS: &[&str] = &["BIT-OF", "BIT-TO-CHAR", "FORMATTED-CURRENT-DATE", "FORMATTED-DATE", "FORMATTED-DATETIME", "FORMATTED-TIME", "HEX-TO-CHAR", "LOCALE-DATE", "LOCALE-TIME", "LOCALE-TIME-FROM-SECONDS", "MODULE-ID", "CHAR", "CONCATENATE", "CONCAT", "CURRENT-DATE", "HEX-OF", "LOWER-CASE", "REVERSE", "SUBSTITUTE", "SUBSTITUTE-CASE", "TRIM", "UPPER-CASE", "WHEN-COMPILED"];

impl<'a> Compiler<'a> {
    pub fn new(toks: &'a [Token], comma: bool) -> Compiler<'a> {
        let mut c = Compiler {
            toks,
            i: 0,
            items: vec![],
            names: vec![HashMap::new()],
            parents: vec![None],
            unit: 0,
            u: Unit::default(),
            units: vec![None],
            files: vec![],
            file_info: vec![],
            reports: vec![],
            mem: 64,
            links: 1,
            externals: HashMap::new(),
            ext_sizes: HashMap::new(),
            specials: HashMap::new(),
            currency: b'$',
            comma,
            collate_name: None,
            all_functions: false,
            own_functions: vec![],
            classes: HashMap::new(),
            alphabets: HashMap::new(),
            switches: HashMap::new(),
            switch_conds: HashMap::new(),
            devices: HashMap::new(),
            selects: vec![],
            file_names: HashMap::new(),
            same: vec![],
            report_files: HashMap::new(),
            report_names: HashMap::new(),
            rep_info: vec![],
            pending_indexes: vec![],
            renames: vec![],
            grown: None,
            refs: vec![],
            loops: vec![],
            sentence: vec![],
            para_exits: vec![],
            sect_exits: vec![],
            section: None,
            para: None,
            alters: HashSet::new(),
            abbr: None,
        };
        // Unit 0 holds the registers that every program sees
        for (n, d) in [("RETURN-CODE", 9), ("TALLY", 5), ("SORT-RETURN", 9), ("NUMBER-OF-CALL-PARAMETERS", 9)] {
            let a = if n == "TALLY" { Attr { kind: Kind::Bin, digits: 5, big_endian: true, ..Attr::text(4) } } else { Attr { kind: Kind::Bin, digits: d, signed: true, ..Attr::text(4) } };
            let id = c.special(n, a);
            c.specials.insert(n.into(), id);
        }
        c.u.init.clear();
        c
    }

    // ------------------------------------------------------------ tokens

    pub fn peek(&self) -> Tok {
        self.toks[self.i.min(self.toks.len() - 1)].t.clone()
    }
    pub fn peek_at(&self, k: usize) -> &Tok {
        &self.toks[(self.i + k).min(self.toks.len() - 1)].t
    }
    pub fn next(&mut self) -> Tok {
        let t = self.peek();
        self.i += 1;
        t
    }
    pub fn line(&self) -> u32 {
        self.toks[self.i.min(self.toks.len() - 1)].line
    }
    pub fn is(&self, w: &str) -> bool {
        matches!(&self.toks[self.i.min(self.toks.len() - 1)].t, Tok::Word(x) if x == w)
    }
    pub fn is_at(&self, k: usize, w: &str) -> bool {
        matches!(self.peek_at(k), Tok::Word(x) if x == w)
    }
    pub fn eat(&mut self, w: &str) -> bool {
        let y = self.is(w);
        self.i += y as usize;
        y
    }
    pub fn sym(&self, s: &str) -> bool {
        matches!(&self.toks[self.i.min(self.toks.len() - 1)].t, Tok::Sym(x) if *x == s)
    }
    pub fn eat_sym(&mut self, s: &str) -> bool {
        let y = self.sym(s);
        self.i += y as usize;
        y
    }
    pub fn need(&mut self, w: &str) -> Res<()> {
        if self.eat(w) { Ok(()) } else { self.err(&format!("{w} is expected before {}", self.show())) }
    }
    pub fn need_sym(&mut self, w: &str) -> Res<()> {
        if self.eat_sym(w) { Ok(()) } else { self.err(&format!("{w} is expected before {}", self.show())) }
    }
    pub fn show(&self) -> String {
        match self.peek() {
            Tok::Word(w) => w,
            Tok::Num(n) => n,
            Tok::Str(s) => format!("\"{}\"", String::from_utf8_lossy(&s)),
            Tok::Sym(s) => s.into(),
            Tok::Pic(p) => p,
            Tok::Dot => "the period".into(),
            Tok::Eof => "the end".into(),
        }
    }
    pub fn err<T>(&self, why: &str) -> Res<T> {
        Err(format!("line {}: {why}", self.line()))
    }
    pub fn is_dot(&self) -> bool {
        matches!(self.peek(), Tok::Dot | Tok::Eof)
    }
    pub fn eat_dot(&mut self) {
        if matches!(self.peek(), Tok::Dot) {
            self.i += 1;
        }
    }
    pub fn dot(&mut self) -> Res<()> {
        if self.peek() == Tok::Dot {
            self.i += 1;
            return Ok(());
        }
        self.err(&format!("a period is expected before {}", self.show()))
    }
    pub fn word(&mut self) -> Res<String> {
        match self.next() {
            Tok::Word(w) => Ok(w),
            _ => {
                self.i -= 1;
                self.err(&format!("a name is expected before {}", self.show()))
            }
        }
    }
    pub fn int(&mut self) -> Res<i64> {
        match self.next() {
            Tok::Num(n) if !n.contains('.') => n.parse().map_err(|_| format!("line {}: too large a number", self.line())),
            _ => {
                self.i -= 1;
                self.err("a whole number is expected")
            }
        }
    }
    pub fn int_const(&mut self) -> Res<u32> {
        if let Tok::Word(w) = self.peek()
            && let Ok(i) = self.find(&NameQ(w, vec![]))
            && let Some(Opnd::Lit(a, b)) = &self.items[i].constant
        {
            self.i += 1;
            return Ok(crate::field::decode(a, b).to_i64() as u32);
        }
        Ok(self.int()? as u32)
    }
    pub fn at_unit_end(&self) -> bool {
        match self.peek() {
            Tok::Eof => true,
            Tok::Word(w) => match w.as_str() {
                "END" => self.is_at(1, "PROGRAM") || self.is_at(1, "FUNCTION"),
                "IDENTIFICATION" | "ID" => self.is_at(1, "DIVISION"),
                "PROGRAM-ID" | "FUNCTION-ID" => true,
                _ => false,
            },
            _ => false,
        }
    }

    // ------------------------------------------------------------ programs

    pub fn compile(mut self) -> Res<Program> {
        while self.peek() != Tok::Eof {
            self.program(None)?;
        }
        if self.units.len() < 2 {
            return Err("there is no program here".into());
        }
        let units: Vec<Unit> = self.units.into_iter().map(|u| u.unwrap_or_default()).collect();
        // A function that stands first isn't the program
        let main = (1..units.len()).find(|&i| !units[i].is_function).unwrap_or(1);
        if units[main].is_function {
            return Err("there is no program here, only functions".into());
        }
        let mut seen = HashSet::new();
        for u in units.iter().skip(1) {
            if u.parent.is_none() && !seen.insert(&u.name) {
                return Err(format!("there are two programs {}", u.name));
            }
        }
        if !units[main].params.is_empty() {
            return Err(format!("{} takes parameters, so it can't be the main program", units[main].name));
        }
        Ok(Program { units: units.into_iter().map(Rc::new).collect(), files: self.files.into_iter().map(Rc::new).collect(), reports: self.reports.into_iter().map(Rc::new).collect(), mem: self.mem + 64, links: self.links, main })
    }

    fn program(&mut self, parent: Option<usize>) -> Res<()> {
        if self.eat("IDENTIFICATION") || self.eat("ID") {
            self.need("DIVISION")?;
            self.dot()?;
        }
        let id = self.units.len();
        self.units.push(None);
        self.names.push(HashMap::new());
        self.parents.push(parent);
        let is_function = self.is("FUNCTION-ID");
        if !self.eat("PROGRAM-ID") && !self.eat("FUNCTION-ID") {
            return self.err("PROGRAM-ID is missing");
        }
        self.eat_dot();
        let name = match self.next() {
            Tok::Word(w) => w,
            Tok::Str(s) => String::from_utf8_lossy(&s).into(),
            _ => return self.err("the program has no name"),
        };
        let mut u = Unit { name: name.clone(), parent, is_function, ..Default::default() };
        self.i += (self.is("IS") || self.is("AS")) as usize;
        if matches!(self.peek(), Tok::Str(_)) {
            self.i += 1;
        }
        while !self.is_dot() {
            match self.word()?.as_str() {
                "INITIAL" => u.initial = true,
                "COMMON" => u.common = true,
                "PROGRAM" | "RECURSIVE" | "PROTOTYPE" | "EXTERNAL" | "AND" => {}
                w => return self.err(&format!("PROGRAM-ID: {w} isn't expected")),
            }
        }
        self.eat_dot();
        // What one program has for itself is put aside
        let outer_unit = std::mem::replace(&mut self.unit, id);
        let outer_u = std::mem::replace(&mut self.u, u);
        let config = (self.currency, self.collate_name.clone(), self.all_functions, self.own_functions.clone(), self.classes.clone(), self.alphabets.clone(), self.switches.clone(), self.switch_conds.clone(), self.devices.clone());
        let outer_selects = std::mem::take(&mut self.selects);
        let outer_files = self.file_names.clone();
        self.same.clear();
        if parent.is_some() {
            let files = &self.files;
            self.file_names.retain(|_, f| files[*f].global);
        } else {
            self.file_names.clear();
        }
        let outer_reports = std::mem::take(&mut self.report_names);
        let outer_report_files = std::mem::take(&mut self.report_files);
        while !self.at_unit_end() && !self.is_at(1, "DIVISION") {
            self.i += 1; // AUTHOR and its like
        }
        if self.is("ENVIRONMENT") {
            self.i += 1;
            self.need("DIVISION")?;
            self.dot()?;
            self.environment()?;
        }
        if self.is("DATA") {
            self.i += 1;
            self.need("DIVISION")?;
            self.dot()?;
            self.data_division()?;
        }
        if let Some(n) = &self.collate_name {
            let Some(a) = self.alphabets.get(n) else { return self.err(&format!("there is no alphabet {n}")) };
            self.u.collate = Some(a.clone());
        }
        self.section = None;
        self.para = None;
        self.refs.clear();
        self.alters.clear();
        if self.is("PROCEDURE") {
            self.procedure()?;
        } else if !self.at_unit_end() {
            return self.err(&format!("{} isn't expected here", self.show()));
        }
        self.emit(Op::Goback);
        self.finish_procs()?;
        // Programs inside this one
        loop {
            if self.is("IDENTIFICATION") || self.is("ID") || self.is("PROGRAM-ID") {
                // Only a program that is closed by its own END PROGRAM can hold others
                if !self.closes(&name) {
                    break;
                }
                self.program(Some(id))?;
            } else {
                break;
            }
        }
        if self.is("END") && (self.is_at(1, "PROGRAM") || self.is_at(1, "FUNCTION")) {
            self.i += 2;
            let n = match self.next() {
                Tok::Word(w) => w,
                Tok::Str(s) => String::from_utf8_lossy(&s).into(),
                _ => String::new(),
            };
            if !n.eq_ignore_ascii_case(&name) {
                return self.err(&format!("END PROGRAM {n} closes {name}"));
            }
            self.eat_dot();
        }
        self.units[id] = Some(std::mem::replace(&mut self.u, outer_u));
        self.unit = outer_unit;
        (self.currency, self.collate_name, self.all_functions, self.own_functions, self.classes, self.alphabets, self.switches, self.switch_conds, self.devices) = config;
        self.selects = outer_selects;
        self.file_names = outer_files;
        self.report_names = outer_reports;
        self.report_files = outer_report_files;
        Ok(())
    }
    /// Is there an END PROGRAM for this name further down?
    fn closes(&self, name: &str) -> bool {
        self.toks[self.i..].windows(3).any(|w| matches!(&w[0].t, Tok::Word(x) if x == "END") && matches!(&w[1].t, Tok::Word(x) if x == "PROGRAM") && match &w[2].t {
            Tok::Word(x) => x.eq_ignore_ascii_case(name),
            Tok::Str(s) => String::from_utf8_lossy(s).eq_ignore_ascii_case(name),
            _ => false,
        })
    }

    // ------------------------------------------------------------ names

    pub fn name_q(&mut self) -> Res<NameQ> {
        let n = self.word()?;
        if reserved(&n) && !self.specials.contains_key(&n) && !matches!(n.as_str(), "LINAGE-COUNTER" | "PAGE-COUNTER" | "LINE-COUNTER") {
            self.i -= 1;
            return self.err(&format!("a name is expected, and {n} is a reserved word"));
        }
        let mut q = vec![];
        while self.is("OF") || self.is("IN") {
            self.i += 1;
            q.push(self.word()?);
        }
        Ok(NameQ(n, q))
    }
    fn fits(&self, i: usize, q: &[String]) -> bool {
        let mut at = self.items[i].parent;
        'q: for w in q {
            while let Some(p) = at {
                at = self.items[p].parent;
                if self.items[p].name == *w {
                    continue 'q;
                }
            }
            // The file or the report comes last
            let it = &self.items[i];
            if it.file.is_some_and(|f| self.files.get(f).map(|f| &f.name) == Some(w) || self.file_names.get(w) == Some(&f)) || it.report.is_some_and(|r| self.report_names.get(w) == Some(&r)) {
                continue;
            }
            return false;
        }
        true
    }
    pub fn find(&self, n: &NameQ) -> Res<usize> {
        let mut unit = Some(self.unit);
        while let Some(u) = unit {
            if let Some(c) = self.names[u].get(&n.0) {
                let fit: Vec<usize> = c.iter().copied().filter(|&i| (u == self.unit || self.is_global(i)) && self.fits(i, &n.1)).collect();
                match fit.len() {
                    0 => {}
                    1 => return Ok(fit[0]),
                    _ => {
                        // A record of its own wins over a namesake inside a group? No: the name is ambiguous.
                        return self.err(&format!("{} is ambiguous and needs OF", n.0));
                    }
                }
            }
            unit = self.parents[u];
        }
        if n.1.is_empty()
            && let Some(&i) = self.specials.get(&n.0)
        {
            return Ok(i);
        }
        self.err(&format!("{} is not defined", n.0))
    }
    fn is_global(&self, mut i: usize) -> bool {
        loop {
            if self.items[i].global {
                return true;
            }
            match self.items[i].parent {
                Some(p) => i = p,
                None => {
                    // An index is as global as its table
                    return self.items[i].usage == crate::data::Usage::Index && self.items.iter().enumerate().any(|(t, x)| x.occurs.as_ref().is_some_and(|o| o.indexes.contains(&i)) && self.is_global(t));
                }
            }
        }
    }
    pub fn find_under(&self, n: &NameQ, root: Option<usize>) -> Res<usize> {
        if let Some(c) = self.names[self.unit].get(&n.0) {
            let fit: Vec<usize> = c.iter().copied().filter(|&i| self.fits(i, &n.1) && self.root_of(i) == root).collect();
            if fit.len() == 1 {
                return Ok(fit[0]);
            }
        }
        self.find(n)
    }
    pub fn root_of(&self, mut i: usize) -> Option<usize> {
        while let Some(p) = self.items[i].parent {
            i = p;
        }
        Some(i)
    }
    pub fn is_name(&self) -> bool {
        matches!(self.peek(), Tok::Word(w) if !reserved(&w) || matches!(w.as_str(), "LINAGE-COUNTER" | "PAGE-COUNTER" | "LINE-COUNTER"))
    }

    // ------------------------------------------------------------ references

    pub fn mk_ref(&self, id: usize, subs: Vec<Expr>, refmod: Option<Box<(Expr, Option<Expr>)>>) -> Res<Ref> {
        let it = &self.items[id];
        if it.level == 88 || it.level == 78 || it.constant.is_some() {
            return self.err(&format!("{} can't be used here", it.name));
        }
        if subs.len() != it.dims.len() {
            return self.err(&match (it.dims.len(), subs.len()) {
                (0, _) => format!("{} isn't a table", it.name),
                (n, 0) => format!("{} needs {n} subscript{}", it.name, if n > 1 { "s" } else { "" }),
                (n, m) => format!("{} needs {n} subscripts, and has {m}", it.name),
            });
        }
        let mut off = it.off;
        let mut rest = vec![];
        for (e, &(stride, max, _)) in subs.into_iter().zip(&it.dims) {
            match const_value(&e) {
                Some(d) => {
                    let n = d.to_i64();
                    if n < 1 || n > max as i64 {
                        return self.err(&format!("subscript {n} of {} is outside 1 to {max}", it.name));
                    }
                    off += (n as u32 - 1) * stride;
                }
                None => rest.push(Sub { idx: e, stride }),
            }
        }
        if let Some(r) = &refmod
            && it.odo.is_none()
        {
            let (a, b) = (const_value(&r.0).map(|d| d.to_i64()), r.1.as_ref().and_then(const_value).map(|d| d.to_i64()));
            if a.is_some_and(|a| a < 1 || a > it.size as i64) || b.is_some_and(|b| b < 1 || a.unwrap_or(1) + b - 1 > it.size as i64) {
                return self.err(&format!("{} has only {} characters", it.name, it.size));
            }
        }
        Ok(Ref { base: it.base, off, len: it.size, subs: rest, odo: it.odo.clone(), attr: it.attr.clone(), refmod, item: id })
    }

    fn subscripts(&mut self, id: usize) -> Res<Vec<Expr>> {
        let n = self.items[id].dims.len();
        let mut subs = vec![];
        if n > 0 && self.sym("(") {
            self.i += 1;
            while !self.sym(")") {
                if self.is_dot() {
                    return self.err("a closing parenthesis is missing");
                }
                if self.eat("ALL") {
                    return self.err("subscript ALL isn't supported");
                }
                let e = self.expr()?;
                self.check_num(&e)?;
                subs.push(e);
                if self.sym(":") {
                    return self.err(&format!("{} needs {n} subscript{}", self.items[id].name, if n > 1 { "s" } else { "" }));
                }
            }
            self.i += 1;
        }
        Ok(subs)
    }
    pub fn refmod(&mut self) -> Res<Option<Box<(Expr, Option<Expr>)>>> {
        if !self.sym("(") {
            return Ok(None);
        }
        self.i += 1;
        let a = self.expr()?;
        self.check_num(&a)?;
        self.need_sym(":")?;
        let b = if self.sym(")") { None } else { Some(self.expr()?) };
        if let Some(b) = &b {
            self.check_num(b)?;
        }
        self.need_sym(")")?;
        Ok(Some(Box::new((a, b))))
    }
    /// A data item with its subscripts and reference modification.
    pub fn refer(&mut self) -> Res<Ref> {
        let q = self.name_q()?;
        let id = self.find(&q)?;
        if q.1.is_empty() && self.file_names.contains_key(&q.0) {
            return self.err(&format!("{} is a file and an item", q.0));
        }
        self.refer_rest(id)
    }
    pub fn refer_rest(&mut self, id: usize) -> Res<Ref> {
        let subs = self.subscripts(id)?;
        let m = self.refmod()?;
        self.mk_ref(id, subs, m)
    }
    /// A numeric item that can be stored to.
    pub fn num_ref(&mut self) -> Res<Ref> {
        let r = self.refer()?;
        if !r.attr.is_num() && r.attr.kind != Kind::NumEd || r.refmod.is_some() {
            return self.err(&format!("{} isn't numeric", self.name_of(&r)));
        }
        Ok(r)
    }
    pub fn name_of(&self, r: &Ref) -> String {
        self.items.get(r.item).map_or("this".into(), |i| if i.name.is_empty() { "FILLER".into() } else { i.name.clone() })
    }

    // ------------------------------------------------------------ operands

    pub fn figurative(&mut self) -> Option<Fig> {
        let Tok::Word(w) = self.peek() else { return None };
        let f = match w.as_str() {
            "ZERO" | "ZEROS" | "ZEROES" => Fig::Zero,
            "SPACE" | "SPACES" => Fig::Space,
            "HIGH-VALUE" | "HIGH-VALUES" => Fig::High,
            "LOW-VALUE" | "LOW-VALUES" => Fig::Low,
            "QUOTE" | "QUOTES" => Fig::Quote,
            "NULL" | "NULLS" => Fig::Null,
            _ => return None,
        };
        self.i += 1;
        Some(f)
    }
    pub fn dec_lit(&self, d: &Dec) -> Opnd {
        num_lit(d.abs().text().trim_start_matches('.'), None);
        let t = d.abs().text();
        let t = if t.starts_with('.') { format!("0{t}") } else { t };
        num_lit(&t, if d.is_neg() { Some(true) } else { None })
    }
    pub fn try_literal(&mut self) -> Res<Option<Opnd>> {
        if let Some(f) = self.figurative() {
            return Ok(Some(Opnd::Fig(f)));
        }
        if self.is("ALL") {
            self.i += 1;
            if let Some(f) = self.figurative() {
                return Ok(Some(Opnd::Fig(f)));
            }
            let Tok::Str(s) = self.next() else { return self.err("ALL needs a literal") };
            return Ok(Some(Opnd::All(s.into())));
        }
        let sign = if self.sym("+") || self.sym("-") { Some(self.sym("-")) } else { None };
        match self.peek_at(sign.is_some() as usize).clone() {
            Tok::Num(n) => {
                self.i += 1 + sign.is_some() as usize;
                if n.contains(['E', 'e']) {
                    let d = Dec::parse(&n);
                    let d = if sign == Some(true) { d.neg() } else { d };
                    return Ok(Some(self.dec_lit(&d.trim())));
                }
                if n.len() > 39 {
                    return self.err("a number with more than 38 digits");
                }
                Ok(Some(num_lit(&n, sign)))
            }
            Tok::Str(s) if sign.is_none() => {
                self.i += 1;
                let mut s = s;
                while self.sym("&") {
                    self.i += 1;
                    match self.next() {
                        Tok::Str(t) => s.extend(t),
                        _ => return self.err("& needs a literal"),
                    }
                }
                if s.is_empty() {
                    s.push(b' ');
                }
                Ok(Some(Opnd::Lit(Rc::new(Attr::text(s.len())), s.into())))
            }
            Tok::Word(w) if sign.is_none() => {
                if !reserved(&w)
                    && let Ok(i) = self.find(&NameQ(w, vec![]))
                    && self.items[i].level != 88
                    && let Some(c) = self.items[i].constant.clone()
                {
                    self.i += 1;
                    return Ok(Some(c));
                }
                Ok(None)
            }
            _ => Ok(None),
        }
    }
    pub fn literal(&mut self) -> Res<Opnd> {
        match self.try_literal()? {
            Some(l) => Ok(l),
            None => self.err(&format!("a literal is expected before {}", self.show())),
        }
    }
    /// Does an operand begin here?
    pub fn operand_here(&self) -> bool {
        match self.peek() {
            Tok::Num(_) | Tok::Str(_) => true,
            Tok::Sym(s) => (s == "-" || s == "+") && matches!(self.peek_at(1), Tok::Num(_)),
            Tok::Word(w) => !reserved(&w) || matches!(w.as_str(), "FUNCTION" | "ZERO" | "ZEROS" | "ZEROES" | "SPACE" | "SPACES" | "HIGH-VALUE" | "HIGH-VALUES" | "LOW-VALUE" | "LOW-VALUES" | "QUOTE" | "QUOTES" | "ALL" | "NULL" | "NULLS" | "LENGTH" | "ADDRESS" | "LINAGE-COUNTER" | "PAGE-COUNTER" | "LINE-COUNTER"),
            _ => false,
        }
    }
    fn is_function_name(&self, w: &str) -> bool {
        (self.all_functions || self.own_functions.iter().any(|f| f == w)) && FUNCTIONS.iter().any(|f| f.0 == w) || self.own_functions.iter().any(|f| f == w)
    }
    pub fn opnd(&mut self) -> Res<Opnd> {
        if let Some(l) = self.try_literal()? {
            return Ok(l);
        }
        if self.eat("FUNCTION") {
            return self.function();
        }
        if self.is("LENGTH") && !(self.all_functions && matches!(self.peek_at(1), Tok::Sym("("))) {
            self.i += 1;
            self.eat("OF");
            if let Some(l) = self.try_literal()? {
                if let Opnd::Lit(a, _) = l {
                    return Ok(int_lit(a.size as i128));
                }
                return self.err("LENGTH OF needs an item");
            }
            let at = self.i;
            let q = self.name_q()?;
            if let Ok(i) = self.find(&q)
                && !self.items[i].dims.is_empty()
                && !self.sym("(")
            {
                return Ok(int_lit(self.items[i].size as i128)); // one element of a table needs no subscript
            }
            self.i = at;
            let r = self.refer()?;
            return Ok(if r.odo.is_none() && r.refmod.is_none() { int_lit(r.len as i128) } else {
                let signed = !self.items.get(r.item).is_some_and(|i| i.any);
                Opnd::Len(r, signed)
            });
        }
        if self.eat("ADDRESS") {
            self.need("OF")?;
            return Ok(Opnd::Addr(self.refer()?));
        }
        if let Tok::Word(w) = self.peek()
            && self.is_function_name(&w)
            && self.find(&NameQ(w, vec![])).is_err()
        {
            return self.function();
        }
        if !self.is_name() {
            return self.err(&format!("{} isn't expected here", self.show()));
        }
        Ok(Opnd::Ref(self.refer()?))
    }
    fn function(&mut self) -> Res<Opnd> {
        let n = self.word()?;
        let user = self.own_functions.contains(&n) && !FUNCTIONS.iter().any(|f| f.0 == n);
        let Some(&(name, min, max)) = FUNCTIONS.iter().find(|f| f.0 == n).or(if user { Some(&("USER", 0, 99)) } else { None }) else { return self.err(&format!("there is no function {n}")) };
        let (mut args, mut opt) = (vec![], 0);
        if max > 0 && self.sym("(") {
            self.i += 1;
            while !self.sym(")") {
                if self.is_dot() {
                    return self.err("a closing parenthesis is missing");
                }
                if name == "TRIM" && (self.is("LEADING") || self.is("TRAILING")) {
                    opt = if self.is("LEADING") { 1 } else { 2 };
                    self.i += 1;
                    continue;
                }
                args.push(self.expr()?);
            }
            self.i += 1;
        }
        if args.len() < min || args.len() > max {
            return self.err(&format!("FUNCTION {n} doesn't take {} arguments", args.len()));
        }
        if name == "SUBSTITUTE" && args.len() % 2 == 0 {
            return self.err("SUBSTITUTE needs pairs");
        }
        if name == "LENGTH" || name == "BYTE-LENGTH" {
            match &args[0] {
                Expr::O(Opnd::Lit(a, _)) if a.is_num() => return self.err("FUNCTION LENGTH doesn't take a number"),
                Expr::O(Opnd::Lit(a, _)) => return Ok(int_lit(a.size as i128)),
                // GnuCOBOL looks at the item alone, also when only a part of it stands there
                Expr::O(Opnd::Ref(r)) if r.odo.is_none() => {
                    let size = if r.refmod.is_some() { self.items.get(r.item).map_or(r.len, |i| i.size) } else { r.len };
                    return Ok(int_lit(size as i128));
                }
                Expr::O(Opnd::Ref(r)) => return Ok(Opnd::Len(r.clone(), false)),
                _ => {}
            }
        }
        if NUMERIC_FUNCTIONS.contains(&name) {
            for a in &args {
                self.check_num(a)?;
            }
        }
        let refmod = if TEXT_FUNCTIONS.contains(&name) || user { self.refmod()? } else { None };
        if let Some(m) = &refmod {
            for e in [Some(&m.0), m.1.as_ref()].into_iter().flatten() {
                if let Expr::O(Opnd::Lit(a, b)) = e
                    && crate::field::decode(a, b).to_i64() < 1
                {
                    return self.err("a reference modification starts at 1 and has at least 1 character");
                }
            }
        }
        Ok(Opnd::Func(Rc::new(Func { name, args, opt, refmod, user: user.then_some(n) })))
    }

    // ------------------------------------------------------------ expressions

    /// A sign that stands directly before a digit belongs to the number: `A -1` is two operands, `A - 1` is one.
    pub fn signed_number(&self) -> bool {
        (self.sym("+") || self.sym("-")) && matches!(self.peek_at(1), Tok::Num(_)) && self.toks[self.i + 1].glued
    }
    pub fn expr(&mut self) -> Res<Expr> {
        let mut a = self.term()?;
        while (self.sym("+") || self.sym("-")) && !self.signed_number() && !self.toks[self.i].comma {
            let Tok::Sym(s) = self.next() else { unreachable!() };
            let b = self.term()?;
            self.check_num(&a)?;
            self.check_num(&b)?;
            a = Expr::Bin(s.as_bytes()[0], Box::new(plain(a)), Box::new(plain(b)));
        }
        Ok(a)
    }
    fn term(&mut self) -> Res<Expr> {
        let mut a = self.power()?;
        while self.sym("*") || self.sym("/") {
            let Tok::Sym(s) = self.next() else { unreachable!() };
            let b = self.power()?;
            self.check_num(&a)?;
            self.check_num(&b)?;
            a = Expr::Bin(s.as_bytes()[0], Box::new(plain(a)), Box::new(plain(b)));
        }
        Ok(a)
    }
    fn power(&mut self) -> Res<Expr> {
        let mut a = self.unary()?;
        if self.eat_sym("**") {
            let b = self.power()?; // GnuCOBOL works from the right: 2 ** 3 ** 2 is 512
            self.check_num(&a)?;
            self.check_num(&b)?;
            a = Expr::Bin(b'^', Box::new(plain(a)), Box::new(plain(b)));
        }
        Ok(a)
    }
    fn unary(&mut self) -> Res<Expr> {
        if (self.sym("-") || self.sym("+")) && !matches!(self.peek_at(1), Tok::Num(_)) {
            let minus = self.sym("-");
            self.i += 1;
            let e = self.unary()?;
            self.check_num(&e)?;
            return Ok(if minus { Expr::Neg(Box::new(plain(e))) } else { e });
        }
        if self.eat_sym("(") {
            let e = self.expr()?;
            self.need_sym(")")?;
            return Ok(match e {
                // (A) is an expression, not the item itself
                Expr::O(o @ Opnd::Ref(_)) if matches!(&o, Opnd::Ref(r) if r.attr.is_num()) => Expr::O(o),
                e => e,
            });
        }
        Ok(Expr::O(self.opnd()?))
    }
    pub fn check_num(&self, e: &Expr) -> Res<()> {
        let bad = match e {
            Expr::O(Opnd::Ref(r)) => !r.attr.is_num() || r.refmod.is_some(),
            Expr::O(Opnd::Lit(a, _)) => !a.is_num(),
            Expr::O(Opnd::Fig(f)) => *f != Fig::Zero,
            Expr::O(Opnd::All(_)) => true,
            Expr::O(Opnd::Func(f)) => TEXT_FUNCTIONS.contains(&f.name),
            _ => false,
        };
        if bad {
            return self.err(&match e {
                Expr::O(Opnd::Ref(r)) => format!("{} isn't numeric", self.name_of(r)),
                _ => "a number is expected".into(),
            });
        }
        Ok(())
    }
    pub fn num_expr(&mut self) -> Res<Expr> {
        let e = self.expr()?;
        self.check_num(&e)?;
        Ok(plain(e))
    }

    // ------------------------------------------------------------ conditions

    pub fn cond(&mut self) -> Res<Cond> {
        self.abbr = None;
        self.cond_or()
    }
    fn cond_or(&mut self) -> Res<Cond> {
        let mut a = self.cond_and()?;
        while self.eat("OR") {
            let b = self.cond_and()?;
            a = Cond::Or(Box::new(a), Box::new(b));
        }
        Ok(a)
    }
    fn cond_and(&mut self) -> Res<Cond> {
        let mut a = self.cond_one()?;
        while self.eat("AND") {
            let b = self.cond_one()?;
            a = Cond::And(Box::new(a), Box::new(b));
        }
        Ok(a)
    }
    /// A relation, if one stands here.
    pub fn relation(&mut self) -> Option<Rel> {
        let or_equal = |s: &mut Self, a: Rel, b: Rel| {
            s.eat("THAN");
            if s.is("OR") && (s.is_at(1, "EQUAL") || matches!(s.peek_at(1), Tok::Sym("="))) {
                s.i += 2;
                s.eat("TO");
                b
            } else {
                a
            }
        };
        let r = match self.peek() {
            Tok::Sym(s) => match s {
                "=" => Rel::Eq,
                "<" => Rel::Lt,
                ">" => Rel::Gt,
                "<=" => Rel::Le,
                ">=" => Rel::Ge,
                "<>" => Rel::Ne,
                _ => return None,
            },
            Tok::Word(w) => match w.as_str() {
                "EQUAL" | "EQUALS" => {
                    self.i += 1;
                    self.eat("TO");
                    return Some(Rel::Eq);
                }
                "GREATER" => {
                    self.i += 1;
                    return Some(or_equal(self, Rel::Gt, Rel::Ge));
                }
                "LESS" => {
                    self.i += 1;
                    return Some(or_equal(self, Rel::Lt, Rel::Le));
                }
                _ => return None,
            },
            _ => return None,
        };
        self.i += 1;
        Some(match r {
            Rel::Gt | Rel::Lt => or_equal(self, r, if r == Rel::Gt { Rel::Ge } else { Rel::Le }),
            r => {
                self.eat("TO");
                r
            }
        })
    }
    fn cond_one(&mut self) -> Res<Cond> {
        if self.is("NOT") {
            self.i += 1;
            if let Some((subject, _)) = self.abbr.clone()
                && let Some(r) = self.relation()
            {
                return self.compare(subject, negate(r));
            }
            return Ok(Cond::Not(Box::new(self.cond_one()?)));
        }
        if let Some((subject, _)) = self.abbr.clone() {
            let at = self.i;
            self.eat("IS");
            if let Some(r) = self.relation() {
                return self.compare(subject, r);
            }
            self.i = at;
        }
        if self.sym("(") {
            let (at, abbr) = (self.i, self.abbr.clone());
            self.i += 1;
            if let Ok(c) = self.cond_or()
                && self.eat_sym(")")
                && !matches!(self.peek(), Tok::Sym("+" | "-" | "*" | "/" | "**" | "=" | "<" | ">" | "<=" | ">=" | "<>"))
                && !(self.is("IS") || self.is("EQUAL") || self.is("GREATER") || self.is("LESS") || self.is("NUMERIC") || self.is("POSITIVE") || self.is("NEGATIVE") || self.is("ZERO") || self.is("NOT"))
            {
                return Ok(c);
            }
            self.i = at;
            self.abbr = abbr;
        }
        if let Tok::Word(w) = self.peek() {
            if let Some(&(n, on)) = self.switch_conds.get(&w) {
                self.i += 1;
                return Ok(Cond::Switch(n, on));
            }
            if !reserved(&w) {
                let at = self.i;
                let q = self.name_q()?;
                if let Ok(id) = self.find(&q)
                    && self.items[id].level == 88
                {
                    return self.cond_name(id);
                }
                self.i = at;
            }
        }
        let e = self.expr()?;
        self.cond_rest(e)
    }
    pub fn cond_name(&mut self, id: usize) -> Res<Cond> {
        let p = self.items[id].parent.unwrap();
        let r = self.refer_rest(p)?;
        Ok(Cond::Names(r, Rc::new(self.items[id].values.clone())))
    }
    fn cond_rest(&mut self, e: Expr) -> Res<Cond> {
        let at = self.i;
        self.eat("IS");
        let not = self.eat("NOT");
        if let Some(r) = self.relation() {
            return self.compare(e, if not { negate(r) } else { r });
        }
        let c = match self.peek() {
            Tok::Word(w) => match w.as_str() {
                "NUMERIC" => Some(Class::Numeric),
                "ALPHABETIC" => Some(Class::Alphabetic),
                "ALPHABETIC-LOWER" => Some(Class::Lower),
                "ALPHABETIC-UPPER" => Some(Class::Upper),
                "POSITIVE" | "NEGATIVE" | "ZERO" | "ZEROS" | "ZEROES" => {
                    self.i += 1;
                    let rel = if w == "POSITIVE" { Rel::Gt } else if w == "NEGATIVE" { Rel::Lt } else { Rel::Eq };
                    let c = if matches!(&e, Expr::O(Opnd::Ref(r)) if !r.attr.is_num()) {
                        Cond::Cmp(rel, e, Expr::O(Opnd::Fig(Fig::Zero))) // text is compared with zeros
                    } else {
                        self.check_num(&e)?;
                        Cond::Sign(plain(e), rel)
                    };
                    return Ok(if not { Cond::Not(Box::new(c)) } else { c });
                }
                "OMITTED" => {
                    self.i += 1;
                    let Expr::O(Opnd::Ref(Ref { base: Base::Link(n), .. })) = e else { return self.err("only a parameter can be OMITTED") };
                    let c = Cond::Omitted(n);
                    return Ok(if not { Cond::Not(Box::new(c)) } else { c });
                }
                w => self.classes.get(w).map(|c| Class::User(c.clone())),
            },
            _ => None,
        };
        if let Some(c) = c {
            self.i += 1;
            if matches!(c, Class::Alphabetic | Class::Lower | Class::Upper) && matches!(&e, Expr::O(Opnd::Ref(r)) if r.attr.is_num() && r.attr.kind != Kind::Num) {
                return self.err("this class test needs text");
            }
            let c = Cond::Is(e, c);
            return Ok(if not { Cond::Not(Box::new(c)) } else { c });
        }
        self.i = at;
        if let Some((s, r)) = self.abbr.clone() {
            return Ok(Cond::Cmp(r, s, e));
        }
        self.err(&format!("a condition is expected before {}", self.show()))
    }
    fn compare(&mut self, a: Expr, r: Rel) -> Res<Cond> {
        let b = self.expr()?;
        self.abbr = Some((a.clone(), r));
        Ok(Cond::Cmp(r, a, b))
    }
}

pub fn negate(r: Rel) -> Rel {
    match r {
        Rel::Eq => Rel::Ne,
        Rel::Ne => Rel::Eq,
        Rel::Lt => Rel::Ge,
        Rel::Ge => Rel::Lt,
        Rel::Gt => Rel::Le,
        Rel::Le => Rel::Gt,
    }
}
/// A numeric literal in arithmetic becomes its value.
pub fn plain(e: Expr) -> Expr {
    match e {
        Expr::O(Opnd::Lit(a, b)) if a.is_num() => Expr::Num(crate::field::decode(&a, &b)),
        Expr::O(Opnd::Fig(Fig::Zero)) => Expr::Num(Dec { v: Int::S(0), scale: 0 }),
        e => e,
    }
}

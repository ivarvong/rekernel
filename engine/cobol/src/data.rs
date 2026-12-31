// SPDX-License-Identifier: MIT
//! The environment and data divisions: descriptions of files and items, and where each item lives.
use crate::field::{Attr, Kind, Pic, encode, mov, put_text};
use crate::ir::*;
use crate::lex::{Tok, reserved};
use crate::num::{Dec, Round};
use crate::parse::{Compiler, NameQ};
use crate::pre::Res;
use std::rc::Rc;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Usage {
    None,
    Display,
    Comp,
    Comp5,
    CompX,
    Packed,
    F32,
    F64,
    Index,
    Pointer,
    Long(u8, bool), // bytes, signed
}
#[derive(Clone, Debug)]
pub struct Occurs {
    pub min: u32,
    pub max: u32,
    pub dep: Option<NameQ>,
    pub keys: Vec<(bool, NameQ)>,
    pub indexes: Vec<usize>,
}
#[derive(Clone, Debug)]
pub struct Item {
    pub name: String,
    pub level: u8,
    pub parent: Option<usize>,
    pub kids: Vec<usize>,
    pub redefines: Option<usize>,
    pub occurs: Option<Occurs>,
    pub usage: Usage,
    pub pic: Option<Rc<Pic>>,
    pub sign: Option<(bool, bool)>, // leading, separate
    pub just: bool,
    pub bwz: bool,
    pub sync: bool,
    pub attr: Rc<Attr>,
    pub off: u32,
    pub size: u32,
    pub base: Base,
    pub dims: Vec<(u32, u32, usize)>, // stride, times, the item with OCCURS
    pub odo: Option<Rc<Odo>>,
    pub values: Vec<(Opnd, Option<Opnd>)>,
    pub constant: Option<Opnd>,
    pub global: bool,
    pub external: bool,
    pub any: bool, // ANY LENGTH: odo holds the length
    pub file: Option<usize>,
    pub report: Option<usize>,
    pub unit: usize,
    pub line: u32,
}

impl Item {
    pub fn new(name: &str, level: u8, unit: usize) -> Item {
        Item {
            name: name.into(),
            level,
            parent: None,
            kids: vec![],
            redefines: None,
            occurs: None,
            usage: Usage::None,
            pic: None,
            sign: None,
            just: false,
            bwz: false,
            sync: false,
            attr: Rc::new(Attr::text(0)),
            off: 0,
            size: 0,
            base: Base::Abs,
            dims: vec![],
            odo: None,
            values: vec![],
            constant: None,
            global: false,
            external: false,
            any: false,
            file: None,
            report: None,
            unit,
            line: 0,
        }
    }
}

impl Compiler<'_> {
    pub fn add_item(&mut self, it: Item) -> usize {
        let id = self.items.len();
        if !it.name.is_empty() {
            self.names[it.unit].entry(it.name.clone()).or_default().push(id);
        }
        self.items.push(it);
        id
    }
    pub fn alloc(&mut self, n: u32) -> u32 {
        let a = (self.mem + 7) & !7;
        self.mem = a + n;
        a
    }
    /// A numeric item that the language itself declares, such as LINAGE-COUNTER.
    pub fn special(&mut self, name: &str, attr: Attr) -> usize {
        let mut it = Item::new(name, 77, self.unit);
        it.size = attr.size as u32;
        it.off = self.alloc(it.size);
        let mut b = vec![0u8; attr.size];
        encode(&attr, &Dec::int(0), Round::Trunc, false, &mut b);
        self.u.init.push((it.off, b.into()));
        it.attr = Rc::new(attr);
        self.add_item(it)
    }

    // ------------------------------------------------------------ environment

    pub fn environment(&mut self) -> Res<()> {
        let (mut config, mut io) = (false, false);
        loop {
            if self.is("DATA") || self.is("PROCEDURE") || self.at_unit_end() {
                return Ok(());
            }
            if matches!(self.peek(), Tok::Word(w) if matches!(w.as_str(), "SOURCE-COMPUTER" | "OBJECT-COMPUTER" | "SPECIAL-NAMES" | "REPOSITORY")) && (!config || io) {
                return self.err(&format!("{} belongs in the CONFIGURATION SECTION", self.show()));
            }
            if matches!(self.peek(), Tok::Word(w) if matches!(w.as_str(), "FILE-CONTROL" | "I-O-CONTROL")) && !io {
                return self.err(&format!("{} belongs in the INPUT-OUTPUT SECTION", self.show()));
            }
            if self.eat("CONFIGURATION") {
                if config || io {
                    return self.err("CONFIGURATION SECTION is too late here");
                }
                config = true;
                self.need("SECTION")?;
                self.dot()?;
            } else if self.eat("I-O-CONTROL") {
                self.eat_dot();
                while !self.next_is_paragraph() {
                    if self.eat("SAME") && self.eat("RECORD") {
                        self.eat("AREA");
                        self.eat("FOR");
                        let mut group = vec![];
                        while let Tok::Word(w) = self.peek()
                            && !reserved(&w)
                        {
                            group.push(w);
                            self.i += 1;
                        }
                        self.same.push(group);
                    } else {
                        self.i += 1;
                    }
                }
            } else if self.eat("SOURCE-COMPUTER") {
                self.skip_to_paragraph();
            } else if self.eat("OBJECT-COMPUTER") {
                self.dot()?;
                while !self.is_dot() && !self.next_is_paragraph() {
                    if self.eat("SEQUENCE") {
                        self.eat("IS");
                        let n = self.word()?;
                        self.collate_name = Some(n);
                    } else {
                        self.i += 1;
                    }
                }
                self.eat_dot();
            } else if self.eat("SPECIAL-NAMES") {
                self.dot()?;
                self.special_names()?;
            } else if self.eat("REPOSITORY") {
                self.dot()?;
                while !self.is_dot() && !self.next_is_paragraph() {
                    if self.eat("FUNCTION") {
                        if self.eat("ALL") {
                            self.need("INTRINSIC")?;
                            self.all_functions = true;
                        } else {
                            while let Tok::Word(w) = self.peek() {
                                if w == "FUNCTION" || w == "AS" || w == "INTRINSIC" {
                                    break;
                                }
                                self.own_functions.push(w);
                                self.i += 1;
                            }
                            if self.eat("AS") {
                                self.i += 1;
                            }
                            self.eat("INTRINSIC");
                        }
                    } else {
                        self.i += 1;
                    }
                }
                self.eat_dot();
            } else if self.eat("INPUT-OUTPUT") {
                io = true;
                self.need("SECTION")?;
                self.dot()?;
            } else if self.eat("FILE-CONTROL") {
                self.dot()?;
                while self.eat("SELECT") {
                    self.select()?;
                }
            } else {
                return self.err(&format!("{} isn't expected in the ENVIRONMENT DIVISION", self.show()));
            }
        }
    }
    fn next_is_paragraph(&self) -> bool {
        matches!(self.peek(), Tok::Word(w) if matches!(w.as_str(), "SOURCE-COMPUTER" | "OBJECT-COMPUTER" | "SPECIAL-NAMES" | "REPOSITORY" | "INPUT-OUTPUT" | "FILE-CONTROL" | "I-O-CONTROL" | "DATA" | "PROCEDURE")) || self.at_unit_end()
    }
    fn skip_to_paragraph(&mut self) {
        self.eat_dot();
        while !self.next_is_paragraph() {
            self.i += 1;
        }
    }
    fn char_code(&mut self) -> Res<Vec<u8>> {
        Ok(match self.next() {
            Tok::Str(s) => s,
            Tok::Num(n) => vec![(n.parse::<u32>().unwrap_or(1).max(1) - 1) as u8],
            Tok::Word(w) => match w.as_str() {
                "SPACE" | "SPACES" => vec![b' '],
                "ZERO" | "ZEROS" | "ZEROES" => vec![b'0'],
                "QUOTE" | "QUOTES" => vec![b'"'],
                "HIGH-VALUE" | "HIGH-VALUES" => vec![255],
                "LOW-VALUE" | "LOW-VALUES" => vec![0],
                _ => return self.err("a character is expected"),
            },
            _ => return self.err("a character is expected"),
        })
    }
    fn special_names(&mut self) -> Res<()> {
        while !self.is_dot() && !self.next_is_paragraph() {
            let Tok::Word(w) = self.next() else { return self.err("SPECIAL-NAMES has something that isn't a name") };
            match w.as_str() {
                "DECIMAL-POINT" => {
                    self.eat("IS");
                    self.need("COMMA")?;
                }
                "CURRENCY" => {
                    self.eat("SIGN");
                    self.eat("IS");
                    let Tok::Str(s) = self.next() else { return self.err("CURRENCY SIGN needs a literal") };
                    if self.eat("WITH") || self.is("PICTURE") || self.is("PIC") {
                        self.i += 1;
                        self.eat("SYMBOL");
                        if let Tok::Str(p) = self.next() {
                            self.currency = p[0];
                        }
                    } else {
                        if s.len() != 1 || b"0123456789ABCDPRSVXZabcdprsvxz*+-,.;()\"/= ".contains(&s[0]) {
                            return self.err("this can't be the currency sign");
                        }
                        self.currency = s[0];
                    }
                }
                "CLASS" => {
                    let n = self.word()?;
                    self.eat("IS");
                    let mut set = [false; 256];
                    while !self.is_dot() && !matches!(self.peek(), Tok::Word(w) if !reserved(&w) || w == "CLASS" || w == "DECIMAL-POINT" || w == "CURRENCY" || w == "ALPHABET" || w == "SYMBOLIC") {
                        let a = self.char_code()?;
                        if self.eat("THRU") || self.eat("THROUGH") {
                            let b = self.char_code()?;
                            for c in a[0].min(b[0])..=a[0].max(b[0]) {
                                set[c as usize] = true;
                            }
                        } else {
                            a.iter().for_each(|&c| set[c as usize] = true);
                        }
                    }
                    self.classes.insert(n, Rc::new(set));
                }
                "ALPHABET" => {
                    let n = self.word()?;
                    if self.eat("FOR") {
                        self.i += 1;
                    }
                    self.eat("IS");
                    let mut order = [0u8; 256];
                    if self.eat("NATIVE") || self.eat("STANDARD-1") || self.eat("STANDARD-2") || self.eat("ASCII") {
                        (0..256).for_each(|i| order[i] = i as u8);
                    } else if self.eat("EBCDIC") {
                        order = ebcdic();
                    } else {
                        let (mut rank, mut have) = (0u32, [false; 256]);
                        let mut firsts = vec![];
                        loop {
                            let a = match self.peek() {
                                Tok::Str(_) | Tok::Num(_) => self.char_code()?,
                                Tok::Word(w) if matches!(w.as_str(), "SPACE" | "SPACES" | "ZERO" | "ZEROS" | "QUOTE" | "HIGH-VALUE" | "HIGH-VALUES" | "LOW-VALUE" | "LOW-VALUES") => self.char_code()?,
                                _ => break,
                            };
                            let mut set = |c: u8, r: u32| {
                                if !have[c as usize] {
                                    have[c as usize] = true;
                                    order[c as usize] = r.min(255) as u8;
                                }
                            };
                            firsts.push(a[0]);
                            if self.eat("THRU") || self.eat("THROUGH") {
                                let b = self.char_code()?[0];
                                let mut c = a[0] as i32;
                                loop {
                                    set(c as u8, rank);
                                    rank += 1;
                                    if c == b as i32 {
                                        break;
                                    }
                                    c += if b as i32 > c { 1 } else { -1 };
                                }
                            } else if self.is("ALSO") {
                                a.iter().for_each(|&c| set(c, rank));
                                while self.eat("ALSO") {
                                    let b = self.char_code()?;
                                    b.iter().for_each(|&c| set(c, rank));
                                }
                                rank += 1;
                            } else {
                                for &c in &a {
                                    set(c, rank);
                                    rank += 1;
                                }
                            }
                        }
                        for c in 0..256 {
                            if !have[c] {
                                order[c] = rank.min(255) as u8;
                                rank += 1;
                            }
                        }
                    }
                    self.alphabets.insert(n, Rc::new(order));
                }
                "SYMBOLIC" => {
                    self.eat("CHARACTERS");
                    let mut names = vec![];
                    while let Tok::Word(w) = self.peek() {
                        if w == "IS" || w == "ARE" {
                            break;
                        }
                        names.push(w);
                        self.i += 1;
                    }
                    self.i += (self.is("IS") || self.is("ARE")) as usize;
                    for n in names {
                        let c = self.char_code()?;
                        let mut it = Item::new(&n, 78, self.unit);
                        it.constant = Some(Opnd::All(c.into()));
                        self.add_item(it);
                    }
                }
                _ if w.starts_with("SWITCH") || w.starts_with("UPSI") => {
                    let n: usize = w.trim_start_matches(|c: char| !c.is_ascii_digit()).parse().unwrap_or(0) + if w.starts_with("UPSI") { 1 } else { 0 };
                    loop {
                        if self.eat("ON") || self.is("OFF") {
                            let on = !self.eat("OFF");
                            self.eat("STATUS");
                            self.eat("IS");
                            let c = self.word()?;
                            self.switch_conds.insert(c, (n, on));
                        } else if self.eat("IS") {
                            let c = self.word()?;
                            self.switches.insert(c, n);
                        } else if !self.is_dot() && matches!(self.peek(), Tok::Word(w) if !reserved(&w) && !w.starts_with("SWITCH") && !w.starts_with("UPSI") && !is_device(&w)) {
                            let c = self.word()?;
                            self.switches.insert(c, n);
                        } else {
                            break;
                        }
                    }
                }
                _ => {
                    self.eat("IS");
                    let n = self.word()?;
                    self.devices.insert(n, w);
                }
            }
        }
        self.eat_dot();
        Ok(())
    }

    fn select(&mut self) -> Res<()> {
        let optional = self.eat("OPTIONAL");
        let name = self.word()?;
        let mut f = Select { optional, line: self.line(), ..Default::default() };
        while !self.is_dot() {
            let w = match self.next() {
                Tok::Word(w) => w,
                _ => return self.err(&format!("SELECT {name}: {} isn't expected", self.show())),
            };
            match w.as_str() {
                "ASSIGN" => {
                    self.eat("TO");
                    self.eat("DYNAMIC");
                    self.eat("EXTERNAL");
                    loop {
                        match self.peek() {
                            Tok::Str(s) => {
                                self.i += 1;
                                f.assign = Some((String::from_utf8_lossy(&s).into(), true));
                            }
                            Tok::Word(w) if !matches!(w.as_str(), "ORGANIZATION" | "ACCESS" | "FILE" | "STATUS" | "RECORD" | "LINE" | "SEQUENTIAL" | "INDEXED" | "RELATIVE" | "RESERVE" | "PADDING" | "ALTERNATE" | "LOCK" | "SHARING" | "COLLATING")
                                || w == "LINE" && self.is_at(1, "ADVANCING") =>
                            {
                                self.i += 1;
                                if w == "LINE" {
                                    self.i += 1;
                                    f.print = true;
                                    f.device = true;
                                    self.eat("FILE");
                                } else if w == "PRINTER" || w == "PRINTER-1" {
                                    // A printer moves on before each line
                                    f.print = true;
                                    f.device = true;
                                    if !matches!(self.peek(), Tok::Str(_)) {
                                        f.assign = Some((w, true));
                                    }
                                } else if w == "DISPLAY" || w == "KEYBOARD" {
                                    f.term = true;
                                    f.org = Some(Org::Line);
                                    f.assign = Some((w, true));
                                } else if matches!(w.as_str(), "DISK" | "TAPE" | "CARD-READER") {
                                    f.device = true;
                                } else if f.assign.is_none() {
                                    f.assign = Some((w, false));
                                }
                            }
                            _ => break,
                        }
                    }
                }
                "ORGANIZATION" => {
                    self.eat("IS");
                }
                "SEQUENTIAL" => f.org = f.org.or(Some(Org::Seq)),
                "BINARY" => {}
                "LINE" => {
                    self.need("SEQUENTIAL")?;
                    f.org = Some(Org::Line);
                }
                "INDEXED" => f.org = Some(Org::Idx),
                "RELATIVE" => {
                    if self.eat("KEY") || f.org == Some(Org::Rel) {
                        self.eat("IS");
                        f.key = Some(self.name_q()?);
                    } else {
                        f.org = Some(Org::Rel);
                        // ACCESS ... RELATIVE [KEY] name
                        if !f.accessed && matches!(self.peek(), Tok::Word(w) if !reserved(&w)) {
                            f.key = Some(self.name_q()?);
                        }
                    }
                }
                "ACCESS" => {
                    self.eat("MODE");
                    self.eat("IS");
                    f.accessed = true;
                    f.access = Some(if self.eat("SEQUENTIAL") {
                        Access::Seq
                    } else if self.eat("RANDOM") {
                        Access::Random
                    } else if self.eat("DYNAMIC") {
                        Access::Dynamic
                    } else {
                        return self.err("ACCESS MODE needs SEQUENTIAL, RANDOM or DYNAMIC");
                    });
                }
                "RECORD" => {
                    if self.eat("DELIMITER") {
                        self.eat("IS");
                        self.i += 1;
                        continue;
                    }
                    self.eat("KEY");
                    self.eat("IS");
                    f.record_key = true;
                    f.key = Some(self.name_q()?);
                }
                "ALTERNATE" => {
                    self.eat("RECORD");
                    self.eat("KEY");
                    self.eat("IS");
                    let k = self.name_q()?;
                    let mut dup = false;
                    if self.is("WITH") || self.is("DUPLICATES") {
                        self.eat("WITH");
                        dup = self.eat("DUPLICATES");
                    }
                    f.alts.push((k, dup));
                }
                "FILE" | "STATUS" => {
                    self.eat("STATUS");
                    self.eat("IS");
                    f.status = Some(self.name_q()?);
                    if matches!(self.peek(), Tok::Word(w) if !reserved(&w)) {
                        self.name_q()?;
                    }
                }
                "RESERVE" => {
                    self.i += 1;
                    self.i += (self.is("AREA") || self.is("AREAS")) as usize;
                }
                "PADDING" => {
                    self.eat("CHARACTER");
                    self.eat("IS");
                    self.i += 1;
                }
                "LOCK" | "SHARING" => {
                    while !self.is_dot() && !matches!(self.peek(), Tok::Word(w) if matches!(w.as_str(), "ORGANIZATION" | "ACCESS" | "FILE" | "STATUS" | "RECORD" | "ASSIGN")) {
                        self.i += 1;
                    }
                }
                "KEY" | "IS" | "MODE" => {}
                _ => return self.err(&format!("SELECT {name}: {w} isn't expected")),
            }
        }
        self.dot()?;
        if f.print {
            f.org = Some(Org::Line);
        }
        if f.assign.is_none() && !f.device {
            return self.err(&format!("{name} has no ASSIGN"));
        }
        if f.assign.is_none() {
            f.assign = Some((name.clone(), false));
        }
        if self.selects.iter().any(|(n, _)| *n == name) {
            return self.err(&format!("{name} is selected twice"));
        }
        self.selects.push((name, f));
        Ok(())
    }

    // ------------------------------------------------------------ data

    pub fn data_division(&mut self) -> Res<()> {
        let mut rank = 0;
        loop {
            if self.is("PROCEDURE") || self.at_unit_end() {
                break;
            }
            // The sections have their order, and each comes once
            let order = ["FILE", "WORKING-STORAGE", "LOCAL-STORAGE", "LINKAGE", "REPORT"];
            if let Tok::Word(w) = self.peek()
                && let Some(k) = order.iter().position(|o| *o == w)
            {
                if k < rank {
                    return self.err(&format!("{w} SECTION is too late here"));
                }
                rank = k + 1;
            }
            if self.eat("FILE") {
                self.need("SECTION")?;
                self.dot()?;
                while self.is("FD") || self.is("SD") {
                    self.fd()?;
                }
            } else if self.eat("WORKING-STORAGE") {
                self.need("SECTION")?;
                self.dot()?;
                self.entries(Base::Abs, None)?;
            } else if self.eat("LOCAL-STORAGE") {
                self.need("SECTION")?;
                self.dot()?;
                self.entries(Base::Local, None)?;
            } else if self.eat("LINKAGE") {
                self.need("SECTION")?;
                self.dot()?;
                self.entries(Base::Link(0), None)?;
            } else if self.eat("REPORT") {
                self.need("SECTION")?;
                self.dot()?;
                while self.is("RD") {
                    self.report()?;
                }
            } else if self.is("SCREEN") || self.is("COMMUNICATION") {
                return self.err(&format!("{} SECTION isn't supported", self.show()));
            } else {
                return self.err(&format!("{} isn't expected in the DATA DIVISION", self.show()));
            }
        }
        if let Some((n, s)) = self.selects.iter().find(|(n, _)| !self.file_names.contains_key(n)) {
            return Err(format!("line {}: {n} has no FD", s.line));
        }
        self.finish_data()
    }

    fn fd(&mut self) -> Res<()> {
        let sort = self.is("SD");
        let line = self.line();
        self.i += 1;
        let name = self.word()?;
        let Some(sel) = self.selects.iter().find(|(n, _)| *n == name).map(|x| x.1.clone()) else { return self.err(&format!("{name} has no SELECT")) };
        let (mut min, mut max, mut varying, mut linage, mut global, mut external, mut reports) = (0u32, 0u32, None, None, false, false, vec![]);
        while !self.is_dot() {
            let Tok::Word(w) = self.next() else { return self.err(&format!("FD {name}: {} isn't expected", self.show())) };
            match w.as_str() {
                "IS" | "ARE" | "MODE" | "STANDARD" | "OMITTED" => {}
                "GLOBAL" => global = true,
                "EXTERNAL" => external = true,
                "LABEL" => {
                    self.i += 1;
                    self.i += (self.is("IS") || self.is("ARE")) as usize;
                }
                "BLOCK" => {
                    self.eat("CONTAINS");
                    self.int()?;
                    if self.eat("TO") {
                        self.int()?;
                    }
                    self.i += (self.is("RECORDS") || self.is("CHARACTERS")) as usize;
                }
                "RECORD" => {
                    self.eat("IS");
                    self.eat("CONTAINS");
                    if self.eat("VARYING") {
                        self.eat("IN");
                        self.eat("SIZE");
                        min = 1;
                        if self.eat("FROM") || matches!(self.peek(), Tok::Num(_)) {
                            min = self.int()? as u32;
                        }
                        if self.eat("TO") {
                            max = self.int()? as u32;
                        }
                        self.eat("CHARACTERS");
                        if self.eat("DEPENDING") {
                            self.eat("ON");
                            varying = Some(self.name_q()?);
                        }
                    } else if matches!(self.peek(), Tok::Num(_)) {
                        max = self.int()? as u32;
                        if self.eat("TO") {
                            min = max.max(1);
                            max = self.int()? as u32;
                        }
                        self.eat("CHARACTERS");
                    }
                }
                "DATA" | "RECORDS" => {
                    self.i += (self.is("RECORD") || self.is("RECORDS")) as usize;
                    self.i += (self.is("IS") || self.is("ARE")) as usize;
                    while matches!(self.peek(), Tok::Word(w) if !reserved(&w)) {
                        self.i += 1;
                    }
                }
                "VALUE" => {
                    self.eat("OF");
                    self.i += 1;
                    self.eat("IS");
                    self.i += 1;
                }
                "RECORDING" => {
                    self.eat("MODE");
                    self.eat("IS");
                    self.i += 1;
                }
                "CODE-SET" => {
                    self.eat("IS");
                    self.i += 1;
                }
                "REPORT" | "REPORTS" => {
                    self.i += (self.is("IS") || self.is("ARE")) as usize;
                    while let Tok::Word(w) = self.peek() {
                        if reserved(&w) {
                            break;
                        }
                        reports.push(w);
                        self.i += 1;
                    }
                }
                "LINAGE" => {
                    self.eat("IS");
                    let body = self.linage_opnd()?;
                    self.eat("LINES");
                    let (mut foot, mut top, mut bot) = (None, None, None);
                    loop {
                        self.eat("WITH");
                        self.eat("LINES");
                        self.eat("AT");
                        if self.eat("FOOTING") {
                            self.eat("AT");
                            foot = Some(self.linage_opnd()?);
                        } else if self.eat("TOP") {
                            top = Some(self.linage_opnd()?);
                        } else if self.eat("BOTTOM") {
                            bot = Some(self.linage_opnd()?);
                        } else {
                            break;
                        }
                    }
                    linage = Some((body, foot, top, bot));
                }
                _ => return self.err(&format!("FD {name}: {w} isn't expected")),
            }
        }
        self.dot()?;
        let fid = self.files.len();
        self.file_names.insert(name.clone(), fid);
        self.u.files.push(fid);
        // The record area, shared by all records
        let first = self.items.len();
        let recs = self.entries(Base::Abs, Some(fid))?;
        let is_report = !reports.is_empty();
        if recs.is_empty() && !is_report {
            return Err(format!("line {line}: {name} has no record"));
        }
        let size = recs.iter().map(|&r| self.items[r].size).max().unwrap_or(0).max(max).max(if is_report { 1 } else { 0 });
        let least = recs.iter().map(|&r| self.least(r)).min().unwrap_or(size);
        let area = if external {
            let key = format!("FILE {name}");
            match self.externals.get(&key) {
                Some(&a) => a,
                None => {
                    let a = self.alloc(size + 1);
                    self.externals.insert(key, a);
                    a
                }
            }
        } else if let Some(group) = self.same.iter().position(|g| g.contains(&name)) {
            // SAME RECORD AREA: one area for all of them
            if size > 65_535 {
                return Err(format!("line {line}: the record of {name} is too large for SAME RECORD AREA"));
            }
            let key = format!("SAME {} {group}", self.unit);
            match self.externals.get(&key) {
                Some(&a) => a,
                None => {
                    let a = self.alloc(65_536);
                    self.externals.insert(key, a);
                    a
                }
            }
        } else {
            self.alloc(size + 1)
        };
        for i in first..self.items.len() {
            if self.items[i].level != 78 && self.items[i].file == Some(fid) && self.items[i].usage != Usage::Index {
                self.items[i].off += area;
            }
            if global && self.items[i].parent.is_none() {
                self.items[i].global = true;
            }
        }
        let rec = Ref { base: Base::Abs, off: area, len: size, subs: vec![], odo: None, attr: Rc::new(Attr { kind: Kind::Group, ..Attr::text(size as usize) }), refmod: None, item: usize::MAX };
        let varies = min > 0 || varying.is_some() || (recs.iter().any(|&r| self.items[r].size != size) || least != size) && max == 0 || max > 0 && recs.iter().any(|&r| self.items[r].size < size);
        // The record area starts with zero bytes, whatever its pictures say
        let linage_counter = if linage.is_some() { Some(self.special("LINAGE-COUNTER", Attr { kind: Kind::Native, digits: 9, ..Attr::text(4) })) } else { None };
        self.file_info.push(FileInfo { sel: sel.clone(), varying, linage: linage.map(|l| (l, linage_counter.unwrap())), reports: reports.clone() });
        for r in reports {
            self.report_files.insert(r, fid);
        }
        self.files.push(FileDef {
            name,
            org: if sort { Org::Sort } else { sel.org.unwrap_or(Org::Seq) },
            access: sel.access.unwrap_or(Access::Seq),
            assign: None,
            optional: sel.optional,
            sort,
            print: sel.print,
            term: sel.term,
            status: None,
            key: None,
            alts: vec![],
            rec,
            max: size,
            min: if min > 0 { min } else if varies { least } else { size },
            varying: None,
            linage: None,
            global,
            report: is_report,
            records: recs,
            uses: None,
        });
        Ok(())
    }
    /// A constant can stand for the count in a picture: X(SIZE).
    pub fn pic_text(&self, p: &str) -> Res<String> {
        let mut out = String::new();
        for (i, part) in p.split('(').enumerate() {
            if i == 0 {
                out += part;
                continue;
            }
            let (n, rest) = part.split_once(')').unwrap_or((part, ""));
            out.push('(');
            match self.find(&NameQ(n.trim().to_ascii_uppercase(), vec![])).ok().and_then(|i| self.items[i].constant.clone()) {
                Some(Opnd::Lit(a, b)) if !n.starts_with(|c: char| c.is_ascii_digit()) => out += &crate::field::decode(&a, &b).to_i64().to_string(),
                _ => out += n,
            }
            out.push(')');
            out += rest;
        }
        Ok(out)
    }
    /// The shortest that a record with a table of changing size can be.
    fn least(&self, r: usize) -> u32 {
        let it = &self.items[r];
        let mut n = it.size;
        let mut at = Some(r);
        while let Some(i) = at {
            let last = self.items[i].kids.iter().rev().find(|&&k| self.items[k].level < 66).copied();
            if let Some(o) = &self.items[i].occurs
                && o.dep.is_some()
            {
                n -= (o.max - o.min) * self.items[i].size;
            }
            at = last;
        }
        n
    }
    fn linage_opnd(&mut self) -> Res<LinOp> {
        Ok(match self.next() {
            Tok::Num(n) => LinOp::Int(n.parse().unwrap_or(0)),
            Tok::Word(_) => {
                self.i -= 1;
                LinOp::Name(self.name_q()?)
            }
            _ => return self.err("LINAGE needs a number or a name"),
        })
    }

    /// Entries up to the next section. Answers with the records.
    fn entries(&mut self, base: Base, file: Option<usize>) -> Res<Vec<usize>> {
        let mut roots = vec![];
        let mut stack: Vec<usize> = vec![];
        let mut last_item: Option<usize> = None;
        while let Tok::Num(n) = self.peek() {
            let line = self.line();
            self.i += 1;
            let level: u8 = n.parse().ok().filter(|l| matches!(l, 1..=49 | 66 | 77 | 78 | 88)).ok_or_else(|| format!("line {line}: there is no level {n}"))?;
            let mut name = String::new();
            if self.eat("FILLER") {
            } else if let Tok::Word(w) = self.peek()
                && !(reserved(&w) && matches!(w.as_str(), "PIC" | "REDEFINES" | "OCCURS" | "VALUE" | "USAGE" | "COMP" | "COMP-3" | "BINARY" | "DISPLAY" | "SIGN" | "SYNC" | "JUST" | "BLANK" | "INDEX" | "POINTER" | "GLOBAL" | "EXTERNAL" | "IS"))
            {
                if reserved(&w) {
                    return self.err(&format!("{w} is a reserved word"));
                }
                name = w;
                self.i += 1;
            }
            let mut it = Item::new(&name, level, self.unit);
            it.line = line;
            it.base = base;
            it.file = file;
            if level == 78 || level == 1 && self.is("CONSTANT") {
                if self.eat("CONSTANT") {
                    self.eat("IS");
                    if self.eat("GLOBAL") {
                        it.global = true;
                    }
                    self.need("AS")?;
                } else {
                    self.need("VALUE")?;
                    self.eat("IS");
                }
                if self.is("LENGTH") {
                    // The records so far get their sizes now
                    for &r in &roots {
                        self.layout(r, 0, &[], base)?;
                    }
                }
                let e = self.expr()?;
                it.constant = Some(match e {
                    Expr::O(o) => o,
                    e => {
                        let Some(d) = const_value(&e) else { return self.err("a constant needs a value that is known here") };
                        self.dec_lit(&d.trim())
                    }
                });
                self.dot()?;
                self.add_item(it);
                continue;
            }
            if level == 88 {
                let Some(p) = last_item else { return self.err("level 88 without an item") };
                if !(self.eat("VALUE") || self.eat("VALUES")) {
                    return self.err("level 88 needs VALUE");
                }
                self.i += (self.is("IS") || self.is("ARE")) as usize;
                while !self.is_dot() {
                    let a = self.literal()?;
                    let b = if self.eat("THRU") || self.eat("THROUGH") { Some(self.literal()?) } else { None };
                    it.values.push((a, b));
                    if self.is("WHEN") || self.is("FALSE") {
                        self.eat("WHEN");
                        self.eat("SET");
                        self.eat("TO");
                        self.need("FALSE")?;
                        self.eat("IS");
                        let f = self.literal()?;
                        it.constant = Some(f);
                    }
                }
                self.dot()?;
                it.parent = Some(p);
                let id = self.add_item(it);
                self.items[id].constant = self.items[id].constant.take();
                continue;
            }
            if level == 66 {
                self.need("RENAMES")?;
                let a = self.name_q()?;
                let b = if self.eat("THRU") || self.eat("THROUGH") { Some(self.name_q()?) } else { None };
                self.dot()?;
                it.parent = roots.last().copied();
                let id = self.add_item(it);
                self.renames.push((id, a, b));
                continue;
            }
            self.clauses(&mut it, &stack)?;
            let top = level == 1 || level == 77;
            if !top {
                while let Some(&t) = stack.last() {
                    if self.items[t].level >= level {
                        stack.pop();
                    } else {
                        break;
                    }
                }
                let Some(&p) = stack.last() else { return Err(format!("line {line}: level {level} has no record above it")) };
                if let Some(&k) = self.items[p].kids.last()
                    && self.items[k].level != level
                {
                    return Err(format!("line {line}: level {level} doesn't fit the levels before it"));
                }
                if self.items[p].pic.is_some() {
                    return Err(format!("line {line}: {} has a PICTURE and can't be a group", self.items[p].name));
                }
                it.parent = Some(p);
            } else {
                stack.clear();
            }
            let parent = it.parent;
            let id = self.add_item(it);
            for k in self.pending_indexes.drain(..).collect::<Vec<_>>() {
                let ix = self.special(&k, Attr::index());
                self.items[ix].usage = Usage::Index;
                self.items[id].occurs.as_mut().unwrap().indexes.push(ix);
            }
            match parent {
                Some(p) => self.items[p].kids.push(id),
                None => roots.push(id),
            }
            stack.push(id);
            last_item = Some(id);
        }
        for &r in &roots {
            self.place(r, base, file)?;
        }
        Ok(roots)
    }

    fn clauses(&mut self, it: &mut Item, stack: &[usize]) -> Res<()> {
        let line = it.line;
        while !self.is_dot() {
            let t = self.next();
            let Tok::Word(w) = t else { return Err(format!("line {}: {}: {t:?} isn't expected", self.line(), it.name)) };
            match w.as_str() {
                "IS" => {}
                "PIC" => {
                    let Tok::Pic(p) = self.next() else { return self.err("PICTURE without a picture") };
                    if it.pic.is_some() {
                        return self.err("two PICTUREs");
                    }
                    let p = self.pic_text(&p)?;
                    it.pic = Some(Rc::new(Pic::parse(&p, self.currency, self.comma).map_err(|e| format!("line {line}: {e}"))?));
                }
                "USAGE" => {
                    self.eat("IS");
                }
                "REDEFINES" => {
                    let n = self.word()?;
                    // The nearest item of that name at the same level under the same parent
                    let sibs: Vec<usize> = if it.level == 1 || it.level == 77 {
                        (0..self.items.len()).rev().filter(|&i| self.items[i].unit == self.unit && self.items[i].parent.is_none() && self.items[i].level != 78).collect()
                    } else {
                        let Some(p) = stack.iter().rev().find(|&&s| self.items[s].level < it.level) else { return self.err("REDEFINES has nothing above it") };
                        self.items[*p].kids.iter().rev().copied().collect()
                    };
                    let Some(k) = sibs.iter().position(|&s| self.items[s].name == n) else { return self.err(&format!("REDEFINES {n}: there is no such item here")) };
                    if sibs[..k].iter().any(|&s| self.items[s].redefines.is_none() && self.items[s].usage != Usage::Index) {
                        return self.err("REDEFINES must follow the original definition");
                    }
                    let mut t = sibs[k];
                    while let Some(r) = self.items[t].redefines {
                        t = r;
                    }
                    if self.items[t].occurs.is_some() {
                        return self.err(&format!("REDEFINES {n}: a table can't be redefined"));
                    }
                    it.redefines = Some(t);
                }
                "OCCURS" => {
                    if it.level == 77 || it.level == 1 && false {
                        return self.err("OCCURS at this level");
                    }
                    let mut o = Occurs { min: 1, max: 1, dep: None, keys: vec![], indexes: vec![] };
                    o.max = self.int_const()?;
                    o.min = o.max;
                    if self.eat("TO") {
                        o.max = self.int_const()?;
                    }
                    self.eat("TIMES");
                    loop {
                        if self.eat("DEPENDING") {
                            self.eat("ON");
                            o.dep = Some(self.name_q()?);
                        } else if self.is("ASCENDING") || self.is("DESCENDING") {
                            let asc = self.is("ASCENDING");
                            self.i += 1;
                            self.eat("KEY");
                            self.eat("IS");
                            while matches!(self.peek(), Tok::Word(w) if !reserved(&w)) {
                                let k = self.name_q()?;
                                o.keys.push((asc, k));
                            }
                        } else if self.eat("INDEXED") {
                            self.eat("BY");
                            while let Tok::Word(w) = self.peek() {
                                if reserved(&w) {
                                    break;
                                }
                                self.pending_indexes.push(w);
                                self.i += 1;
                            }
                        } else {
                            break;
                        }
                    }
                    if o.dep.is_some() && o.min == o.max {
                        o.min = 0;
                    } else if o.dep.is_none() && o.min != o.max {
                        return self.err("OCCURS from to needs DEPENDING ON");
                    }
                    it.occurs = Some(o);
                }
                "ANY" => {
                    self.need("LENGTH")?;
                    if it.level != 1 && it.level != 77 {
                        return self.err("ANY LENGTH belongs to a parameter");
                    }
                    it.any = true;
                }
                "VALUE" | "VALUES" => {
                    self.i += (self.is("IS") || self.is("ARE")) as usize;
                    let v = self.literal()?;
                    it.values = vec![(v, None)];
                }
                "SIGN" | "LEADING" | "TRAILING" => {
                    if w == "SIGN" {
                        self.eat("IS");
                    }
                    let lead = w == "LEADING" || w == "SIGN" && self.is("LEADING");
                    if w == "SIGN" {
                        self.i += 1;
                    }
                    let sep = self.eat("SEPARATE");
                    if sep {
                        self.eat("CHARACTER");
                    }
                    it.sign = Some((lead, sep));
                }
                "JUST" | "JUSTIFIED" => {
                    self.eat("RIGHT");
                    it.just = true;
                }
                "BLANK" => {
                    self.eat("WHEN");
                    if !(self.eat("ZERO") || self.eat("ZEROS") || self.eat("ZEROES")) {
                        return self.err("BLANK WHEN needs ZERO");
                    }
                    it.bwz = true;
                }
                "SYNC" | "SYNCHRONIZED" => {
                    self.i += (self.is("LEFT") || self.is("RIGHT")) as usize;
                    it.sync = true;
                }
                "GLOBAL" => it.global = true,
                "EXTERNAL" => {
                    it.external = true;
                    if self.eat("AS") {
                        self.i += 1;
                    }
                }
                _ => {
                    it.usage = match w.as_str() {
                        "DISPLAY" => Usage::Display,
                        "COMP" | "COMPUTATIONAL" | "COMP-4" | "COMPUTATIONAL-4" | "BINARY" => Usage::Comp,
                        "COMP-5" | "COMPUTATIONAL-5" => Usage::Comp5,
                        "COMP-X" | "COMPUTATIONAL-X" => Usage::CompX,
                        "COMP-3" | "COMPUTATIONAL-3" | "PACKED-DECIMAL" => Usage::Packed,
                        "COMP-1" | "COMPUTATIONAL-1" | "FLOAT-SHORT" => Usage::F32,
                        "COMP-2" | "COMPUTATIONAL-2" | "FLOAT-LONG" => Usage::F64,
                        "INDEX" => Usage::Index,
                        "POINTER" => Usage::Pointer,
                        "BINARY-CHAR" | "BINARY-SHORT" | "BINARY-LONG" | "BINARY-DOUBLE" | "SIGNED-INT" | "UNSIGNED-INT" | "SIGNED-SHORT" | "UNSIGNED-SHORT" | "SIGNED-LONG" | "UNSIGNED-LONG" => {
                            let n = match w.as_str() {
                                "BINARY-CHAR" => 1,
                                "BINARY-SHORT" | "SIGNED-SHORT" | "UNSIGNED-SHORT" => 2,
                                "BINARY-LONG" | "SIGNED-INT" | "UNSIGNED-INT" => 4,
                                _ => 8,
                            };
                            let signed = !self.eat("UNSIGNED") && !w.starts_with("UNSIGNED");
                            self.eat("SIGNED");
                            Usage::Long(n, signed)
                        }
                        _ => return Err(format!("line {}: {}: {w} isn't expected", self.line(), if it.name.is_empty() { "FILLER" } else { &it.name })),
                    }
                }
            }
        }
        self.dot()
    }

    fn inherit(&self, id: usize) -> (Usage, Option<(bool, bool)>) {
        let (mut u, mut s, mut at) = (Usage::None, None, Some(id));
        while let Some(i) = at {
            let it = &self.items[i];
            if u == Usage::None {
                u = it.usage;
            }
            s = s.or(it.sign);
            at = it.parent;
        }
        (u, s)
    }

    /// Offsets and sizes, from `off` on.
    fn layout(&mut self, id: usize, off: u32, dims: &[(u32, u32, usize)], base: Base) -> Res<()> {
        let line = self.items[id].line;
        let name = if self.items[id].name.is_empty() { "FILLER".to_string() } else { self.items[id].name.clone() };
        let bad = |why: &str| Err(format!("line {line}: {name}: {why}"));
        self.items[id].off = off;
        self.items[id].base = base;
        let times = self.items[id].occurs.as_ref().map(|o| o.max);
        let kids = self.items[id].kids.clone();
        if kids.is_empty() {
            let (usage, sign) = self.inherit(id);
            let it = &mut self.items[id];
            let mut a = match (&it.pic, usage) {
                (Some(p), _) => {
                    let mut a = Attr::text(p.size);
                    a.kind = p.kind;
                    a.digits = p.digits;
                    a.scale = p.scale;
                    a.signed = p.signed;
                    if matches!(p.kind, Kind::NumEd | Kind::AlnumEd) {
                        a.pic = Some(p.clone());
                    }
                    a
                }
                (None, Usage::F32) => Attr { kind: Kind::F32, signed: true, digits: 7, ..Attr::text(4) },
                (None, Usage::F64) => Attr { kind: Kind::F64, signed: true, digits: 15, ..Attr::text(8) },
                (None, Usage::Index) => Attr::index(),
                (None, Usage::Pointer) => Attr { kind: Kind::Pointer, digits: 20, ..Attr::text(8) },
                (None, Usage::Long(n, s)) => Attr { kind: Kind::Native, signed: s, digits: [0, 2, 4, 0, 9, 0, 0, 0, 18][n as usize], ..Attr::text(n as usize) },
                (None, _) => return bad("neither a PICTURE nor items below it"),
            };
            let num = a.kind == Kind::Num;
            if num {
                if let Some((lead, sep)) = sign {
                    if a.signed && usage != Usage::Comp && usage != Usage::Packed {
                        a.lead = lead;
                        a.sep = sep;
                        a.size += sep as usize;
                    } else if it.sign.is_some() && !a.signed {
                        return bad("SIGN needs a picture with S");
                    }
                }
                a.size = if a.scale < 0 { a.digits as usize + a.sep as usize } else { a.size };
            }
            match usage {
                Usage::Comp | Usage::Comp5 | Usage::CompX => {
                    if !num && !(usage == Usage::CompX && a.kind == Kind::Alnum) {
                        return bad("this usage needs a numeric picture");
                    }
                    if a.kind == Kind::Alnum {
                        a = Attr { kind: Kind::Native, digits: [0, 3, 5, 8, 10, 13, 15, 17, 20][a.size.min(8)], big_endian: true, ..Attr::text(a.size) };
                    } else {
                        a.size = match a.digits {
                            ..=2 => 1,
                            3..=4 => 2,
                            5..=9 => 4,
                            10..=18 => 8,
                            _ => 16,
                        };
                        a.kind = if usage == Usage::Comp { Kind::Bin } else { Kind::Native };
                        a.big_endian = usage != Usage::Comp5;
                    }
                }
                Usage::Packed => {
                    if !num {
                        return bad("this usage needs a numeric picture");
                    }
                    a.kind = Kind::Packed;
                    a.size = a.digits as usize / 2 + 1;
                }
                Usage::F32 | Usage::F64 | Usage::Index | Usage::Pointer | Usage::Long(..) if it.pic.is_some() => return bad("this usage has no picture"),
                _ => {}
            }
            if it.just {
                if !matches!(a.kind, Kind::Alnum | Kind::Alpha) {
                    return bad("JUSTIFIED is only for text");
                }
                a.just = true;
            }
            if it.bwz {
                if num && usage != Usage::Comp && usage != Usage::Packed && !a.signed {
                    let p = it.pic.clone().unwrap();
                    a.kind = Kind::NumEd;
                    a.pic = Some(p);
                } else if a.kind != Kind::NumEd {
                    return bad("BLANK WHEN ZERO is only for numbers");
                }
                a.bwz = true;
            }
            it.size = a.size as u32;
            it.attr = Rc::new(a);
        } else {
            if self.items[id].just || self.items[id].bwz {
                return bad("a group can't have this clause");
            }
            // The size of one occurrence comes first, the strides need it
            let mut dims = dims.to_vec();
            if let Some(t) = times {
                dims.push((0, t, id));
            }
            let (mut at, mut end) = (off, off);
            for &k in &kids {
                if self.items[k].level >= 66 {
                    continue;
                }
                let start = match self.items[k].redefines {
                    Some(r) => self.items[r].off,
                    None => at,
                };
                self.layout(k, start, &dims, base)?;
                let it = &self.items[k];
                let a = &it.attr;
                if it.sync && matches!(a.kind, Kind::Bin | Kind::Native | Kind::F32 | Kind::F64 | Kind::Index) && it.redefines.is_none() {
                    let al = (a.size as u32).min(8).next_power_of_two();
                    let up = (start - off).div_ceil(al) * al + off;
                    if up != start {
                        self.layout(k, up, &dims, base)?;
                    }
                }
                let it = &self.items[k];
                let e = it.off + it.size * it.occurs.as_ref().map_or(1, |o| o.max);
                end = end.max(e);
                if it.redefines.is_none() {
                    at = e;
                }
            }
            let it = &mut self.items[id];
            it.size = end - off;
            it.attr = Rc::new(Attr { kind: Kind::Group, ..Attr::text(it.size as usize) });
        }
        let size = self.items[id].size;
        let mut own = dims.to_vec();
        if let Some(t) = times {
            own.push((size, t, id));
            // Everything below was given a stride of 0
            let mut todo = kids;
            while let Some(k) = todo.pop() {
                for d in self.items[k].dims.iter_mut() {
                    if d.2 == id {
                        d.0 = size;
                    }
                }
                todo.extend(self.items[k].kids.iter().copied());
            }
        }
        self.items[id].dims = own;
        if self.items[id].size > 1 << 28 {
            return bad("too large");
        }
        Ok(())
    }

    fn place(&mut self, id: usize, base: Base, file: Option<usize>) -> Res<()> {
        self.layout(id, 0, &[], base)?;
        let it = self.items[id].clone();
        if it.any && !matches!(base, Base::Link(_)) {
            return Err(format!("line {}: {}: ANY LENGTH belongs to a parameter", it.line, it.name));
        }
        let total = it.size * it.occurs.as_ref().map_or(1, |o| o.max);
        if let Some(r) = it.redefines {
            let (o, b) = (self.items[r].off, self.items[r].base);
            // The longer one makes the area larger, if nothing follows yet
            let have = self.items[r].size * self.items[r].occurs.as_ref().map_or(1, |o| o.max);
            if total > have && b == Base::Abs {
                if o + have == self.mem || self.grown == Some(r) {
                    self.mem = self.mem.max(o + total);
                    self.grown = Some(r);
                } else {
                    return Err(format!("line {}: {} is longer than what it redefines", it.line, it.name));
                }
            } else if total > have && b == Base::Local {
                let need = (o + total) as usize;
                if self.u.local.len() < need {
                    self.u.local.resize(need, 0);
                }
            }
            self.shift(id, o, b);
            return Ok(());
        }
        if file.is_some() {
            return Ok(()); // the FD places its records
        }
        match base {
            Base::Abs => {
                let external = it.external.then(|| it.name.clone());
                let (at, fresh) = match &external {
                    Some(n) if self.externals.contains_key(n) => (self.externals[n], false),
                    _ => (self.alloc(total), true),
                };
                if let Some(n) = external {
                    self.externals.insert(n, at);
                    if fresh {
                        // Zero bytes: GnuCOBOL ignores its VALUE
                        self.shift(id, at, base);
                        self.ext_sizes.insert(at, total);
                    } else {
                        if self.ext_sizes.get(&at).is_some_and(|s| *s < total) {
                            self.u.broken = Some(format!("EXTERNAL item {} is longer here than where it was first", it.name));
                        }
                        self.shift(id, at, base);
                    }
                    return Ok(());
                }
                self.shift(id, at, base);
                let mut b = vec![0; total as usize];
                self.fill(id, 0, at, &mut b, true)?;
                self.u.init.push((at, b.into()));
            }
            Base::Local => {
                let at = (self.u.local.len() as u32 + 7) & !7;
                self.u.local.resize((at + total) as usize, 0);
                self.shift(id, at, base);
                let mut b = vec![0; total as usize];
                self.fill(id, 0, at, &mut b, true)?;
                self.u.local[at as usize..].copy_from_slice(&b);
            }
            Base::Link(_) => {
                let slot = self.links;
                self.links += 1;
                self.shift(id, 0, Base::Link(slot));
                if it.any {
                    if it.attr.is_num() || it.size != 1 {
                        return Err(format!("line {}: {}: ANY LENGTH goes with PIC X", it.line, it.name));
                    }
                    let n = self.special("", Attr { kind: Kind::Native, digits: 9, signed: true, ..Attr::text(4) });
                    let dep = self.mk_ref(n, vec![], None)?;
                    self.items[id].odo = Some(Rc::new(Odo { dep, min: 0, max: u32::MAX, stride: 1, fixed: 0 }));
                }
            }
        }
        Ok(())
    }
    fn shift(&mut self, id: usize, by: u32, base: Base) {
        let mut todo = vec![id];
        while let Some(i) = todo.pop() {
            self.items[i].off += by;
            self.items[i].base = base;
            todo.extend(self.items[i].kids.iter().copied());
        }
    }

    /// The first contents of an item and all below it. `at` is where b begins.
    fn fill(&mut self, id: usize, plus: u32, at: u32, b: &mut [u8], values: bool) -> Res<()> {
        let it = self.items[id].clone();
        if it.level >= 66 && it.level != 77 {
            return Ok(());
        }
        let times = it.occurs.as_ref().map_or(1, |o| o.max);
        let from = (it.off + plus - at) as usize;
        let size = it.size as usize;
        if times == 0 {
            return Ok(());
        }
        if times > 1 {
            // One, and copies of it
            let mut one = it.clone();
            one.occurs = None;
            let saved = std::mem::replace(&mut self.items[id], one);
            let r = self.fill(id, plus, at, b, values);
            self.items[id] = saved;
            r?;
            for k in 1..times as usize {
                b.copy_within(from..from + size, from + k * size);
            }
            return Ok(());
        }
        let out = &mut b[from..from + size];
        if let Some((v, _)) = it.values.first()
            && values
            && it.redefines.is_none()
        {
            if it.kids.is_empty() {
                let what = if it.name.is_empty() { "FILLER" } else { &it.name };
                check_value(&it, v).map_err(|e| format!("line {}: {what}: {e}", it.line))?;
                store_const(&it.attr, v, out, self.quote());
            } else {
                let t = Attr::text(size);
                store_const(&t, v, out, self.quote());
            }
            return Ok(());
        }
        if it.kids.is_empty() {
            default_fill(&it.attr, out);
        } else {
            for &k in &it.kids {
                if self.items[k].redefines.is_none() {
                    self.fill(k, plus, at, b, values)?;
                }
            }
        }
        Ok(())
    }
    pub fn quote(&self) -> u8 {
        b'"'
    }

    /// Names that data descriptions use can be declared later: they are looked up here.
    fn finish_data(&mut self) -> Res<()> {
        for (id, a, b) in std::mem::take(&mut self.renames) {
            let scope = self.items[id].parent;
            let f = self.find_under(&a, scope)?;
            let l = match &b {
                Some(b) => self.find_under(b, scope)?,
                None => f,
            };
            let (fi, li) = (self.items[f].clone(), self.items[l].clone());
            let it = &mut self.items[id];
            it.off = fi.off;
            it.base = fi.base;
            it.size = (li.off + li.size * li.occurs.as_ref().map_or(1, |o| o.max)).checked_sub(fi.off).filter(|n| *n > 0).ok_or("RENAMES: the last item is before the first")?;
            it.attr = if b.is_none() { fi.attr.clone() } else { Rc::new(Attr { kind: Kind::Group, ..Attr::text(it.size as usize) }) };
        }
        let mine: Vec<usize> = (0..self.items.len()).filter(|&i| self.items[i].unit == self.unit).collect();
        for &i in &mine {
            let Some(o) = self.items[i].occurs.clone() else { continue };
            let Some(dep) = &o.dep else { continue };
            let d = self.find(dep)?;
            if !self.items[d].attr.is_num() {
                return Err(format!("line {}: DEPENDING ON {} needs a number", self.items[i].line, dep.0));
            }
            let dep = self.mk_ref(d, vec![], None)?;
            // Every group that ends with this table changes its size with it
            let end = self.items[i].off + self.items[i].size * o.max;
            let mut at = self.items[i].parent;
            while let Some(g) = at {
                let it = &self.items[g];
                if it.off + it.size == end || it.occurs.is_some() {
                    let odo = Odo { dep: dep.clone(), min: o.min, max: o.max, stride: self.items[i].size, fixed: self.items[i].off - it.off };
                    if it.occurs.is_none() {
                        self.items[g].odo = Some(Rc::new(odo));
                    }
                }
                at = self.items[g].parent;
            }
        }
        // Files
        for &f in &self.u.files.clone() {
            let info = self.file_info[f].clone();
            let mut d = self.files[f].clone();
            let what = |c: &mut Self, q: &NameQ| -> Res<Ref> {
                let i = c.find(q)?;
                c.mk_ref(i, vec![], None)
            };
            if let Some(q) = &info.sel.status {
                let r = what(self, q)?;
                if r.len != 2 || !matches!(r.attr.kind, Kind::Group | Kind::Alnum | Kind::Num) || r.attr.scale != 0 {
                    return Err(format!("line {}: the FILE STATUS of {} needs two characters", info.sel.line, d.name));
                }
                d.status = Some(r);
            }
            if let Some(q) = &info.sel.key {
                d.key = Some(what(self, q)?);
            }
            if d.org == Org::Idx {
                let Some(k) = &d.key else { return Err(format!("line {}: {} has no RECORD KEY", info.sel.line, d.name)) };
                if self.items[k.item].file != Some(f) {
                    return Err(format!("line {}: the RECORD KEY of {} isn't in its record", info.sel.line, d.name));
                }
            }
            if d.org == Org::Rel && d.key.is_none() && d.access != Access::Seq {
                return Err(format!("line {}: {} has no RELATIVE KEY", info.sel.line, d.name));
            }
            if d.key.is_some() && (d.org == Org::Idx) != info.sel.record_key || matches!(d.org, Org::Seq | Org::Line) && (d.key.is_some() || !info.sel.alts.is_empty() || d.access != Access::Seq) {
                return Err(format!("line {}: the keys or the ACCESS of {} don't fit its ORGANIZATION", info.sel.line, d.name));
            }
            if d.org == Org::Rel
                && let Some(k) = &d.key
            {
                if !k.attr.is_num() || k.attr.signed || k.attr.scale != 0 {
                    return Err(format!("line {}: the RELATIVE KEY of {} isn't a whole number without a sign", info.sel.line, d.name));
                }
                if self.items[k.item].file == Some(f) {
                    return Err(format!("line {}: the RELATIVE KEY of {} is in its own record", info.sel.line, d.name));
                }
            }
            for (q, dup) in &info.sel.alts {
                let k = what(self, q)?;
                if self.items[k.item].file != Some(f) {
                    return Err(format!("line {}: an ALTERNATE KEY of {} isn't in its record", info.sel.line, d.name));
                }
                d.alts.push((k, *dup));
            }
            if let Some(q) = &info.varying {
                d.varying = Some(what(self, q)?);
            }
            if let Some(((body, foot, top, bottom), counter)) = &info.linage {
                let mut op = |x: &LinOp| -> Res<Opnd> {
                    Ok(match x {
                        LinOp::Int(n) => crate::parse::int_lit(*n as i128),
                        LinOp::Name(q) => Opnd::Ref(what(self, q)?),
                    })
                };
                let (body, footing, top, bottom) = (op(body)?, foot.as_ref().map(&mut op).transpose()?, top.as_ref().map(&mut op).transpose()?, bottom.as_ref().map(&mut op).transpose()?);
                d.linage = Some(Linage { body, footing, top, bottom, counter: self.mk_ref(*counter, vec![], None)? });
            }
            d.assign = match &info.sel.assign {
                Some((s, true)) => Some(Opnd::Lit(Rc::new(Attr::text(s.len())), s.as_bytes().into())),
                Some((w, false)) => match self.find(&NameQ(w.clone(), vec![])) {
                    Ok(i) if self.items[i].level != 88 => match self.items[i].constant.clone() {
                        Some(c) => Some(c),
                        None => Some(Opnd::Ref(self.mk_ref(i, vec![], None)?)),
                    },
                    _ => {
                        let w = w.rsplit('-').next().filter(|_| w.starts_with("S-") || w.starts_with("AS-")).unwrap_or(w);
                        Some(Opnd::Lit(Rc::new(Attr::text(w.len())), w.as_bytes().into()))
                    }
                },
                None => None,
            };
            self.files[f] = d;
        }
        self.finish_reports()
    }
}

#[derive(Clone, Debug, Default)]
pub struct Select {
    pub optional: bool,
    pub assign: Option<(String, bool)>, // a literal?
    pub device: bool,
    pub print: bool,
    pub term: bool,
    pub org: Option<Org>,
    pub access: Option<Access>,
    pub accessed: bool,
    pub status: Option<NameQ>,
    pub key: Option<NameQ>,
    pub record_key: bool,
    pub alts: Vec<(NameQ, bool)>,
    pub line: u32,
}
#[derive(Clone, Debug)]
pub enum LinOp {
    Int(u32),
    Name(NameQ),
}
type LinageSpec = (LinOp, Option<LinOp>, Option<LinOp>, Option<LinOp>);
#[derive(Clone, Debug)]
pub struct FileInfo {
    pub sel: Select,
    pub varying: Option<NameQ>,
    pub linage: Option<(LinageSpec, usize)>,
    pub reports: Vec<String>,
}

pub fn is_device(w: &str) -> bool {
    matches!(w, "CONSOLE" | "SYSIN" | "SYSIPT" | "SYSOUT" | "SYSLIST" | "SYSLST" | "SYSERR" | "PRINTER" | "C01" | "C02" | "C03" | "FORMFEED" | "TOP" | "ENVIRONMENT-NAME" | "ENVIRONMENT-VALUE" | "ARGUMENT-NUMBER" | "ARGUMENT-VALUE" | "COMMAND-LINE" | "CSP")
}

fn check_value(it: &Item, v: &Opnd) -> Result<(), String> {
    let num = it.attr.is_num();
    match v {
        // Too long a VALUE is only cut, as in GnuCOBOL, which warns
        Opnd::Lit(a, b) if num && a.is_num() && !it.attr.is_float() => {
            let d = crate::field::decode(a, b);
            if d.is_neg() && !it.attr.signed {
                return Err("a negative VALUE without a sign in the picture".into());
            }
            if it.attr.kind == Kind::Native {
                let mut out = vec![0; it.attr.size];
                let wide = it.attr.digits.max(0) as u32;
                if !encode(&it.attr, &d, Round::Trunc, true, &mut out) || it.pic.is_some() && d.rescale(it.attr.scale, Round::Trunc).0.abs().cmp(&crate::num::Int::pow10(wide)) != std::cmp::Ordering::Less {
                    return Err("its VALUE is too large".into());
                }
            }
            Ok(())
        }
        Opnd::Fig(Fig::Space) if num => Err("its VALUE has to be a number".into()),
        _ => Ok(()),
    }
}

pub fn default_fill(a: &Attr, out: &mut [u8]) {
    match a.kind {
        Kind::Num | Kind::Packed | Kind::Bin | Kind::Native | Kind::F32 | Kind::F64 | Kind::Pointer => {
            encode(a, &Dec::int(0), Round::Trunc, false, out);
        }
        Kind::Index => {
            encode(a, &Dec::int(1), Round::Trunc, false, out);
        }
        Kind::NumEd => out.copy_from_slice(&a.pic.as_ref().unwrap().edit(&Dec::int(0), a.bwz)),
        _ => out.fill(b' '),
    }
}

pub fn fig_byte(f: Fig, quote: u8) -> u8 {
    match f {
        Fig::Zero => b'0',
        Fig::Space => b' ',
        Fig::High => 255,
        Fig::Low | Fig::Null => 0,
        Fig::Quote => quote,
    }
}

/// A literal into a field, as MOVE does it; VALUE of an edited field is taken as it stands.
pub fn store_const(a: &Attr, v: &Opnd, out: &mut [u8], quote: u8) {
    match v {
        Opnd::Lit(la, b) => {
            if matches!(a.kind, Kind::NumEd | Kind::AlnumEd | Kind::Num) && !la.is_num() {
                put_text(b, false, out)
            } else {
                mov(la, b, a, out)
            }
        }
        Opnd::Fig(Fig::Zero) if a.is_num() || a.kind == Kind::Pointer => {
            encode(a, &Dec::int(0), Round::Trunc, false, out);
        }
        Opnd::Fig(f) => out.fill(fig_byte(*f, quote)),
        Opnd::All(b) => {
            for (i, o) in out.iter_mut().enumerate() {
                *o = b[i % b.len()];
            }
        }
        _ => {}
    }
}

pub fn const_value(e: &Expr) -> Option<Dec> {
    Some(match e {
        Expr::Num(d) => d.clone(),
        Expr::O(Opnd::Lit(a, b)) if a.is_num() => crate::field::decode(a, b),
        Expr::O(Opnd::Fig(Fig::Zero)) => Dec::int(0),
        Expr::Neg(a) => const_value(a)?.neg(),
        Expr::Bin(op, a, b) => {
            let (a, b) = (const_value(a)?, const_value(b)?);
            match op {
                b'+' => a.add(&b),
                b'-' => a.sub(&b),
                b'*' => a.mul(&b),
                b'/' if !b.is_zero() => a.div(&b),
                b'^' => crate::num::fun::pow(&a, &b)?,
                _ => return None,
            }
        }
        _ => return None,
    })
}

fn ebcdic() -> [u8; 256] {
    // The place of each ASCII character in EBCDIC (code page 37), for comparisons.
    let rows: [(u8, &str); 16] = [
        (0x40, " "),
        (0x4b, ".<(+|"),
        (0x50, "&"),
        (0x5a, "!$*);^"),
        (0x60, "-/"),
        (0x6b, ",%_>?"),
        (0x79, "`:#@'=\""),
        (0x81, "abcdefghi"),
        (0x91, "jklmnopqr"),
        (0xa1, "~stuvwxyz"),
        (0xc0, "{ABCDEFGHI"),
        (0xd0, "}JKLMNOPQR"),
        (0xe0, "\\"),
        (0xe2, "STUVWXYZ"),
        (0xf0, "0123456789"),
        (0xad, "["),
    ];
    let mut t = [0u8; 256];
    for i in 0..256 {
        t[i] = if i < 32 { i as u8 } else { 255 };
    }
    for (at, s) in rows {
        for (k, c) in s.bytes().enumerate() {
            t[c as usize] = at + k as u8;
        }
    }
    t[b']' as usize] = 0xbd;
    t
}

// SPDX-License-Identifier: MIT
//! What the compiler makes and the machine runs.
use crate::field::Attr;
use crate::num::{Dec, Round};
use std::rc::Rc;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Base {
    Abs,
    Link(u32),
    Local,
}
#[derive(Clone, Debug)]
pub struct Sub {
    pub idx: Expr,
    pub stride: u32,
}
/// The length of an item that ends in a table of changing size.
#[derive(Clone, Debug)]
pub struct Odo {
    pub dep: Ref,
    pub min: u32,
    pub max: u32,
    pub stride: u32,
    pub fixed: u32,
}
#[derive(Clone, Debug)]
pub struct Ref {
    pub base: Base,
    pub off: u32,
    pub len: u32,
    pub subs: Vec<Sub>,
    pub odo: Option<Rc<Odo>>,
    pub attr: Rc<Attr>,
    pub refmod: Option<Box<(Expr, Option<Expr>)>>,
    pub item: usize,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Fig {
    Zero,
    Space,
    High,
    Low,
    Quote,
    Null,
}
#[derive(Clone, Debug)]
pub enum Opnd {
    Ref(Ref),
    /// A literal: its description and bytes
    Lit(Rc<Attr>, Rc<[u8]>),
    Fig(Fig),
    All(Rc<[u8]>),
    Func(Rc<Func>),
    Addr(Ref),
    /// The length of an item, as LENGTH OF or FUNCTION LENGTH
    /// The length, and whether it is a signed number: LENGTH OF is, the function isn't
    Len(Ref, bool),
    Temp(usize),
}
#[derive(Clone, Debug)]
pub struct Func {
    pub name: &'static str,
    pub args: Vec<Expr>,
    pub opt: u8,
    pub refmod: Option<Box<(Expr, Option<Expr>)>>,
    pub user: Option<String>,
}
#[derive(Clone, Debug)]
pub enum Expr {
    O(Opnd),
    Num(Dec),
    Neg(Box<Expr>),
    Bin(u8, Box<Expr>, Box<Expr>),
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Rel {
    Eq,
    Ne,
    Lt,
    Le,
    Gt,
    Ge,
}
#[derive(Clone, Debug)]
pub enum Class {
    Numeric,
    Alphabetic,
    Lower,
    Upper,
    User(Rc<[bool; 256]>),
}
#[derive(Clone, Debug)]
pub enum Cond {
    Cmp(Rel, Expr, Expr),
    Is(Expr, Class),
    Sign(Expr, Rel),
    Names(Ref, Rc<Vec<(Opnd, Option<Opnd>)>>),
    Switch(usize, bool),
    Not(Box<Cond>),
    And(Box<Cond>, Box<Cond>),
    Or(Box<Cond>, Box<Cond>),
    Const(bool),
    Omitted(u32),
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum To {
    Set,
    Add,
    Sub,
    Mul,
    Div,
}
#[derive(Clone, Debug)]
pub enum Plan {
    Put(u32, Rc<Attr>, Opnd),
    /// Offset, times, stride, and what to do for the first one; the others are copies of it
    Loop(u32, u32, u32, Vec<Plan>),
}
#[derive(Clone, Debug)]
pub struct Tally {
    pub count: Ref,
    pub kind: u8, // C characters, A all, L leading, T trailing
    pub what: Option<Opnd>,
    pub before: Option<Opnd>,
    pub after: Option<Opnd>,
}
#[derive(Clone, Debug)]
pub struct Repl {
    pub kind: u8, // C, A, L, F first, T
    pub what: Option<Opnd>,
    pub by: Opnd,
    pub before: Option<Opnd>,
    pub after: Option<Opnd>,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Pass {
    Ref,
    Content,
    Value,
}
#[derive(Clone, Debug)]
pub struct Arg {
    pub pass: Pass,
    pub what: Option<Opnd>,
}
#[derive(Clone, Debug)]
pub struct Into {
    pub to: Ref,
    pub delim: Option<Ref>,
    pub count: Option<Ref>,
}
#[derive(Clone, Debug)]
pub struct SortKey {
    pub asc: bool,
    pub off: u32,
    pub attr: Rc<Attr>,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Mode {
    Input,
    Output,
    IO,
    Extend,
}
#[derive(Clone, Debug)]
pub enum Advance {
    Lines(Opnd),
    Page,
}
#[derive(Clone, Debug)]
pub enum Now {
    Date,
    Date8,
    Day,
    Day8,
    Time,
    Weekday,
    Args,
    ArgCount,
    Env(Opnd),
    Nothing,
}

#[derive(Clone, Debug)]
pub enum Op {
    Move(Opnd, Vec<Ref>),
    Arith { e: Expr, to: Vec<(Ref, Round, To)>, strict: bool },
    DivRem { a: Expr, b: Expr, q: (Ref, Round), r: Ref, strict: bool },
    SetIdx(Ref, i8, Expr), // 0 to, 1 up, -1 down
    SetAddr(Ref, u32, bool),
    SetPtr(Vec<Ref>, Opnd),
    SetSwitch(usize, bool),
    Init(Ref, Rc<Vec<Plan>>),
    Jump(usize),
    IfNot(Cond, usize),
    If(Cond, usize),
    /// Jump if the last statement ended with this: 0 well, 1 exception (size error, at end, invalid key, overflow)
    IfExc(u8, usize),
    IfEop(bool, usize),
    Perform(usize, usize),
    End(usize),
    Goto(usize),
    GotoDep(Vec<usize>, Expr),
    GotoAlter(usize),
    Alter(usize, usize),
    TempSet(usize, Expr),
    TempDec(usize, usize),
    Display { what: Vec<Opnd>, newline: bool, err: bool },
    Accept(Ref),
    AcceptNow(Ref, Now),
    SetEnv(Opnd, bool),
    Str { from: Vec<(Opnd, Option<Opnd>)>, to: Ref, ptr: Option<Ref> },
    Unstr { from: Opnd, delims: Vec<(Opnd, bool)>, into: Vec<Into>, ptr: Option<Ref>, tally: Option<Ref> },
    Tallying(Opnd, Vec<Tally>),
    Replacing(Ref, Vec<Repl>),
    Converting(Ref, Opnd, Opnd, Option<Opnd>, Option<Opnd>),
    SearchAll { idx: Ref, count: Expr, keys: Vec<(Expr, Expr, bool)>, more: Option<Cond> },
    Call { name: Opnd, args: Vec<Arg>, ret: Option<Ref>, handled: bool },
    Cancel(Opnd),
    ExitProgram,
    Goback,
    Stop(Option<Expr>),
    StopText(Opnd),
    Open(Mode, usize),
    Close(usize, bool),
    Read { file: usize, next: i8, into: Option<Ref>, key: Option<usize> },
    Write { file: usize, rec: Ref, from: Option<Opnd>, adv: Option<(bool, Advance)> },
    Rewrite { file: usize, rec: Ref, from: Option<Opnd> },
    Delete(usize),
    DeleteFile(usize),
    Start { file: usize, rel: Rel, key: Option<(usize, u32)>, first: i8 },
    /// After an input or output statement: did the program take care of what went wrong?
    IoCheck { file: usize, handled: bool },
    SortStart { file: usize, keys: Vec<SortKey>, order: Option<Rc<[u8; 256]>> },
    SortUse(usize, usize),
    SortRun(usize),
    SortGive(usize, usize),
    SortEnd(usize),
    MergeUse(usize, Vec<usize>),
    Release { file: usize, rec: Ref, from: Option<Opnd> },
    Return { file: usize, into: Option<Ref> },
    SortTable { base: Ref, count: Expr, stride: u32, keys: Vec<SortKey>, order: Option<Rc<[u8; 256]>> },
    Initiate(usize),
    Generate(usize, Option<usize>),
    Terminate(usize),
    Suppress,
    /// The end of a USE BEFORE REPORTING section
    Nop,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Org {
    Seq,
    Line,
    Rel,
    Idx,
    Sort,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Access {
    Seq,
    Random,
    Dynamic,
}
#[derive(Clone, Debug)]
pub struct Linage {
    pub body: Opnd,
    pub footing: Option<Opnd>,
    pub top: Option<Opnd>,
    pub bottom: Option<Opnd>,
    pub counter: Ref,
}
#[derive(Clone, Debug)]
pub struct FileDef {
    pub name: String,
    pub org: Org,
    pub access: Access,
    pub assign: Option<Opnd>,
    pub optional: bool,
    pub sort: bool, // an SD
    pub print: bool,
    pub term: bool, // the terminal
    pub status: Option<Ref>,
    pub key: Option<Ref>,
    pub alts: Vec<(Ref, bool)>,
    pub rec: Ref,
    pub max: u32,
    pub min: u32,
    pub varying: Option<Ref>,
    pub linage: Option<Linage>,
    pub global: bool,
    pub report: bool,
    pub records: Vec<usize>,
    pub uses: Option<usize>, // the section that handles its errors
}
#[derive(Clone, Debug)]
pub struct Proc {
    pub name: String,
    pub section: Option<usize>,
    pub start: usize,
    pub is_section: bool,
}
#[derive(Clone, Debug, Default)]
pub struct Unit {
    pub name: String,
    pub ops: Vec<Op>,
    pub lines: Vec<u32>,
    pub procs: Vec<Proc>,
    pub params: Vec<(u32, Pass, u32, Option<u32>)>, // link slot, how, size, where the length goes for ANY LENGTH
    pub broken: Option<String>, // why it can't run
    pub returning: Option<Ref>,
    pub init: Vec<(u32, Rc<[u8]>)>,
    pub local: Vec<u8>,
    pub initial: bool,
    pub temps: usize,
    pub parent: Option<usize>,
    pub common: bool,
    pub uses: [Option<usize>; 4], // by open mode
    pub collate: Option<Rc<[u8; 256]>>,
    pub files: Vec<usize>,
    pub is_function: bool,
    pub begin: usize,
    pub alters: Vec<(usize, usize)>,
}

// ---------------------------------------------------------------- reports

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Line {
    None,
    At(i32, bool), // and on the next page?
    Plus(i32),
    NextPage,
}
#[derive(Clone, Debug)]
pub enum Source {
    Value(Opnd),
    Expr(Expr, Round),
    Sum(usize),
}
#[derive(Clone, Debug)]
pub struct Column {
    pub col: i32, // 0: not printed
    pub plus: bool,
    pub attr: Rc<Attr>,
    pub source: Source,
    pub indicate: bool,
    pub present: Option<Cond>,
}
#[derive(Clone, Debug)]
pub struct PrintLine {
    pub line: Line,
    pub cols: Vec<Column>,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum GroupKind {
    ReportHeading,
    PageHeading,
    ControlHeading(usize),
    Detail,
    ControlFooting(usize),
    PageFooting,
    ReportFooting,
}
#[derive(Clone, Debug)]
pub struct Group {
    pub name: String,
    pub kind: GroupKind,
    pub lines: Vec<PrintLine>,
    pub next: Line,
    pub before: Option<usize>, // USE BEFORE REPORTING
}
/// A SUM: what is added when, and when it goes back to zero.
#[derive(Clone, Debug)]
pub struct SumDef {
    pub what: Vec<Expr>,
    pub sums: Vec<usize>, // other counters rolled forward
    pub upon: Vec<usize>,
    pub group: usize,
    pub reset: Option<usize>, // the control level at which it is reset
    pub store: Ref,
}
#[derive(Clone, Debug)]
pub struct Report {
    pub name: String,
    pub file: usize,
    pub controls: Vec<Ref>,
    pub final_: bool,
    pub page: i32, // 0: no page limit
    pub heading: i32,
    pub first: i32,
    pub last: i32,
    pub footing: i32,
    pub width: usize,
    pub groups: Vec<Group>,
    pub sums: Vec<SumDef>,
    pub page_counter: Ref,
    pub line_counter: Ref,
}

#[derive(Clone, Debug, Default)]
pub struct Program {
    pub units: Vec<Rc<Unit>>,
    pub files: Vec<Rc<FileDef>>,
    pub reports: Vec<Rc<Report>>,
    pub mem: u32,
    pub links: u32,
    pub main: usize,
}

// SPDX-License-Identifier: MIT
//! A COBOL compiler and the machine that runs what it makes. It asks a `Host` for everything outside: files, the terminal, the time.
pub mod data;
pub mod dates;
pub mod field;
pub mod files;
pub mod func;
pub mod ir;
pub mod lex;
pub mod num;
pub mod parse;
pub mod pre;
pub mod rep;
pub mod routines;
pub mod stmt;
pub mod vm;
pub mod vmrep;

use std::rc::Rc;

#[derive(Clone, Copy, Debug)]
pub struct Time {
    pub year: i32,
    pub month: u32,
    pub day: u32,
    pub hour: u32,
    pub minute: u32,
    pub second: u32,
    pub hundredths: u32,
    pub offset: i32, // minutes east of Greenwich
}
pub trait Host {
    fn read(&mut self, name: &str) -> Option<Vec<u8>>;
    /// False if the file can't be written there
    fn write(&mut self, name: &str, data: &[u8]) -> bool;
    fn remove(&mut self, name: &str) -> bool;
    fn out(&mut self, data: &[u8]);
    fn err(&mut self, data: &[u8]);
    /// The next line of standard input, without its end
    fn line(&mut self) -> Option<Vec<u8>>;
    fn now(&mut self) -> Time;
    fn args(&mut self) -> Vec<String> {
        vec![]
    }
    fn env(&mut self, _name: &str) -> Option<String> {
        None
    }
    fn set_env(&mut self, _name: &str, _value: &str) {}
    /// CALL "SYSTEM": runs a command and gives its exit status, where the host has a shell
    fn system(&mut self, _command: &str) -> Option<i32> {
        None
    }
    fn trace(&mut self, _what: &str) {}
}

/// Why a statement didn't come to its end.
#[derive(Debug)]
pub enum Stop {
    /// STOP RUN, with the exit status
    Run(i32),
    Error(String),
    /// Division by zero and its like, which ON SIZE ERROR catches
    Size,
}

pub fn compile(host: &mut dyn Host, source: &[u8]) -> Result<ir::Program, String> {
    let words = pre::read(host, source)?;
    let comma = words.windows(3).any(|w| w[0].t.eq_ignore_ascii_case("DECIMAL-POINT") && (w[1].t.eq_ignore_ascii_case("COMMA") || w[2].t.eq_ignore_ascii_case("COMMA")));
    let toks = lex::lex(&words, comma)?;
    parse::Compiler::new(&toks, comma).compile()
}

/// Compiles nothing twice: runs a program and answers with its exit status. What went wrong goes to `err`.
pub fn run(host: &mut dyn Host, p: ir::Program) -> i32 {
    let mut vm = vm::Vm::new(Rc::new(p), host);
    let r = vm.main();
    let at = vm.line();
    vm.finish();
    match r {
        Ok(c) => c,
        Err(Stop::Run(c)) => c,
        Err(Stop::Size) => 1,
        Err(Stop::Error(e)) => {
            let place = at.map_or(String::new(), |(u, l)| format!("{u}, line {l}: "));
            host.err(format!("cob: {place}{e}\n").as_bytes());
            1
        }
    }
}

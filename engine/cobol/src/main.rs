// SPDX-License-Identifier: MIT
//! cob run PROG.COB, cob check PROG.COB, cob test FOLDER
use cobol::{Host, Time};
use std::collections::BTreeMap;
use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};

struct Disk {
    out: std::io::BufWriter<std::io::Stdout>,
    args: Vec<String>,
}
impl Host for Disk {
    fn read(&mut self, name: &str) -> Option<Vec<u8>> {
        std::fs::read(name).ok()
    }
    fn system(&mut self, command: &str) -> Option<i32> {
        use std::io::Write;
        use std::os::unix::process::ExitStatusExt;
        self.out.flush().ok();
        std::process::Command::new("sh").arg("-c").arg(command).status().ok().map(|s| s.into_raw())
    }
    fn write(&mut self, name: &str, data: &[u8]) -> bool {
        std::fs::write(name, data).is_ok()
    }
    fn remove(&mut self, name: &str) -> bool {
        std::fs::remove_file(name).is_ok()
    }
    fn out(&mut self, data: &[u8]) {
        let _ = self.out.write_all(data);
    }
    fn err(&mut self, data: &[u8]) {
        let _ = self.out.flush();
        let _ = std::io::stderr().write_all(data);
    }
    fn line(&mut self) -> Option<Vec<u8>> {
        let _ = self.out.flush();
        let mut l = vec![];
        std::io::stdin().lock().read_until(b'\n', &mut l).ok().filter(|n| *n > 0)?;
        while matches!(l.last(), Some(b'\n' | b'\r')) {
            l.pop();
        }
        Some(l)
    }
    fn now(&mut self) -> Time {
        clock()
    }
    fn args(&mut self) -> Vec<String> {
        self.args.clone()
    }
    fn env(&mut self, name: &str) -> Option<String> {
        std::env::var(name).ok()
    }
}
fn clock() -> Time {
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap();
    let s = t.as_secs() as i64;
    let (year, month, day) = cobol::func::date_of(s / 86400 + 134_775);
    Time { year, month, day, hour: (s / 3600 % 24) as u32, minute: (s / 60 % 60) as u32, second: (s % 60) as u32, hundredths: t.subsec_millis() / 10, offset: 0 }
}

/// A folder in memory, for the tests.
struct Mem {
    files: BTreeMap<String, Vec<u8>>,
    out: Vec<u8>,
    err: Vec<u8>,
    input: Vec<Vec<u8>>,
    until: std::time::Instant,
}
impl Host for Mem {
    fn read(&mut self, name: &str) -> Option<Vec<u8>> {
        self.files.get(name).cloned()
    }
    fn write(&mut self, name: &str, data: &[u8]) -> bool {
        // A case has no folders
        if name.contains('/') && !name.starts_with("./") {
            return false;
        }
        self.files.insert(name.into(), data.to_vec());
        true
    }
    fn remove(&mut self, name: &str) -> bool {
        self.files.remove(name).is_some()
    }
    fn out(&mut self, data: &[u8]) {
        self.out.extend_from_slice(data);
        if self.out.len() > 10_000_000 || std::time::Instant::now() > self.until {
            panic!("too much output, or too long");
        }
    }
    fn err(&mut self, data: &[u8]) {
        self.err.extend_from_slice(data);
    }
    fn line(&mut self) -> Option<Vec<u8>> {
        if self.input.is_empty() { None } else { Some(self.input.remove(0)) }
    }
    fn now(&mut self) -> Time {
        clock()
    }
}

struct Outcome {
    status: String,
    out: Vec<u8>,
    err: String,
    files: BTreeMap<String, Vec<u8>>,
}

fn run_case(dir: &Path) -> Outcome {
    let mut files = BTreeMap::new();
    let mut input = vec![];
    for e in std::fs::read_dir(dir).unwrap().flatten() {
        let n = e.file_name().into_string().unwrap();
        if e.path().is_file() && n != "about" {
            let b = std::fs::read(e.path()).unwrap();
            if n == "stdin" {
                input = b.split(|c| *c == b'\n').map(|l| l.to_vec()).collect();
                if b.ends_with(b"\n") || b.is_empty() {
                    input.pop();
                }
            } else {
                files.insert(n, b);
            }
        }
    }
    let src = files["prog.cob"].clone();
    let given = files.clone();
    let mut h = Mem { files, out: vec![], err: vec![], input, until: std::time::Instant::now() + std::time::Duration::from_secs(20) };
    let status = match cobol::compile(&mut h, &src) {
        Err(e) => {
            h.err.extend(e.bytes());
            "refused".to_string()
        }
        Ok(p) => (cobol::run(&mut h, p) & 255).to_string(),
    };
    let files = h.files.into_iter().filter(|(n, b)| given.get(n) != Some(b)).collect();
    Outcome { status, out: h.out, err: String::from_utf8_lossy(&h.err).into(), files }
}
/// Indexed, relative and sort files: every COBOL has a format of its own.
fn not_compared(n: &str) -> bool {
    let l = n.to_ascii_lowercase();
    let l = l.trim_end_matches(|c: char| c.is_ascii_digit()).trim_end_matches('.');
    [".idx", ".rel", ".srt"].iter().any(|e| l.ends_with(e))
}

fn test(dir: &str, names: &[String], quiet: bool) -> bool {
    let mut cases: Vec<PathBuf> = std::fs::read_dir(dir).unwrap().flatten().map(|e| e.path()).filter(|p| p.join("prog.cob").exists() && p.join("expect").exists()).collect();
    cases.sort();
    if !names.is_empty() {
        cases.retain(|c| names.iter().any(|n| c.file_name().unwrap().to_str().unwrap().starts_with(n.as_str())));
    }
    std::panic::set_hook(Box::new(|_| {}));
    let mut by: BTreeMap<String, (u32, u32)> = BTreeMap::new();
    let mut all = (0, 0);
    let n = std::thread::available_parallelism().map_or(1, |n| n.get());
    let results: Vec<(usize, Result<(), String>)> = std::thread::scope(|s| {
        let hs: Vec<_> = (0..n)
            .map(|k| {
                let cases = &cases;
                std::thread::Builder::new()
                    .stack_size(64 << 20)
                    .spawn_scoped(s, move || {
                        cases
                            .iter()
                            .enumerate()
                            .skip(k)
                            .step_by(n)
                            .map(|(i, c)| {
                                let r = std::panic::catch_unwind(|| judge(c)).unwrap_or_else(|p| Err(format!("crashed: {}", p.downcast_ref::<String>().cloned().or(p.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default())));
                                (i, r)
                            })
                            .collect::<Vec<_>>()
                    })
                    .unwrap()
            })
            .collect();
        hs.into_iter().flat_map(|h| h.join().unwrap()).collect()
    });
    let mut results = results;
    results.sort_by_key(|r| r.0);
    for (i, r) in results {
        let name = cases[i].file_name().unwrap().to_str().unwrap().to_string();
        let area = name.split('-').next().unwrap().to_string();
        let e = by.entry(area).or_default();
        e.1 += 1;
        all.1 += 1;
        match r {
            Ok(()) => {
                e.0 += 1;
                all.0 += 1;
            }
            Err(why) if !quiet => println!("--- {name}: {why}"),
            Err(_) => {}
        }
    }
    for (a, (x, y)) in by {
        println!("{a:4} {x} of {y}");
    }
    println!("all  {} of {}", all.0, all.1);
    all.0 == all.1
}
fn judge(c: &Path) -> Result<(), String> {
    let got = run_case(c);
    let e = c.join("expect");
    let want = std::fs::read_to_string(e.join("status")).unwrap().trim().to_string();
    let first = |a: &[u8], b: &[u8]| {
        let (a, b): (Vec<&[u8]>, Vec<&[u8]>) = (a.split(|c| *c == b'\n').collect(), b.split(|c| *c == b'\n').collect());
        let k = (0..a.len().max(b.len())).find(|&k| a.get(k) != b.get(k)).unwrap_or(0);
        let show = |x: Option<&&[u8]>| x.map_or("nothing".into(), |l| format!("[{}]", l.escape_ascii()));
        format!("line {}\n    want {}\n    got  {}", k + 1, show(b.get(k)), show(a.get(k)))
    };
    if got.status != want && (got.status == "refused" || want == "refused") {
        return Err(format!("status {} and not {want}. {}", got.status, got.err.trim()));
    }
    let out = std::fs::read(e.join("stdout")).unwrap();
    if got.out != out {
        return Err(format!("output, {} {}", first(&got.out, &out), got.err.trim()));
    }
    if got.status != want {
        return Err(format!("status {} and not {want}. {}", got.status, got.err.trim()));
    }
    let mut files: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    if let Ok(d) = std::fs::read_dir(e.join("files")) {
        for f in d.flatten() {
            files.insert(f.file_name().into_string().unwrap(), std::fs::read(f.path()).unwrap());
        }
    }
    let mut have = got.files;
    have.retain(|n, _| !not_compared(n));
    for (n, b) in &files {
        match have.get(n) {
            None => return Err(format!("the file {n} is missing or didn't change")),
            Some(x) if x != b => return Err(format!("file {n}, {}", first(x, b))),
            _ => {}
        }
    }
    if let Some(n) = have.keys().find(|n| !files.contains_key(*n)) {
        return Err(format!("a file too many: {n}"));
    }
    Ok(())
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let code = match args.first().map(|s| s.as_str()) {
        Some("run" | "check") if args.len() > 1 => {
            let src = match std::fs::read(&args[1]) {
                Ok(s) => s,
                Err(e) => {
                    eprintln!("cob: {}: {e}", args[1]);
                    std::process::exit(2);
                }
            };
            let run = args[0] == "run";
            // Deep expressions and calls need more than the usual stack
            std::thread::Builder::new()
                .stack_size(256 << 20)
                .spawn(move || {
                    let mut h = Disk { out: std::io::BufWriter::new(std::io::stdout()), args: args[2..].to_vec() };
                    let c = match cobol::compile(&mut h, &src) {
                        Err(e) => {
                            eprintln!("{}: {e}", args[1]);
                            2
                        }
                        Ok(p) if run => cobol::run(&mut h, p),
                        Ok(_) => 0,
                    };
                    let _ = h.out.flush();
                    c
                })
                .unwrap()
                .join()
                .unwrap_or(3)
        }
        Some("test") if args.len() > 1 => {
            let quiet = args.iter().any(|a| a == "--quiet");
            let names: Vec<String> = args[2..].iter().filter(|a| !a.starts_with("--")).cloned().collect();
            !test(&args[1], &names, quiet) as i32
        }
        _ => {
            eprintln!("cob run PROGRAM.COB [ARGUMENTS]\ncob check PROGRAM.COB\ncob test FOLDER [NAMES] [--quiet]");
            2
        }
    };
    std::process::exit(code);
}

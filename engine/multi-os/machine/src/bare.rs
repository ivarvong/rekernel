// SPDX-License-Identifier: MIT
//! For fuzz/fuzz.py: loads a bare program and its input, runs it, and prints the memory at 0x58000000.
use std::io::Write;
fn main() {
    let a: Vec<String> = std::env::args().collect(); let f = |i: usize| std::fs::read(&a[i]).unwrap();
    let mut m = wholemachine::machine(512 << 20, &f(1), &[], vec![], &[], &[], 1); let d = f(2); m.ram[0x1000_0000..0x1000_0000 + d.len()].copy_from_slice(&d); m.fpcr = 0; m.plain = std::env::var("PLAIN").is_ok();
    m.run(u64::MAX / 2); if m.stop.as_deref() != Some("power off") { eprintln!("{:?} pc {:x} esr {:x} far {:x}", m.stop, m.pc, m.sys.esr, m.sys.far); std::process::exit(1); }
    std::io::stdout().write_all(&m.ram[0x1800_0000..0x1800_0000 + a[3].parse::<usize>().unwrap()]).unwrap();
}

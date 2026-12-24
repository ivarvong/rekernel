// SPDX-License-Identifier: MIT
//! The same machine as a native program, for finding faults quickly.
//!   native kernel dtb disk seed seconds [jump_every jump_max]
//! RAM=MiB, INITRD=file for Linux's initramfs (just below the device tree, as linux/dtb.sh says it), PLAIN=1 for the plain loop, ENV="name=value name=value" for FreeBSD's kernel environment, MD=FILE for its /dev/md0, OUT=FILE keeps the disk at the end, TYPE=text for the console once it shows WAIT.
use std::io::Write;
fn main() {
    let a: Vec<String> = std::env::args().collect(); let f = |i: usize| std::fs::read(&a[i]).unwrap_or_default();
    let var = |k: &str| std::env::var(k).unwrap_or_default(); let env: Vec<u8> = var("ENV").split_whitespace().flat_map(|v| [v.as_bytes(), &[0]].concat()).chain(if var("CMD").is_empty() { vec![] } else { [b"rekernel.run=", var("CMD").as_bytes(), &[0]].concat() }).chain([0]).collect();
    let mut m = wholemachine::machine(var("RAM").parse::<usize>().unwrap_or(128) << 20, &f(1), &f(2), f(3), &env, &std::fs::read(var("MD")).unwrap_or_default(), a[4].parse().unwrap());
    if !var("INITRD").is_empty() { let d = std::fs::read(var("INITRD")).unwrap(); let at = (m.ram.len() - 0x20_0000 - d.len()) & !4095; m.ram[at..at + d.len()].copy_from_slice(&d); }
    m.plain = !var("PLAIN").is_empty();
    let end = (a[5].parse::<f64>().unwrap() * 1e9) as u64; let mut shown = 0; let mut typed = false; let t0 = std::time::Instant::now();
    if a.len() > 7 { m.dev.interruptions(a[6].parse().unwrap(), a[7].parse().unwrap(), 0); }
    while m.vtime() < end && m.stop.is_none() { let t = m.vtime() + 10_000_000; m.run(t.min(end)); std::io::stdout().write_all(&m.dev.console[shown..]).unwrap(); std::io::stdout().flush().unwrap(); shown = m.dev.console.len();
        if !typed && !var("TYPE").is_empty() && m.dev.console.ends_with(var("WAIT").as_bytes()) { typed = true; m.dev.input.extend(var("TYPE").replace("\\n", "\n").bytes()); m.deadline = 0; } }
    eprintln!("\n[{:?} pc {:x} el {} elr {:x} esr {:x} far {:x} t {} ns, {} instructions, path {:016x}, {} jumps, {} disk requests, {:.1} M/s]", m.stop, m.pc, m.el, m.sys.elr, m.sys.esr, m.sys.far, m.vtime(), m.icount, m.branches, m.dev.jumps, m.dev.requests, m.icount as f64 / 1e6 / t0.elapsed().as_secs_f64());
    for o in &m.odd { eprintln!("undefined here: {o}"); }
    if !var("OUT").is_empty() { std::fs::write(var("OUT"), &m.dev.disk).unwrap(); }
}

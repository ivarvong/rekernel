// SPDX-License-Identifier: MIT
//! A whole arm64 computer that imports nothing: the host puts a kernel, a device tree, a disk
//! and a seed in, and calls run().
pub mod boot;
pub mod cpu;
pub mod devices;
pub mod fp;
mod simd;
pub mod watch;
use cpu::Cpu;
use devices::Devices;

/// `env` is FreeBSD's kernel environment and `md` an image for its /dev/md0, both used only with an ELF kernel.
pub fn machine(ram: usize, kernel: &[u8], dtb: &[u8], disk: Vec<u8>, env: &[u8], md: &[u8], seed: u64) -> Cpu {
    let mut c = Cpu::new(ram, Devices::new(seed, disk)); boot::load(&mut c, kernel, dtb, env, md); c
}

#[cfg(target_arch = "wasm32")]
mod exports {
    use super::*;
    static mut M: Option<Cpu> = None; static mut IN: [Vec<u8>; 5] = [vec![], vec![], vec![], vec![], vec![]]; static mut WHY: String = String::new();
    #[allow(static_mut_refs)] fn m() -> &'static mut Cpu { unsafe { M.as_mut().unwrap() } }
    #[allow(static_mut_refs)] #[no_mangle] pub extern "C" fn input_buffer(which: usize, len: usize) -> *mut u8 { unsafe { IN[which] = vec![0; len]; IN[which].as_mut_ptr() } }
    #[allow(static_mut_refs)] #[no_mangle] pub extern "C" fn boot(ram: usize, seed: u64) { unsafe { let d = std::mem::take(&mut IN[2]); M = Some(machine(ram, &IN[0], &IN[1], d, &IN[3], &IN[4], seed)); IN[0] = vec![]; IN[1] = vec![]; IN[4] = vec![]; } }
    #[no_mangle] pub extern "C" fn run(until: u64) -> u32 { m().run(until); m().stop.is_some() as u32 }
    #[no_mangle] pub extern "C" fn vtime() -> u64 { m().vtime() }
    #[no_mangle] pub extern "C" fn icount() -> u64 { m().icount }
    #[no_mangle] pub extern "C" fn path() -> u64 { m().branches }
    #[no_mangle] pub extern "C" fn console_ptr() -> *const u8 { m().dev.console.as_ptr() }
    #[no_mangle] pub extern "C" fn console_len() -> usize { m().dev.console.len() }
    #[no_mangle] pub extern "C" fn ram_ptr() -> *const u8 { m().ram.as_ptr() }
    #[no_mangle] pub extern "C" fn ram_len() -> usize { m().ram.len() }
    #[no_mangle] pub extern "C" fn type_byte(b: u32) { m().dev.input.push(b as u8); m().deadline = 0; }
    #[no_mangle] pub extern "C" fn reseed(seed: u64) { m().dev.reseed(seed); }
    #[no_mangle] pub extern "C" fn interruptions(every: u64, max: u64) { let t = m().vtime(); m().dev.interruptions(every, max, t); m().deadline = 0; }
    #[no_mangle] pub extern "C" fn jumps() -> u64 { m().dev.jumps }
    #[no_mangle] pub extern "C" fn random_reads() -> u64 { m().dev.rndrs }
    #[no_mangle] pub extern "C" fn clock_reads() -> u64 { m().reads }
    #[no_mangle] pub extern "C" fn disk_requests() -> u64 { m().dev.requests }
    /// The next `times` writes that cover this sector fail with an I/O error, and nothing of them is stored.
    #[no_mangle] pub extern "C" fn fail_writes(sector: u64, times: u32) { m().dev.fail_sector = sector; m().dev.fail_left = times; }
    #[no_mangle] pub extern "C" fn disk_ptr() -> *const u8 { m().dev.disk.as_ptr() }
    #[no_mangle] pub extern "C" fn disk_len() -> usize { m().dev.disk.len() }
    #[no_mangle] pub extern "C" fn log_len() -> usize { m().dev.log.len() }
    /// Entry i of the log of writes (1) and flushes (4): time, kind, sector, sectors, status.
    #[no_mangle] pub extern "C" fn log_at(i: usize, what: u32) -> u64 { let e = m().dev.log[i]; match what { 0 => e.0, 1 => e.1 as u64, 2 => e.2, 3 => e.3 as u64, _ => e.4 as u64 } }
    /// Watching: 0 off, 1 on. `watch_path(what, offset)` adds a step to the way from TPIDR_EL1 to the thread (0) or the process (1).
    #[no_mangle] pub extern "C" fn watch(on: u32, cap: usize) { m().watch.on = on != 0; m().watch.cap = cap; }
    #[no_mangle] pub extern "C" fn thread_pointer() -> u64 { m().sys.tpidr_el1 }
    #[no_mangle] pub extern "C" fn watch_path(what: u32, offset: i64) { let w = &mut m().watch; if what == 0 { w.thread.push(offset) } else { w.process.push(offset) } }
    #[no_mangle] pub extern "C" fn watch_arg(nr: u64, arg: u32, len: u32) { m().watch.args.entry(nr).or_default().push((arg as u8, len as u8)); }
    #[no_mangle] pub extern "C" fn events_ptr() -> *const [u64; 15] { m().watch.events.as_ptr() }
    #[no_mangle] pub extern "C" fn events_len() -> usize { m().watch.events.len() }
    #[no_mangle] pub extern "C" fn data_ptr() -> *const u8 { m().watch.data.as_ptr() }
    #[no_mangle] pub extern "C" fn data_len() -> usize { m().watch.data.len() }
    static mut PEEK: Vec<u8> = vec![];
    /// Guest memory by the current tables, into peek_ptr(). 0 if it isn't there.
    #[allow(static_mut_refs)] #[no_mangle] pub extern "C" fn peek(va: u64, n: usize) -> usize { unsafe { PEEK = m().peek(va, n).unwrap_or_default(); PEEK.len() } }
    #[allow(static_mut_refs)] #[no_mangle] pub extern "C" fn peek_ptr() -> *const u8 { unsafe { PEEK.as_ptr() } }
    static mut STACK: Vec<u64> = vec![];
    #[allow(static_mut_refs)] #[no_mangle] pub extern "C" fn sample() -> usize { unsafe { STACK = m().sample(); STACK.len() } }
    #[allow(static_mut_refs)] #[no_mangle] pub extern "C" fn sample_ptr() -> *const u64 { unsafe { STACK.as_ptr() } }
    /// Forgets the events that the host has read.
    #[no_mangle] pub extern "C" fn events_clear() { m().watch.events.clear(); m().watch.data.clear(); }
    /// 0 to 30: x0 to x30. 31: the stack pointer in use. 32: pc. 33: level. 34, 35: sp_el0, sp_el1. 36: ttbr0. 37: tpidr_el1. 38: elr. 39: vbar.
    #[no_mangle] pub extern "C" fn reg(i: usize) -> u64 { let c = m(); match i { 0..=30 => c.x[i], 31 => c.sp[if c.el == 0 { 0 } else { c.spsel }], 32 => c.pc, 33 => c.el as u64, 34 => c.sp[0], 35 => c.sp[1], 36 => c.sys.ttbr0, 37 => c.sys.tpidr_el1, 38 => c.sys.elr, _ => c.sys.vbar } }
    /// Where a virtual address is in the guest's memory, or -1. Changes nothing.
    #[no_mangle] pub extern "C" fn whereis(va: u64) -> i32 { let c = m(); c.walk(va, cpu::Acc::R, 1).ok().and_then(|pa| pa.checked_sub(cpu::RAM)).filter(|&o| (o as usize) < c.ram.len()).map_or(-1, |o| o as i32) }
    #[no_mangle] pub extern "C" fn plant(kind: u32, n: u64) { match kind { 0 => m().dev.plant_rndr = n, 1 => m().dev.plant_disk = n, _ => m().plant_clock = n } }
    #[allow(static_mut_refs)] #[no_mangle] pub extern "C" fn why_ptr() -> *const u8 { unsafe { WHY = m().stop.clone().unwrap_or_default(); WHY.as_ptr() } }
    /// Registers and operations that the guest used and this processor doesn't have, one a line: each was an undefined instruction for it. Then why_len().
    #[allow(static_mut_refs)] #[no_mangle] pub extern "C" fn odd_ptr() -> *const u8 { unsafe { WHY = m().odd.join("\n"); WHY.as_ptr() } }
    #[allow(static_mut_refs)] #[no_mangle] pub extern "C" fn why_len() -> usize { unsafe { WHY.len() } }
}

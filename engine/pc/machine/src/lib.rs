// SPDX-License-Identifier: MIT
//! A small PC that imports nothing: a 386 in real mode with a 387, a VGA, a keyboard, disks and a BIOS. The host puts disks
//! and a seed in, and calls run(). It boots DOS.
pub mod bios; pub mod bus; pub mod cpu; pub mod devices; pub mod f80; pub mod fpu; pub mod trace; pub mod vga; pub mod video;
use bus::Bus; use cpu::Cpu; use devices::Disk;

/// `clock`: seconds since 1970 when it is switched on, in the PC's own time zone. `ns`: how long an instruction takes.
pub fn machine(seed: u64, clock: i64, ns: u64, fpu: bool, floppies: [Vec<u8>; 2], disks: [Vec<u8>; 2]) -> Cpu {
    let mut b = Bus::with(seed, clock, ns); let [a, c] = floppies; b.disks[0] = Disk::floppy(a); b.disks[1] = Disk::floppy(c); for (i, d) in disks.into_iter().enumerate() { if d.len() >= 512 { b.disks[2 + i] = Some(Disk::hard(d)); } }
    let mut c = Cpu::new(b, fpu); c.install_rom(); c
}

#[cfg(target_arch = "wasm32")]
mod exports {
    use super::*;
    static mut M: Option<Cpu> = None; static mut IN: [Vec<u8>; 4] = [vec![], vec![], vec![], vec![]]; static mut OUT: Vec<u8> = vec![];
    #[allow(static_mut_refs)] fn m() -> &'static mut Cpu { unsafe { M.as_mut().unwrap() } }
    /// 0, 1: the diskettes A and B. 2, 3: the hard disks.
    #[allow(static_mut_refs)] #[no_mangle] pub extern "C" fn input_buffer(which: usize, len: usize) -> *mut u8 { unsafe { IN[which] = vec![0; len]; IN[which].as_mut_ptr() } }
    #[allow(static_mut_refs)] #[no_mangle] pub extern "C" fn boot(seed: u64, clock: i64, ns: u64, fpu: u32) { unsafe { let [a, b, c, d] = &mut IN; let mut t = std::mem::take; M = Some(machine(seed, clock, ns, fpu != 0, [t(a), t(b)], [t(c), t(d)])); } }
    /// Runs to a time in ns. 1: the machine has stopped, and why() says why.
    #[no_mangle] pub extern "C" fn run(until: u64) -> u32 { m().run(until); m().stop.is_some() as u32 }
    #[no_mangle] pub extern "C" fn vtime() -> u64 { m().time() }
    #[no_mangle] pub extern "C" fn icount() -> u64 { m().icount }
    #[no_mangle] pub extern "C" fn path() -> u64 { m().path }
    #[no_mangle] pub extern "C" fn ram_ptr() -> *const u8 { m().bus.ram.as_ptr() }
    #[no_mangle] pub extern "C" fn disk_ptr(i: usize) -> *const u8 { m().bus.disks[i].as_ref().map_or(std::ptr::null(), |d| d.data.as_ptr()) }
    #[no_mangle] pub extern "C" fn disk_len(i: usize) -> usize { m().bus.disks[i].as_ref().map_or(0, |d| d.data.len()) }
    /// Puts what input_buffer(which) holds into diskette drive 0 or 1. Nothing in it: the drive is empty.
    #[allow(static_mut_refs)] #[no_mangle] pub extern "C" fn insert(which: usize) { let d = unsafe { std::mem::take(&mut IN[which]) }; m().bus.disks[which] = Disk::floppy(d); }
    /// A byte from the keyboard, as it sends them: set 1.
    #[no_mangle] pub extern "C" fn scancode(b: u32) { let now = m().time(); let k = &mut m().bus.keys; if k.typed.is_empty() { k.due = k.due.max(now); } k.typed.push_back(b as u8); m().deadline = 0; }
    #[no_mangle] pub extern "C" fn keys_left() -> usize { m().bus.keys.typed.len() }
    /// How often in a row a program asked for a key and there was none. A million or more: it waits for one.
    #[no_mangle] pub extern "C" fn starved() -> u32 { m().starved }
    #[no_mangle] pub extern "C" fn fail_writes(disk: u32, sector: u64, times: u32) { let b = &mut m().bus; b.fail_disk = disk as u8; b.fail_sector = sector; b.fail_left = times; }
    #[no_mangle] pub extern "C" fn writes_ptr() -> *const [u64; 4] { m().bus.writes.as_ptr() }
    #[no_mangle] pub extern "C" fn writes_len() -> usize { m().bus.writes.len() }
    #[no_mangle] pub extern "C" fn printer_ptr() -> *const u8 { m().bus.printer.as_ptr() }
    #[no_mangle] pub extern "C" fn printer_len() -> usize { m().bus.printer.len() }
    /// Changes of the speaker's tone: time in ns, divisor of 1193182 Hz or 0 for silence, each 64 bits.
    #[allow(static_mut_refs)] #[no_mangle] pub extern "C" fn sound() -> usize { unsafe { OUT = m().bus.sound.iter().flat_map(|&(t, d)| [t.to_le_bytes(), (d as u64).to_le_bytes()].concat()).collect(); OUT.len() } }
    /// The picture: width | height << 16, and its red, green and blue in out_ptr().
    #[allow(static_mut_refs)] #[no_mangle] pub extern "C" fn picture(blink: u32) -> u32 { let (w, h, p) = m().bus.vga.picture(blink != 0); unsafe { OUT = p; } w as u32 | (h as u32) << 16 }
    #[allow(static_mut_refs)] #[no_mangle] pub extern "C" fn out_ptr() -> *const u8 { unsafe { OUT.as_ptr() } }
    /// The text on the screen, a character and its colours in turn: columns | rows << 16, or 0 in a graphics mode.
    #[allow(static_mut_refs)] #[no_mangle] pub extern "C" fn text() -> u32 {
        let c = m(); if !c.bus.vga.text() { return 0; } let (w, h) = (c.bus.vga.crtc[1] as usize + 1, c.b8(0x84) as usize + 1); let from = c.bus.vga.start(); let step = c.bus.vga.crtc[0x13] as usize * 2;
        unsafe { OUT = (0..w * h).flat_map(|i| { let v = c.bus.vga.mem[(from + i / w * step + i % w) * 2 & 0xffff]; [v as u8, (v >> 8) as u8] }).collect(); } w as u32 | (h as u32) << 16
    }
    /// Watching: a vector on or off, what else (see trace.rs), and how many bytes of a file's data to keep.
    #[no_mangle] pub extern "C" fn watch(vector: usize, on: u32) { m().trace.on[vector & 255] = on != 0; }
    #[no_mangle] pub extern "C" fn watch_also(what: u32, cap: usize) { m().trace.ports = what as u8; m().trace.cap = cap; }
    #[no_mangle] pub extern "C" fn events_ptr() -> *const trace::Event { m().trace.events.as_ptr() }
    #[no_mangle] pub extern "C" fn events_len() -> usize { m().trace.events.len() }
    #[no_mangle] pub extern "C" fn data_ptr() -> *const u8 { m().trace.data.as_ptr() }
    #[no_mangle] pub extern "C" fn data_len() -> usize { m().trace.data.len() }
    /// Forgets the events that the host has read.
    #[no_mangle] pub extern "C" fn events_clear() { m().trace.clear(); }
    /// 0 to 7: EAX, ECX, EDX, EBX, ESP, EBP, ESI, EDI. 8: IP. 9: flags. 10 to 15: ES, CS, SS, DS, FS, GS.
    #[no_mangle] pub extern "C" fn reg(i: usize) -> u32 { let c = m(); match i { 0..=7 => c.r[i], 8 => c.ip, 9 => c.flags(), _ => c.s[(i - 10) % 6] as u32 } }
    /// For the tests of the tests: the nth request to a disk takes a nanosecond longer.
    #[no_mangle] pub extern "C" fn requests() -> u64 { m().bus.requests }
    #[no_mangle] pub extern "C" fn plant(n: u64) { m().bus.plant = n; }
    #[allow(static_mut_refs)] #[no_mangle] pub extern "C" fn why() -> usize { unsafe { OUT = m().stop.clone().unwrap_or_default().into_bytes(); OUT.len() } }
}

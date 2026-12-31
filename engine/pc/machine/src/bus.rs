// SPDX-License-Identifier: MIT
//! What the processor sees around it: memory, ports, and interrupts.
use crate::devices::*;
use crate::vga::Vga;

pub const SPACE: usize = 0x11_0000; // a real mode address goes a little beyond the first megabyte
pub struct Bus {
    pub ram: Vec<u8>, pub flat: bool, // flat: nothing but memory, for tests of the processor
    pub ns: u64, pub skipped: u64, pub now: u64, // how long an instruction takes, time that no instruction accounts for, and the time
    pub pics: Pics, pub pit: Pit, pub keys: Keyboard, pub clock: Clock, pub vga: Vga, pub disks: [Option<Disk>; 4], // A, B, C, D
    pub luck: Luck, port61: u8, dma: [u8; 32], fpu_failed: bool,
    pub printer: Vec<u8>, lpt: (u8, u8), pub sound: Vec<(u64, u32)>, playing: u32,
    pub requests: u64, pub fail_sector: u64, pub fail_disk: u8, pub fail_left: u32, pub writes: Vec<[u64; 4]>, // for faults: time, disk, sector, sectors
    pub reset: bool, pub off: Option<u8>, pub plant: u64,
}
impl Bus {
    pub fn new() -> Bus { Bus::with(1, 0, 100) }
    pub fn with(seed: u64, clock: i64, ns: u64) -> Bus {
        let mut b = Bus {
            ram: vec![0; SPACE + 16], flat: false, ns, skipped: 0, now: 0, pics: Pics::default(), pit: Pit::new(), keys: Keyboard::new(seed), clock: Clock { base: clock, at: 0, ram: [0; 128] }, vga: Vga::new(), disks: [None, None, None, None],
            luck: Luck::new(seed, 2), port61: 0, dma: [0; 32], fpu_failed: false, printer: vec![], lpt: (0, 0), sound: vec![], playing: 0, requests: 0, fail_sector: 0, fail_disk: 0, fail_left: 0, writes: vec![], reset: false, off: None, plant: 0,
        };
        b.skipped = Luck::new(seed, 1).below(1_000_000_000); b // where in a second it is switched on
    }
    #[inline(always)] fn load<const B: u32>(&self, a: usize) -> u32 { unsafe { let p = self.ram.as_ptr().add(a); match B { 8 => *p as u32, 16 => (p as *const u16).read_unaligned() as u32, _ => (p as *const u32).read_unaligned() } } }
    #[inline(always)] fn store<const B: u32>(&mut self, a: usize, v: u32) { unsafe { let p = self.ram.as_mut_ptr().add(a); match B { 8 => *p = v as u8, 16 => (p as *mut u16).write_unaligned(v as u16), _ => (p as *mut u32).write_unaligned(v) } } }
    // Every address here is below SPACE: a segment is at most ffff0h, an offset at most ffffh.
    #[inline(always)] pub fn read<const B: u32>(&mut self, a: u32) -> u32 { if a < 0xa0000 - 3 { self.load::<B>(a as usize) } else { self.far_read(a, B / 8) } }
    #[inline(always)] pub fn write<const B: u32>(&mut self, a: u32, v: u32) { if a < 0xa0000 - 3 { self.store::<B>(a as usize, v) } else { self.far_write(a, B / 8, v) } }
    #[inline(always)] pub fn fetch<const B: u32>(&mut self, a: u32) -> u32 { self.read::<B>(a) }
    fn far_read(&mut self, a: u32, n: u32) -> u32 { (0..n).fold(0, |v, i| v | (self.byte(a + i) as u32) << (8 * i)) }
    fn byte(&mut self, a: u32) -> u8 { if !self.flat { if a >= 0xa0000 && a < 0xc0000 { return self.vga.read(a); } if a >= 0x100000 && !self.keys.a20 { return self.ram[a as usize & 0xfffff]; } } self.ram[a as usize] }
    fn far_write(&mut self, a: u32, n: u32, v: u32) {
        for i in 0..n { let (a, v) = (a + i, (v >> (8 * i)) as u8); if !self.flat { if a >= 0xa0000 && a < 0xc0000 { self.vga.write(a, v); continue; } if a >= 0xc0000 && a < 0x100000 { continue; } if a >= 0x100000 && !self.keys.a20 { self.ram[a as usize & 0xfffff] = v; continue; } } self.ram[a as usize] = v; }
    }

    /// Brings the devices up to `now` and says when something happens next.
    pub fn update(&mut self) -> u64 {
        if self.flat { return u64::MAX; }
        let (tick, a) = self.pit.update(self.now); if tick { self.pics.raise(0); }
        let room = self.load::<16>(0x41a) == self.load::<16>(0x41c); let (key, b) = self.keys.update(self.now, room); if key { self.pics.raise(1); } a.min(b)
    }
    pub fn acknowledge(&mut self) -> Option<u8> { if self.flat { None } else { self.pics.acknowledge() } }
    pub fn fpu_error(&mut self, on: bool) { if on && !self.fpu_failed { self.pics.raise(13); } if !on { self.pics.lower(13); } self.fpu_failed = on; }

    pub fn port_in<const B: u32>(&mut self, p: u16) -> u32 { if self.flat { return !0; } (0..B / 8).fold(0, |v, i| v | (self.port_read(p.wrapping_add(i as u16)) as u32) << (8 * i)) }
    pub fn port_out<const B: u32>(&mut self, p: u16, v: u32) { if self.flat { return; } for i in 0..B / 8 { self.port_write(p.wrapping_add(i as u16), (v >> (8 * i)) as u8); } }
    fn port_read(&mut self, p: u16) -> u8 {
        let now = self.now;
        match p {
            0x20 | 0x21 => self.pics.a.read(p & 1 != 0), 0xa0 | 0xa1 => self.pics.b.read(p & 1 != 0), 0x40..=0x43 => self.pit.read(p & 3, now), 0x60 => self.keys.read(), 0x64 => self.keys.status(),
            0x61 => self.port61 & 15 | ((now / 15_085 & 1) as u8) << 4 | (self.pit.level(2, now) as u8) << 5, 0x70 => 0xff, 0x71 => self.clock.read(now), 0x92 => (self.keys.a20 as u8) << 1,
            0x00..=0x1f => self.dma[p as usize], 0x3b0..=0x3df => self.vga.port_in(p, now), 0x378 => self.lpt.0, 0x379 => 0xdf, 0x37a => self.lpt.1 | 0xe0, 0x201 => 0xf0, _ => 0xff,
        }
    }
    fn port_write(&mut self, p: u16, v: u8) {
        let now = self.now;
        match p {
            0x20 | 0x21 => self.pics.a.out(p & 1 != 0, v), 0xa0 | 0xa1 => self.pics.b.out(p & 1 != 0, v), 0x40..=0x43 => { self.pit.out(p & 3, v, now); if p != 0x40 && p != 0x41 { self.speaker(); } }
            0x60 => self.keys.data(v), 0x64 => self.keys.command(v), 0x61 => { self.port61 = v; self.pit.gate(v & 1 != 0, now); self.speaker(); } 0x70 => self.clock.at = v & 127, 0x71 => self.clock.write(v, now), 0x92 => { self.keys.a20 = v & 2 != 0; if v & 1 != 0 { self.reset = true; } }
            0x00..=0x1f => self.dma[p as usize] = v, 0x3b0..=0x3df => self.vga.port_out(p, v), 0x378 => self.lpt.0 = v, 0x37a => { if v & 1 != 0 && self.lpt.1 & 1 == 0 { self.printer.push(self.lpt.0); } self.lpt.1 = v & 31; }
            0x501 => self.off = Some(v), // as QEMU's isa-debug-exit
            _ => {}
        }
        if self.keys.reset { self.reset = true; }
    }
    /// Notes when the speaker changes its tone: the time and the divisor of 1193182 Hz, 0 for silence.
    fn speaker(&mut self) { let t = if self.port61 & 3 == 3 { self.pit.tone() } else { 0 }; if t != self.playing { self.playing = t; if let Some(l) = self.sound.last_mut() { if l.0 == self.now { l.1 = t; return; } } self.sound.push((self.now, t)); } }
}

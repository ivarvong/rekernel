// SPDX-License-Identifier: MIT
//! The small chips of an AT: interrupt controllers, timer, keyboard controller, clock. All of it is a function of virtual time and the seed.
use std::collections::VecDeque;

/// Independent streams of random numbers, so that more use of one leaves the others alone.
#[derive(Clone)]
pub struct Luck(u64);
impl Luck {
    pub fn new(seed: u64, stream: u64) -> Luck { let mut l = Luck(seed ^ stream.wrapping_mul(0x9e37_79b9_7f4a_7c15)); l.next(); l }
    pub fn next(&mut self) -> u64 { self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15); let mut z = self.0; z = (z ^ z >> 30).wrapping_mul(0xbf58_476d_1ce4_e5b9); z = (z ^ z >> 27).wrapping_mul(0x94d0_49bb_1331_11eb); z ^ z >> 31 }
    pub fn below(&mut self, n: u64) -> u64 { if n == 0 { 0 } else { self.next() % n } }
}

/// One 8259.
#[derive(Default)]
pub struct Pic { mask: u8, asked: u8, serving: u8, base: u8, step: u8, four: bool, auto_end: bool, read_serving: bool }
impl Pic {
    pub fn raise(&mut self, n: u8) { self.asked |= 1 << n; }
    fn lower(&mut self, n: u8) { self.asked &= !(1 << n); }
    /// The line with the highest priority that may interrupt now.
    fn waiting(&self) -> Option<u8> { let w = self.asked & !self.mask; if w == 0 { return None; } let n = w.trailing_zeros() as u8; if self.serving != 0 && self.serving.trailing_zeros() as u8 <= n { return None; } Some(n) }
    fn take(&mut self, n: u8) -> u8 { self.asked &= !(1 << n); if !self.auto_end { self.serving |= 1 << n; } self.base + n }
    pub fn out(&mut self, second: bool, v: u8) {
        if second { match self.step { 1 => { self.base = v & 0xf8; self.step = 2; } 2 => self.step = if self.four { 3 } else { 0 }, 3 => { self.auto_end = v & 2 != 0; self.step = 0; } _ => self.mask = v } return; }
        if v & 0x10 != 0 { *self = Pic { step: 1, four: v & 1 != 0, ..Pic::default() }; }
        else if v & 8 != 0 { if v & 2 != 0 { self.read_serving = v & 1 != 0; } }
        else if v & 0x60 == 0x60 { self.serving &= !(1 << (v & 7)); } else if v & 0x20 != 0 { self.serving &= self.serving.wrapping_sub(1); }
    }
    pub fn read(&self, second: bool) -> u8 { if second { self.mask } else if self.read_serving { self.serving } else { self.asked } }
}
#[derive(Default)]
pub struct Pics { pub a: Pic, pub b: Pic }
impl Pics {
    pub fn raise(&mut self, irq: u8) { if irq < 8 { self.a.raise(irq) } else { self.b.raise(irq - 8) } }
    pub fn lower(&mut self, irq: u8) { if irq < 8 { self.a.lower(irq) } else { self.b.lower(irq - 8) } }
    pub fn acknowledge(&mut self) -> Option<u8> {
        if self.b.waiting().is_some() { self.a.raise(2); } else { self.a.lower(2); }
        let n = self.a.waiting()?; let v = self.a.take(n); if n == 2 { let m = self.b.waiting()?; return Some(self.b.take(m)); } Some(v)
    }
}

const HZ: u64 = 1_193_182;
fn ticks(ns: u64) -> u64 { (ns as u128 * HZ as u128 / 1_000_000_000) as u64 }
fn when(tick: u64) -> u64 { ((tick as u128 * 1_000_000_000).div_ceil(HZ as u128)) as u64 }
#[derive(Clone, Copy)]
struct Channel { mode: u8, access: u8, reload: u64, from: u64, low: u8, half: bool, latch: Option<u16>, read_high: bool, status: Option<u8>, gate: bool, fresh: bool }
/// The 8254: channel 0 is the clock of DOS, channel 2 the speaker.
pub struct Pit { ch: [Channel; 3], told: u64, next: u64 }
impl Pit {
    pub fn new() -> Pit { let c = Channel { mode: 3, access: 3, reload: 65536, from: 0, low: 0, half: false, latch: None, read_high: false, status: None, gate: true, fresh: false }; Pit { ch: [c; 3], told: 0, next: 0 } }
    fn count(c: &Channel, now: u64) -> u16 {
        let t = ticks(now) - c.from; if c.fresh { return 0; }
        match c.mode { 2 => (c.reload - t % c.reload) as u16, 3 => { let h = t % c.reload * 2; (c.reload - h % c.reload) as u16 & !1 } _ => (c.reload as u16).wrapping_sub(t as u16) }
    }
    pub fn level(&self, n: usize, now: u64) -> bool { let c = &self.ch[n]; let t = ticks(now) - c.from; match c.mode { 2 => t % c.reload != c.reload - 1, 3 => t % c.reload < c.reload.div_ceil(2), _ => t >= c.reload } }
    pub fn gate(&mut self, on: bool, now: u64) { let c = &mut self.ch[2]; if on && !c.gate { c.from = ticks(now); } c.gate = on; }
    /// The speaker's divisor.
    pub fn tone(&self) -> u32 { self.ch[2].reload as u32 }
    pub fn out(&mut self, port: u16, v: u8, now: u64) {
        if port == 3 {
            if v >> 6 == 3 { for n in 0..3 { if v >> (n + 1) & 1 != 0 { if v & 0x20 == 0 && self.ch[n].latch.is_none() { self.ch[n].latch = Some(Pit::count(&self.ch[n], now)); } if v & 0x10 == 0 { let c = &self.ch[n]; self.ch[n].status = Some((self.level(n, now) as u8) << 7 | (c.fresh as u8) << 6 | c.access << 4 | c.mode << 1); } } } return; }
            let n = (v >> 6) as usize; let c = &mut self.ch[n]; if v >> 4 & 3 == 0 { if c.latch.is_none() { c.latch = Some(Pit::count(c, now)); } return; }
            *c = Channel { mode: match v >> 1 & 7 { 6 => 2, 7 => 3, m => m }, access: v >> 4 & 3, half: false, read_high: false, latch: None, fresh: true, ..*c }; if n == 0 { self.next = u64::MAX; } return;
        }
        let n = port as usize; let c = &mut self.ch[n];
        let v = match c.access { 1 => v as u64, 2 => (v as u64) << 8, _ => if c.half { c.half = false; (v as u64) << 8 | c.low as u64 } else { c.low = v; c.half = true; return } };
        let again = !c.fresh && (c.mode == 2 || c.mode == 3); let old = *c; c.reload = if v == 0 { 65536 } else { v.max(if c.mode == 2 || c.mode == 3 { 2 } else { 1 }) }; c.fresh = false;
        // A new count for a running square wave or pulse waits for the end of the period.
        let t = ticks(now); if again { let into = (t - old.from) % old.reload; c.from = t - into + old.reload; if c.from > t { c.from = t - (into % c.reload).min(t); } } else { c.from = t; }
        if n == 0 { self.told = 0; let t = ticks(now); let c = &self.ch[0]; if c.mode == 2 || c.mode == 3 { self.told = (t - c.from) / c.reload; } self.next = self.after(); }
    }
    pub fn read(&mut self, port: u16, now: u64) -> u8 {
        if port == 3 { return 0xff; } let c = &mut self.ch[port as usize]; if let Some(s) = c.status.take() { return s; }
        let v = c.latch.unwrap_or_else(|| Pit::count(c, now)); let high = match c.access { 1 => false, 2 => true, _ => { c.read_high = !c.read_high; !c.read_high } }; if c.access != 3 || high { c.latch = None; } if high { (v >> 8) as u8 } else { v as u8 }
    }
    fn after(&self) -> u64 { let c = &self.ch[0]; match c.mode { 2 | 3 => when(c.from + (self.told + 1) * c.reload), _ => if self.told == 0 { when(c.from + c.reload) } else { u64::MAX } } }
    /// Whether the clock has ticked since the last call, and when it will next.
    pub fn update(&mut self, now: u64) -> (bool, u64) {
        if now < self.next { return (false, self.next); } let c = self.ch[0]; let t = ticks(now) - c.from; let n = if c.mode == 2 || c.mode == 3 { t / c.reload } else { (t >= c.reload) as u64 }; let rang = n > self.told; self.told = n; self.next = self.after(); (rang, self.next)
    }
}

/// The keyboard and its controller.
pub struct Keyboard { pub typed: VecDeque<u8>, answers: VecDeque<u8>, out: u8, full: bool, pub due: u64, command: u8, mode: u8, pub a20: bool, luck: Luck, pub gap: u64, pub reset: bool }
impl Keyboard {
    pub fn new(seed: u64) -> Keyboard { Keyboard { typed: VecDeque::new(), answers: VecDeque::new(), out: 0, full: false, due: 0, command: 0, mode: 0x45, a20: false, luck: Luck::new(seed, 3), gap: 8_000_000, reset: false } }
    pub fn waits(&self) -> bool { !self.typed.is_empty() }
    /// Hands the next byte over if it is time. `room`: the BIOS has taken the keys before, so nothing gets lost.
    pub fn update(&mut self, now: u64, room: bool) -> (bool, u64) {
        if self.full { return (false, u64::MAX); }
        if let Some(b) = self.answers.pop_front() { self.out = b; self.full = true; return (self.mode & 1 != 0, u64::MAX); }
        if self.typed.is_empty() { return (false, u64::MAX); } if now < self.due { return (false, self.due); } if !room { self.due = now + 5_000_000; return (false, self.due); }
        let b = self.typed.pop_front().unwrap(); self.out = b; self.full = true; self.due = now + if b == 0xe0 { 1_000_000 } else { self.gap + self.luck.below(self.gap / 4) }; (self.mode & 1 != 0, u64::MAX)
    }
    pub fn read(&mut self) -> u8 { self.full = false; self.out }
    pub fn status(&self) -> u8 { 0x14 | self.full as u8 }
    pub fn command(&mut self, v: u8) {
        match v { 0x20 => self.answers.push_back(self.mode), 0xaa => self.answers.push_back(0x55), 0xab => self.answers.push_back(0), 0xc0 => self.answers.push_back(0x80), 0xd0 => self.answers.push_back(0xcd | (self.a20 as u8) << 1), 0x60 | 0xd1 => self.command = v, 0xf0..=0xff => if v & 1 == 0 { self.reset = true }, _ => {} }
    }
    pub fn data(&mut self, v: u8) {
        match std::mem::take(&mut self.command) { 0x60 => self.mode = v, 0xd1 => { self.a20 = v & 2 != 0; if v & 1 == 0 { self.reset = true; } } 0xed | 0xf3 => self.answers.push_back(0xfa),
            _ => { self.answers.push_back(0xfa); match v { 0xed | 0xf3 => self.command = v, 0xee => { self.answers.clear(); self.answers.push_back(0xee); } 0xf2 => self.answers.extend([0xab, 0x83]), 0xff => self.answers.push_back(0xaa), _ => {} } } }
    }
}

/// Days since 1970-01-01 to year, month, day, and back.
pub fn date(days: i64) -> (i64, u32, u32) { let z = days + 719_468; let e = z.div_euclid(146_097); let d = z.rem_euclid(146_097); let y = (d - d / 1460 + d / 36524 - d / 146_096) / 365; let n = d - (365 * y + y / 4 - y / 100); let m = (5 * n + 2) / 153; let month = if m < 10 { m + 3 } else { m - 9 }; (y + e * 400 + (month <= 2) as i64, month as u32, (n - (153 * m + 2) / 5 + 1) as u32) }
pub fn days(y: i64, m: u32, d: u32) -> i64 { let y = if m <= 2 { y - 1 } else { y }; let e = y.div_euclid(400); let yoe = y.rem_euclid(400); let doy = (153 * (m as i64 + if m > 2 { -3 } else { 9 }) + 2) / 5 + d as i64 - 1; e * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468 }
pub fn bcd(v: u32) -> u8 { ((v / 10 % 10) << 4 | v % 10) as u8 }
pub fn unbcd(v: u8) -> u32 { (v >> 4) as u32 * 10 + (v & 15) as u32 }
/// The clock with its battery: seconds since 1970, in the PC's own time zone.
pub struct Clock { pub base: i64, pub at: u8, pub ram: [u8; 128] }
impl Clock {
    pub fn seconds(&self, now: u64) -> i64 { self.base + (now / 1_000_000_000) as i64 }
    pub fn read(&self, now: u64) -> u8 {
        let s = self.seconds(now); let (y, m, d) = date(s.div_euclid(86400)); let t = s.rem_euclid(86400) as u32;
        match self.at { 0 => bcd(t % 60), 2 => bcd(t / 60 % 60), 4 => bcd(t / 3600), 6 => ((s.div_euclid(86400) + 4).rem_euclid(7) + 1) as u8, 7 => bcd(d), 8 => bcd(m), 9 => bcd((y % 100) as u32), 0x32 => bcd((y / 100) as u32), 0x0a => 0x26 | ((now % 1_000_000_000 > 999_700_000) as u8) << 7, 0x0b => 2, 0x0c => 0, 0x0d => 0x80, a => self.ram[a as usize & 127] }
    }
    pub fn set_time(&mut self, h: u32, m: u32, s: u32, now: u64) { let d = self.seconds(now).div_euclid(86400); self.base = d * 86400 + (h * 3600 + m * 60 + s) as i64 - (now / 1_000_000_000) as i64; }
    pub fn set_date(&mut self, y: i64, m: u32, d: u32, now: u64) { let t = self.seconds(now).rem_euclid(86400); self.base = days(y, m, d) * 86400 + t - (now / 1_000_000_000) as i64; }
    pub fn write(&mut self, v: u8, now: u64) {
        let s = self.seconds(now); let (y, m, d) = date(s.div_euclid(86400)); let t = s.rem_euclid(86400) as u32; let n = unbcd(v);
        match self.at { 0 => self.set_time(t / 3600, t / 60 % 60, n % 60, now), 2 => self.set_time(t / 3600, n % 60, t % 60, now), 4 => self.set_time(n % 24, t / 60 % 60, t % 60, now), 7 => self.set_date(y, m, n.clamp(1, 31), now), 8 => self.set_date(y, n.clamp(1, 12), d, now), 9 => self.set_date(y / 100 * 100 + n as i64, m, d, now), 0x32 => self.set_date(n as i64 * 100 + y % 100, m, d, now), 0x0a..=0x0d => {} a => self.ram[a as usize & 127] = v }
    }
}

/// A disk: its bytes and its shape.
pub struct Disk { pub data: Vec<u8>, pub cylinders: u32, pub heads: u32, pub sectors: u32, pub floppy: bool, pub changed: bool, pub kind: u8 }
impl Disk {
    pub fn floppy(data: Vec<u8>) -> Option<Disk> {
        let (cylinders, heads, sectors, kind) = match data.len() >> 10 { 160 => (40, 1, 8, 1), 180 => (40, 1, 9, 1), 320 => (40, 2, 8, 1), 360 => (40, 2, 9, 1), 720 => (80, 2, 9, 3), 1200 => (80, 2, 15, 2), 1440 => (80, 2, 18, 4), 2880 => (80, 2, 36, 5), _ => return None }; Some(Disk { data, cylinders, heads, sectors, floppy: true, changed: true, kind })
    }
    pub fn hard(data: Vec<u8>) -> Disk { let n = data.len() as u32 / 512; let heads = if n <= 1024 * 16 * 63 { 16 } else { 255 }; Disk { cylinders: (n / heads / 63).clamp(1, 1024), heads, sectors: 63, data, floppy: false, changed: false, kind: 0 } }
}

// SPDX-License-Identifier: MIT
//! Everything outside the processor: interrupt controller (GICv2), timers, console (PL011)
//! and a virtio disk. All of it is a function of virtual time and the seed.
use crate::cpu::RAM;
use std::collections::BTreeMap;

/// Independent streams of random numbers, so that more use of one leaves the others alone.
#[derive(Clone)]
pub struct Luck(u64);
impl Luck {
    pub fn new(seed: u64, stream: u64) -> Luck { let mut l = Luck(seed ^ stream.wrapping_mul(0x9e37_79b9_7f4a_7c15)); l.next(); l }
    pub fn next(&mut self) -> u64 { self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15); let mut z = self.0; z = (z ^ z >> 30).wrapping_mul(0xbf58_476d_1ce4_e5b9); z = (z ^ z >> 27).wrapping_mul(0x94d0_49bb_1331_11eb); z ^ z >> 31 }
    pub fn below(&mut self, n: u64) -> u64 { if n == 0 { 0 } else { self.next() % n } }
}

#[derive(Default, Clone)]
struct Timer { ctl: u64, cval: u64 }
const PPI: [u32; 2] = [30, 27]; // physical, virtual
const UART_IRQ: u32 = 33; const DISK_IRQ: u32 = 48;
const LINES: usize = 96;

pub struct Devices {
    // interrupt controller
    dctl: u32, cctl: u32, pmr: u32, bpr: u32, enabled: [bool; LINES], pend: [bool; LINES], active: [bool; LINES], prio: [u8; LINES], target: [u8; LINES], cfg: [u32; 16], line: [bool; LINES],
    timer: [Timer; 2],
    // console
    pub console: Vec<u8>, pub input: Vec<u8>, imsc: u32, ris: u32, ureg: [u32; 32],
    // disk
    pub disk: Vec<u8>, dsel: u32, qsel: u32, qnum: u32, qready: bool, desc: u64, avail: u64, used: u64, seen: u16, isr: u32, status: u32, busy: BTreeMap<(u64, u64), Request>, order: u64, running: Vec<usize>,
    pub disk_ns: u64, pub requests: u64, pub fail_sector: u64, pub fail_left: u32, pub log: Vec<(u64, u32, u64, u32, u8)>,
    // luck
    entropy: Luck, disk_luck: Luck, jump_luck: Luck, pub next_jump: u64, pub jump_every: u64, pub jump_max: u64, pub jumps: u64,
    pub plant_rndr: u64, pub plant_disk: u64, pub rndrs: u64,
    pub exit: bool,
}
struct Request { at: u64, head: u16, kind: u32, sector: u64, parts: Vec<(u64, u32, bool)>, status_at: u64 }

impl Devices {
    pub fn new(seed: u64, disk: Vec<u8>) -> Devices {
        Devices { dctl: 0, cctl: 0, pmr: 0, bpr: 0, enabled: [false; LINES], pend: [false; LINES], active: [false; LINES], prio: [0; LINES], target: [1; LINES], cfg: [0; 16], line: [false; LINES],
            timer: Default::default(), console: vec![], input: vec![], imsc: 0, ris: 0, ureg: [0; 32],
            disk, dsel: 0, qsel: 0, qnum: 0, qready: false, desc: 0, avail: 0, used: 0, seen: 0, isr: 0, status: 0, busy: BTreeMap::new(), order: 0, running: vec![], disk_ns: 80_000, requests: 0, fail_sector: 0, fail_left: 0, log: vec![],
            entropy: Luck::new(seed, 1), disk_luck: Luck::new(seed, 2), jump_luck: Luck::new(seed, 3), next_jump: u64::MAX, jump_every: 0, jump_max: 0, jumps: 0,
            plant_rndr: u64::MAX, plant_disk: u64::MAX, rndrs: 0, exit: false }
    }
    pub fn reseed(&mut self, seed: u64) { self.entropy = Luck::new(seed, 1); self.disk_luck = Luck::new(seed, 2); self.jump_luck = Luck::new(seed, 3); }
    pub fn interruptions(&mut self, every: u64, max: u64, now: u64) { self.jump_every = every; self.jump_max = max; self.next_jump = if every == 0 { u64::MAX } else { now + 1 + self.jump_luck.below(2 * every) }; }
    /// How far the clock jumps at `t`, if it is time for that.
    pub fn jump(&mut self, t: u64) -> u64 {
        if t < self.next_jump { return 0; }
        let by = 1 + self.jump_luck.below(self.jump_max); self.jumps += 1;
        self.next_jump = t + by + 1 + self.jump_luck.below(2 * self.jump_every); by
    }
    pub fn rndr(&mut self) -> u64 { self.rndrs += 1; self.entropy.next() ^ (self.rndrs == self.plant_rndr) as u64 }

    // ---- timers
    pub fn timer_read(&self, k: usize, op: u32, t: u64) -> u64 { let m = &self.timer[k]; match op { 0 => m.cval.wrapping_sub(t) as u32 as u64, 1 => m.ctl & 3 | ((m.ctl & 1 == 1 && t >= m.cval) as u64) << 2, _ => m.cval } }
    pub fn timer_write(&mut self, k: usize, op: u32, v: u64, t: u64) { let m = &mut self.timer[k]; match op { 0 => m.cval = t.wrapping_add(v as i32 as i64 as u64), 1 => m.ctl = v & 3, _ => m.cval = v } }

    /// Brings all lines up to date and says when something happens next. Calling it more often changes nothing.
    pub fn poll(&mut self, t: u64, ram: &mut [u8]) -> u64 {
        let mut next = self.next_jump;
        for k in 0..2 { let m = &self.timer[k]; let on = m.ctl & 1 == 1; self.line[PPI[k] as usize] = on && m.ctl & 2 == 0 && t >= m.cval; if on && m.ctl & 2 == 0 && t < m.cval { next = next.min(m.cval); } }
        while let Some(e) = self.busy.first_entry() { if e.key().0 > t { next = next.min(e.key().0); break; } let r = e.remove(); if self.complete(r, ram).is_none() { self.broken(); break; } }
        self.line[DISK_IRQ as usize] = self.isr != 0;
        if !self.input.is_empty() { self.ris |= 1 << 4 | 1 << 6; } else { self.ris &= !(1 << 4 | 1 << 6); }
        self.line[UART_IRQ as usize] = self.ris & self.imsc != 0;
        next
    }

    // ---- interrupt controller
    fn best(&self) -> Option<usize> {
        if self.dctl & 1 == 0 || self.cctl & 1 == 0 { return None; }
        let running = self.running.last().map_or(256, |&i| self.prio[i] as u32 & self.group());
        let i = (0..LINES).filter(|&i| self.enabled[i] && !self.active[i] && (self.pend[i] || self.line[i])).min_by_key(|&i| (self.prio[i], i))?;
        ((self.prio[i] as u32) < self.pmr && (self.prio[i] as u32 & self.group()) < running).then_some(i)
    }
    fn group(&self) -> u32 { !0u32 << ((self.bpr & 7) + 1) & 0xff } // the bits of a priority that preempt
    pub fn irq(&self) -> bool { self.best().is_some() }

    pub fn psci(&mut self, f: u64, _t: u64) -> u64 {
        match f as u32 { 0x8400_0000 => 0x0001_0000, 0x8400_0006 => 2, 0x8400_0008 | 0x8400_0009 => { self.exit = true; 0 } 0x8400_000a => u64::MAX, _ => u64::MAX }
    }

    pub fn read(&mut self, pa: u64, size: u32, t: u64) -> Option<u64> {
        let _ = t;
        let o = pa & 0xffff;
        Some(match pa >> 16 {
            0x800 => match o {
                0 => self.dctl as u64, 4 => (LINES as u64 / 32 - 1), 8 => 0x0100_143b,
                0x100..=0x17f => self.bitmap(&self.enabled, o), 0x180..=0x1ff => self.bitmap(&self.enabled, o), 0x200..=0x2ff => self.bitmap(&self.pend, o) | self.bitmap(&self.line, o), 0x300..=0x3ff => self.bitmap(&self.active, o),
                0x400..=0x7ff => self.bytes(&self.prio, o - 0x400, size), 0x800..=0xbff => self.bytes(&self.target, o - 0x800, size), 0xc00..=0xcff => self.cfg[(o as usize >> 2) & 15] as u64, 0xf10..=0xf2f => (0..1usize << size).map(|i| (self.pend.get((o as usize & 15) + i).is_some_and(|&p| p && (o as usize & 15) + i < 16) as u64) << (8 * i)).sum(), 0xfe8 => 0x2b, _ => 0 },
            0x801 => match o {
                0 => self.cctl as u64, 4 => self.pmr as u64, 8 => self.bpr as u64, 0xfc => 0x0202_143b,
                0xc => match self.best() { Some(i) => { self.active[i] = true; self.running.push(i); self.pend[i] = false; i as u64 } None => 1023 },
                0x14 => self.running.last().map_or(0xff, |&i| self.prio[i] as u64), 0x18 => self.best().unwrap_or(1023) as u64, _ => 0 },
            0x900 => match o {
                0 => if self.input.is_empty() { 0 } else { self.input.remove(0) as u64 },
                0x18 => 0x80 | if self.input.is_empty() { 0x10 } else { 0 }, 0x38 => self.imsc as u64, 0x3c => self.ris as u64, 0x40 => (self.ris & self.imsc) as u64,
                0xfe0 => 0x11, 0xfe4 => 0x10, 0xfe8 => 0x14, 0xff0 => 0x0d, 0xff4 => 0xf0, 0xff8 => 0x05, 0xffc => 0xb1, _ if o < 0x80 => self.ureg[o as usize >> 2] as u64, _ => 0 },
            0xa00 => match o {
                0 => 0x7472_6976, 4 => 2, 8 => if self.disk.is_empty() { 0 } else { 2 }, 0xc => 0x4b52,
                0x10 => if self.dsel == 1 { 1 } else { 1 << 9 | 1 << 2 }, // VERSION_1; FLUSH, SEG_MAX
                0x34 => if self.qsel == 0 { 128 } else { 0 }, 0x44 => self.qready as u64, 0x60 => self.isr as u64, 0x70 => self.status as u64, 0xfc => 0,
0x100..=0x1ff => { let mut c = [0u8; 256]; c[..8].copy_from_slice(&(self.disk.len() as u64 / 512).to_le_bytes()); c[12] = 126; (0..1usize << size).map(|i| (*c.get(o as usize - 0x100 + i).unwrap_or(&0) as u64) << (8 * i)).sum() } _ => 0 },
            _ => return None,
        })
    }
    pub fn write(&mut self, pa: u64, size: u32, v: u64, t: u64, ram: &mut [u8]) -> bool {
        let o = pa & 0xffff; let w = v as u32;
        match pa >> 16 {
            0x800 => match o {
                0 => self.dctl = w, 0x100..=0x17f => set(&mut self.enabled, o, w, true), 0x180..=0x1ff => set(&mut self.enabled, o, w, false),
                0x200..=0x27f => set(&mut self.pend, o, w, true), 0x280..=0x2ff => set(&mut self.pend, o, w, false), 0x300..=0x37f => set(&mut self.active, o, w, true), 0x380..=0x3ff => set(&mut self.active, o, w, false),
                0x400..=0x7ff => put(&mut self.prio, o - 0x400, size, v), 0x800..=0xbff => put(&mut self.target, o - 0x800, size, v), 0xc00..=0xcff => self.cfg[(o as usize >> 2) & 15] = w,
                0xf10..=0xf2f => for i in 0..1usize << size { let k = (o as usize & 15) + i; if k < 16 && v >> (8 * i) & 1 == 1 { self.pend[k] = o >= 0xf20; } }, 0xf00 => if w >> 24 & 3 == 2 || (w >> 24 & 3 == 0 && w >> 16 & 1 == 1) { self.pend[(w & 15) as usize] = true; } _ => {} },
            0x801 => match o { 0 => self.cctl = w, 4 => self.pmr = w & 0xff, 8 => self.bpr = w, 0x10 => { let i = (w & 1023) as usize; if let Some(k) = self.running.iter().rposition(|&r| r == i) { self.running.remove(k); } if i < LINES && self.cctl >> 9 & 1 == 0 { self.active[i] = false; } }
                0x1000 => { let i = (w & 1023) as usize; if i < LINES { self.active[i] = false; } } _ => {} },
            0x900 => match o { 0 => { self.console.push(v as u8); self.ris |= 1 << 5; } 0x38 => self.imsc = w, 0x44 => self.ris &= !w, _ if o < 0x80 => self.ureg[o as usize >> 2] = w, _ => {} },
            0xa00 => match o {
                0x14 => self.dsel = w, 0x30 => self.qsel = w, _ if self.qsel != 0 && matches!(o, 0x38 | 0x44 | 0x80..=0xa7) => {} 0x38 => self.qnum = w, 0x44 => { self.qready = w == 1; self.seen = 0; } 0x50 => if self.notify(t, ram).is_none() { self.broken(); }, 0x64 => self.isr &= !w,
                0x70 => { self.status = w; if w == 0 { self.qready = false; self.isr = 0; self.busy.clear(); } }
                0x80 => lo(&mut self.desc, w), 0x84 => hi(&mut self.desc, w), 0x90 => lo(&mut self.avail, w), 0x94 => hi(&mut self.avail, w), 0xa0 => lo(&mut self.used, w), 0xa4 => hi(&mut self.used, w), _ => {} },
            _ => return false,
        }
        true
    }
    fn bitmap(&self, b: &[bool; LINES], o: u64) -> u64 { let k = (o as usize & 0x7f) / 4 * 32; (0..32).filter(|i| k + i < LINES && b[k + i]).map(|i| 1u64 << i).sum() }
    fn bytes(&self, b: &[u8; LINES], o: u64, size: u32) -> u64 { (0..1usize << size).map(|i| (*b.get(o as usize + i).unwrap_or(&0) as u64) << (8 * i)).sum() }

    // ---- disk
    /// The driver gave an address that isn't memory, or a chain that has no end: as Virtio says, the device asks for a reset.
    fn broken(&mut self) { self.status |= 0x40; self.qready = false; self.busy.clear(); self.isr |= 2; }
    fn notify(&mut self, t: u64, ram: &mut [u8]) -> Option<()> {
        if !self.qready { return Some(()); } if self.qnum == 0 || self.qnum > 128 { return None; }
        let g = |a: u64, n: usize| -> Option<u64> { let mut b = [0u8; 8]; b[..n].copy_from_slice(&ram[place(ram, a, n as u64)?]); Some(u64::from_le_bytes(b)) }; let qnum = self.qnum as u16;
        let end = g(self.avail.wrapping_add(2), 2)? as u16; if end.wrapping_sub(self.seen) > qnum { return None; }
        while self.seen != end {
            let head = g(self.avail.wrapping_add(4 + 2 * (self.seen as u64 % self.qnum as u64)), 2)? as u16; self.seen = self.seen.wrapping_add(1);
            let (mut i, mut parts) = (head, vec![]);
            loop { if i >= qnum || parts.len() >= qnum as usize { return None; } let d = self.desc.wrapping_add(16 * i as u64); let f = g(d.wrapping_add(12), 2)?; parts.push((g(d, 8)?, g(d.wrapping_add(8), 4)? as u32, f & 2 != 0)); if f & 1 == 0 { break; } i = g(d.wrapping_add(14), 2)? as u16; }
            for p in &parts { place(ram, p.0, p.1 as u64)?; }
            // However the driver cut it: 16 bytes of header, the data, and one byte for the status at the very end.
            let (mut from, mut to): (Vec<_>, Vec<_>) = parts.into_iter().filter(|p| p.1 > 0).partition(|p| !p.2); let mut h = vec![];
            while h.len() < 16 { let p = from.first_mut()?; let k = (16 - h.len()).min(p.1 as usize); h.extend_from_slice(&ram[place(ram, p.0, k as u64)?]); p.0 += k as u64; p.1 -= k as u32; if p.1 == 0 { from.remove(0); } }
            let s = to.last_mut()?; s.1 -= 1; let status_at = s.0 + s.1 as u64; if s.1 == 0 { to.pop(); }
            let kind = u32::from_le_bytes(h[..4].try_into().unwrap());
            let mut r = Request { at: 0, head, kind, sector: u64::from_le_bytes(h[8..].try_into().unwrap()), parts: if kind == 1 { from } else { to }, status_at };
            self.order += 1; self.requests += 1;
            let at = t + 1 + self.disk_ns / 2 + self.disk_luck.below(self.disk_ns) + (self.requests == self.plant_disk) as u64;
            r.at = at; self.busy.insert((at, self.order), r);
        }
        Some(())
    }
    fn complete(&mut self, r: Request, ram: &mut [u8]) -> Option<()> {
        let bytes = r.parts.iter().map(|p| p.1 as u64).sum::<u64>(); let sectors = (bytes / 512) as u32;
        let inside = r.sector <= self.disk.len() as u64 / 512 && r.sector * 512 + bytes <= self.disk.len() as u64; // before it is cut to 32 bits
        let (mut at, mut n, mut ok) = (if inside { r.sector as usize * 512 } else { 0 }, 1u32, (r.kind < 2 && !inside) as u8);
        if ok == 0 && r.kind == 1 && self.fail_left > 0 && (r.sector..r.sector.saturating_add(sectors as u64)).contains(&self.fail_sector) { self.fail_left -= 1; ok = 1; }
        match r.kind {
            _ if ok != 0 => {}
            0 | 1 => for (a, len, _) in &r.parts { let (o, l) = (place(ram, *a, *len as u64)?.start, *len as usize);
                if r.kind == 0 { ram[o..o + l].copy_from_slice(&self.disk[at..at + l]); n += *len; } else { self.disk[at..at + l].copy_from_slice(&ram[o..o + l]); } at += l; },
            4 => {} 8 => for (a, len, _) in &r.parts { let o = place(ram, *a, *len as u64)?.start; let mut id = [0u8; 20]; id[..5].copy_from_slice(b"trial"); let l = (*len as usize).min(20); ram[o..o + l].copy_from_slice(&id[..l]); n += l as u32; },
            _ => ok = 2,
        }
        if r.kind != 0 { self.log.push((r.at, r.kind, r.sector, sectors, ok)); }
        let s = place(ram, r.status_at, 1)?.start; ram[s] = ok;
        let u = place(ram, self.used, 4 + 8 * self.qnum as u64)?.start; let idx = u16::from_le_bytes([ram[u + 2], ram[u + 3]]); let e = u + 4 + 8 * (idx as usize % self.qnum as usize);
        ram[e..e + 4].copy_from_slice(&(r.head as u32).to_le_bytes()); ram[e + 4..e + 8].copy_from_slice(&n.to_le_bytes());
        ram[u + 2..u + 4].copy_from_slice(&idx.wrapping_add(1).to_le_bytes()); self.isr |= 1; Some(())
    }
}
/// Where `n` bytes at this physical address are in ram, if all of them are there.
fn place(ram: &[u8], a: u64, n: u64) -> Option<std::ops::Range<usize>> { let o = a.checked_sub(RAM)?; let end = o.checked_add(n)?; if end <= ram.len() as u64 { Some(o as usize..end as usize) } else { None } }
fn lo(a: &mut u64, v: u32) { *a = *a & !0xffff_ffff | v as u64 }
fn hi(a: &mut u64, v: u32) { *a = *a & 0xffff_ffff | (v as u64) << 32 }
fn set(b: &mut [bool; LINES], o: u64, v: u32, to: bool) { let k = (o as usize & 0x7f) / 4 * 32; for i in 0..32 { if v >> i & 1 == 1 && k + i < LINES { b[k + i] = to; } } }
fn put(b: &mut [u8; LINES], o: u64, size: u32, v: u64) { for i in 0..1usize << size { if let Some(x) = b.get_mut(o as usize + i) { *x = (v >> (8 * i)) as u8; } } }

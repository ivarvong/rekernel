// SPDX-License-Identifier: MIT
//! A VGA: 256 KB in four planes, its registers, and the picture that a monitor would show.
//! Everything is worked out from the registers, so a program that sets them itself gets what it asked for.

pub struct Vga {
    pub mem: Vec<u32>, // 64 K addresses, a byte of each plane at each
    latch: u32,
    pub misc: u8, pub seq: [u8; 8], pub crtc: [u8; 32], pub gc: [u8; 16], pub ac: [u8; 32], pub dac: [u8; 768], pub dac_mask: u8,
    seq_at: u8, crtc_at: u8, gc_at: u8, ac_at: u8, ac_data: bool, dac_read: usize, dac_write: usize, dac_reads: bool,
}
const SPREAD: [u32; 16] = { let mut t = [0; 16]; let mut i = 0; while i < 16 { let mut p = 0; while p < 4 { if i >> p & 1 != 0 { t[i] |= 0xff << (8 * p); } p += 1; } i += 1; } t };

impl Vga {
    pub fn new() -> Vga { Vga { mem: vec![0; 65536], latch: 0, misc: 0, seq: [0; 8], crtc: [0; 32], gc: [0; 16], ac: [0; 32], dac: [0; 768], dac_mask: 0xff, seq_at: 0, crtc_at: 0, gc_at: 0, ac_at: 0, ac_data: false, dac_read: 0, dac_write: 0, dac_reads: false } }
    /// Where an address of the PC falls in the adapter's memory, or None if the adapter doesn't answer there.
    #[inline(always)] fn window(&self, a: u32) -> Option<usize> { let o = a - 0xa0000; match self.gc[6] >> 2 & 3 { 0 => Some(o as usize & 0xffff), 1 => (o < 0x10000).then_some(o as usize), 2 => (0x10000..0x18000).contains(&o).then(|| o as usize - 0x10000), _ => (o >= 0x18000).then(|| o as usize - 0x18000) } }
    pub fn read(&mut self, a: u32) -> u8 {
        let Some(o) = self.window(a) else { return 0xff };
        if self.seq[4] & 8 != 0 { self.latch = self.mem[o & !3]; return (self.latch >> (8 * (o & 3))) as u8; }
        if self.gc[5] & 0x10 != 0 { self.latch = self.mem[o & !1]; return (self.latch >> (8 * (o & 1 | self.gc[4] as usize & 2))) as u8; }
        self.latch = self.mem[o]; if self.gc[5] & 8 == 0 { return (self.latch >> (8 * (self.gc[4] & 3))) as u8; }
        let d = (self.latch ^ SPREAD[self.gc[2] as usize & 15]) & SPREAD[self.gc[7] as usize & 15]; !(d | d >> 8 | d >> 16 | d >> 24) as u8
    }
    pub fn write(&mut self, a: u32, v: u8) {
        let Some(mut o) = self.window(a) else { return }; let mut planes = self.seq[2] as usize & 15;
        if self.seq[4] & 8 != 0 { planes &= 1 << (o & 3); o &= !3; } else if self.seq[4] & 4 == 0 { planes &= 5 << (o & 1); o &= !1; }
        let all = |b: u8| b as u32 * 0x0101_0101; let mut bits = all(self.gc[8]); let turned = v.rotate_right(self.gc[3] as u32 & 7);
        let d = match self.gc[5] & 3 {
            0 => { let e = SPREAD[self.gc[1] as usize & 15]; all(turned) & !e | SPREAD[self.gc[0] as usize & 15] & e }
            1 => { let m = SPREAD[planes]; self.mem[o] = self.mem[o] & !m | self.latch & m; return; }
            2 => SPREAD[v as usize & 15], _ => { bits &= all(turned); SPREAD[self.gc[0] as usize & 15] }
        };
        let d = match self.gc[3] >> 3 & 3 { 0 => d, 1 => d & self.latch, 2 => d | self.latch, _ => d ^ self.latch };
        let d = d & bits | self.latch & !bits; let m = SPREAD[planes]; self.mem[o] = self.mem[o] & !m | d & m;
    }

    fn lines(&self) -> (u64, u64, u64) { let o = self.crtc[7] as u64; (self.crtc[6] as u64 | (o & 1) << 8 | (o >> 5 & 1) << 9, self.crtc[0x12] as u64 | (o >> 1 & 1) << 8 | (o >> 6 & 1) << 9, self.crtc[0x10] as u64 | (o >> 2 & 1) << 8 | (o >> 7 & 1) << 9) }
    /// Input status 1: whether the beam is outside the picture (bit 0) and whether it goes back to the top (bit 3).
    fn beam(&self, now: u64) -> u8 {
        let (total, shown, back) = self.lines(); let total = (total + 2).max(100); let at = now % (total * 31_778); let (line, x) = (at / 31_778, at % 31_778);
        (line > shown || x > 25_422) as u8 | ((line == back || line == back + 1) as u8) << 3
    }
    /// When the beam next starts to go back to the top.
    pub fn next_retrace(&self, now: u64) -> u64 { let (total, _, back) = self.lines(); let f = (total + 2).max(100) * 31_778; let r = back * 31_778; let at = now % f; now - at + if at < r { r } else { f + r } }
    pub fn port_in(&mut self, p: u16, now: u64) -> u8 {
        match p {
            0x3c0 => self.ac_at, 0x3c1 => self.ac[self.ac_at as usize & 31], 0x3c2 => 0x10, 0x3c4 => self.seq_at, 0x3c5 => self.seq[self.seq_at as usize & 7], 0x3c6 => self.dac_mask, 0x3c7 => if self.dac_reads { 3 } else { 0 }, 0x3c8 => (self.dac_write / 3) as u8,
            0x3c9 => { let v = self.dac[self.dac_read]; self.dac_read = (self.dac_read + 1) % 768; v } 0x3cc => self.misc, 0x3ce => self.gc_at, 0x3cf => self.gc[self.gc_at as usize & 15],
            0x3b4 | 0x3d4 if self.here(p) => self.crtc_at, 0x3b5 | 0x3d5 if self.here(p) => self.crtc[self.crtc_at as usize & 31], 0x3ba | 0x3da if self.here(p) => { self.ac_data = false; self.beam(now) } _ => 0xff,
        }
    }
    fn here(&self, p: u16) -> bool { (p & 0x20 != 0 && p >= 0x3d0) == (self.misc & 1 != 0) || p >= 0x3d0 && self.misc & 1 != 0 }
    pub fn port_out(&mut self, p: u16, v: u8) {
        match p {
            0x3c0 => { if self.ac_data { let i = self.ac_at as usize & 31; if i < 16 && self.ac_at & 0x20 != 0 {} else { self.ac[i] = v; } } else { self.ac_at = v & 0x3f; } self.ac_data = !self.ac_data; }
            0x3c2 => self.misc = v, 0x3c4 => self.seq_at = v & 7, 0x3c5 => self.seq[self.seq_at as usize & 7] = v, 0x3c6 => self.dac_mask = v,
            0x3c7 => { self.dac_read = v as usize * 3; self.dac_reads = true; } 0x3c8 => { self.dac_write = v as usize * 3; self.dac_reads = false; } 0x3c9 => { self.dac[self.dac_write] = v & 63; self.dac_write = (self.dac_write + 1) % 768; }
            0x3ce => self.gc_at = v & 15, 0x3cf => self.gc[self.gc_at as usize] = v,
            0x3b4 | 0x3d4 if self.here(p) => self.crtc_at = v & 31, 0x3b5 | 0x3d5 if self.here(p) => { let i = self.crtc_at as usize; if i < 8 && self.crtc[0x11] & 0x80 != 0 { if i == 7 { self.crtc[7] = self.crtc[7] & !0x10 | v & 0x10; } } else { self.crtc[i] = v; } } _ => {}
        }
    }
    pub fn text(&self) -> bool { self.gc[6] & 1 == 0 }
    pub fn start(&self) -> usize { (self.crtc[0xc] as usize) << 8 | self.crtc[0xd] as usize }

    /// The picture as it stands: width, height, and red, green and blue for each dot. `blink`: the half of the time in which blinking things show.
    pub fn picture(&self, blink: bool) -> (usize, usize, Vec<u8>) {
        let cells = self.crtc[1] as usize + 1; let height = self.lines().1 as usize + 1; let text = self.text(); let dots = if text && self.seq[1] & 1 == 0 { 9 } else { 8 }; let wide = if self.seq[1] & 8 != 0 { 2 } else { 1 };
        let width = cells * dots * wide; let mut out = Vec::with_capacity(width * height * 3); let tall = (self.crtc[9] as usize & 31) + 1; let twice = (self.crtc[9] >> 7) as u32; let step = self.crtc[0x13] as usize * 2;
        let split = self.crtc[0x18] as usize | (self.crtc[7] as usize >> 4 & 1) << 8 | (self.crtc[9] as usize >> 6 & 1) << 9; let cursor = (self.crtc[0xe] as usize) << 8 | self.crtc[0xf] as usize;
        let mode = self.crtc[0x17]; let colour = |i: u8| -> [u8; 3] { let i = (i & self.dac_mask) as usize * 3; let up = |v: u8| v << 2 | v >> 4; [up(self.dac[i]), up(self.dac[i + 1]), up(self.dac[i + 2])] };
        let through: [[u8; 3]; 16] = std::array::from_fn(|i| { let p = self.ac[i]; let hi = self.ac[0x14]; colour(if self.ac[0x10] & 0x80 != 0 { p & 15 | (hi & 15) << 4 } else { p & 63 | (hi & 12) << 4 }) }); let through = |i: u8| through[(i & self.ac[0x12] & 15) as usize];
        let deep: Option<Vec<[u8; 3]>> = (self.gc[5] & 0x40 != 0).then(|| (0..=255).map(colour).collect()); let mut row = vec![[0u8; 3]; cells * 8 + 32];
        let pan = self.ac[0x13] as usize & 15;
        for y in 0..height {
            let (from, y) = if y > split { (0, (y - split - 1) >> twice) } else { (self.start(), (y >> twice) + (self.crtc[8] as usize & 31)) }; let (line, fine) = (y / tall, y % tall); let first = from + line * step;
            let at = |c: usize| { let m = first + c; let mut a = if self.crtc[0x14] & 0x40 != 0 { m << 2 | m >> 14 & 3 } else if mode & 0x40 == 0 { m << 1 | m >> if mode & 0x20 != 0 { 15 } else { 13 } & 1 } else { m }; if mode & 1 == 0 { a = a & !0x2000 | (fine & 1) << 13; } if mode & 2 == 0 { a = a & !0x4000 | (fine >> 1 & 1) << 14; } self.mem[a & 0xffff] };
            if text {
                for c in 0..cells {
                    let v = at(c); let (ch, attr) = (v as usize & 0xff, (v >> 8) as u8); let s = self.seq[3] as usize; let n = if attr & 8 == 0 { s & 3 | s >> 2 & 4 } else { s >> 2 & 3 | s >> 3 & 4 }; let font = (n & 3) << 14 | (n >> 2) << 13;
                    let mut bits = (self.mem[font + ch * 32 + fine] >> 16) as u8; let blinks = self.ac[0x10] & 8 != 0; let (fg, mut bg) = (attr & 15, attr >> 4); if blinks { bg &= 7; if attr & 0x80 != 0 && !blink { bits = 0; } }
                    if self.crtc[0x14] as usize & 31 == fine && attr & 0x77 == 1 && self.misc & 1 == 0 { bits = 0xff; }
                    if first + c == cursor && self.crtc[0xa] & 0x20 == 0 && blink && fine >= self.crtc[0xa] as usize & 31 && fine <= self.crtc[0xb] as usize & 31 { bits = 0xff; }
                    let ninth = self.ac[0x10] & 4 != 0 && (0xc0..0xe0).contains(&ch) && bits & 1 != 0; let (f, b) = (through(fg), through(bg));
                    for d in 0..dots { let on = if d < 8 { bits >> (7 - d) & 1 != 0 } else { ninth }; for _ in 0..wide { out.extend(if on { f } else { b }); } }
                }
                continue;
            }
            for c in 0..cells + 2 {
                let v = at(c); let to = &mut row[c * 8..c * 8 + 8];
                if let Some(deep) = &deep { for k in 0..4 { let p = deep[(v >> (8 * k)) as usize & 0xff]; to[2 * k] = p; to[2 * k + 1] = p; } }
                else if self.gc[5] & 0x20 != 0 { for (k, t) in to.iter_mut().enumerate() { let (pair, s) = (k >> 2, 6 - 2 * (k & 3)); *t = through(((v >> (8 * pair) >> s & 3) | (v >> (8 * pair + 16) >> s & 3) << 2) as u8); } }
                else { for (k, t) in to.iter_mut().enumerate() { let s = 7 - k; *t = through((v >> s & 1 | v >> (s + 8) << 1 & 2 | v >> (s + 16) << 2 & 4 | v >> (s + 24) << 3 & 8) as u8); } }
            }
            for d in &row[pan & 7..(pan & 7) + cells * 8] { for _ in 0..wide { out.extend(d); } }
        }
        (width, height, out)
    }
}

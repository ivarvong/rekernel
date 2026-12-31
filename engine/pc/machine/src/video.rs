// SPDX-License-Identifier: MIT
//! INT 10h: the video BIOS of a VGA.
use crate::bios::{FONT14, FONT16, FONT8, ROM, STATE};
use crate::cpu::*;

pub const PARAMETERS: usize = 0x4080;
/// The registers of a mode: miscellaneous, sequencer 1 to 4, CRTC, attributes, graphics.
struct Mode { misc: u8, seq: [u8; 4], crtc: [u8; 25], ac: [u8; 20], gc: [u8; 9] }
const EGA: [u8; 16] = [0, 1, 2, 3, 4, 5, 0x14, 7, 0x38, 0x39, 0x3a, 0x3b, 0x3c, 0x3d, 0x3e, 0x3f]; const CGA: [u8; 16] = [0, 1, 2, 3, 4, 5, 6, 7, 0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17];
fn ac(p: [u8; 16], rest: [u8; 4]) -> [u8; 20] { let mut a = [0; 20]; a[..16].copy_from_slice(&p); a[16..].copy_from_slice(&rest); a }
/// `lines`: how many a text mode should have, 200, 350 or 400.
fn table(mode: u8, lines: u32) -> Option<Mode> {
    let h80 = [0x5f, 0x4f, 0x50, 0x82, 0x54, 0x80]; let h40 = [0x2d, 0x27, 0x28, 0x90, 0x2b, 0x80]; let t80 = [0x5f, 0x4f, 0x50, 0x82, 0x55, 0x81]; let t40 = [0x2d, 0x27, 0x28, 0x90, 0x2b, 0xa0];
    let crtc = |h: [u8; 6], v: [u8; 6], tail: [u8; 9]| { let mut c = [0; 25]; c[..6].copy_from_slice(&h); c[6..12].copy_from_slice(&v); c[16..].copy_from_slice(&tail); c }; let g = |m: u8, x: u8, care: u8| [0, 0, 0, 0, 0, m, x, care, 0xff];
    Some(match mode {
        0..=3 | 7 => {
            let narrow = mode < 2; let mono = mode == 7; let (mut misc, mut seq1, h, off) = (if mono { 0x66 } else { 0x67 }, if narrow { 8 } else { 0 }, if narrow { t40 } else { t80 }, if narrow { 0x14 } else { 0x28 }); let under = if mono { 0x0f } else { 0x1f }; let mut pan = 8;
            let (v, t) = match lines { 200 => { misc = 0x63; seq1 |= 1; pan = 0; ([0xbf, 0x1f, 0, 0xc7, 6, 7], [0x9c, 0x8e, 0x8f, off, under, 0x96, 0xb9, 0xa3, 0xff]) } 350 => { misc = if mono { 0xa6 } else { 0xa3 }; seq1 |= !mono as u8; pan = if mono { 8 } else { 0 }; ([0xbf, 0x1f, 0, 0x4d, 0x0b, 0x0c], [0x83, 0x85, 0x5d, off, if mono { 0x0d } else { under }, 0x63, 0xba, 0xa3, 0xff]) } _ => ([0xbf, 0x1f, 0, 0x4f, 0x0d, 0x0e], [0x9c, 0x8e, 0x8f, off, under, 0x96, 0xb9, 0xa3, 0xff]) };
            let p = if mono { [0, 8, 8, 8, 8, 8, 8, 8, 0x10, 0x18, 0x18, 0x18, 0x18, 0x18, 0x18, 0x18] } else if lines == 200 { CGA } else { EGA };
            Mode { misc, seq: [seq1, 3, 0, 2], crtc: crtc(h, v, t), ac: ac(p, [if mono { 0x0e } else if pan == 8 { 0x0c } else { 8 }, 0, 0x0f, pan]), gc: g(0x10, if mono { 0x0a } else { 0x0e }, 0) }
        }
        4 | 5 => Mode { misc: 0x63, seq: [9, 3, 0, 2], crtc: crtc(h40, [0xbf, 0x1f, 0, 0xc1, 0, 0], [0x9c, 0x8e, 0x8f, 0x14, 0, 0x96, 0xb9, 0xa2, 0xff]), ac: ac([0, 0x13, 0x15, 0x17, 2, 4, 6, 7, 0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17], [1, 0, 3, 0]), gc: g(0x30, 0x0f, 0) },
        6 => Mode { misc: 0x63, seq: [1, 1, 0, 6], crtc: crtc(h80, [0xbf, 0x1f, 0, 0xc1, 0, 0], [0x9c, 0x8e, 0x8f, 0x28, 0, 0x96, 0xb9, 0xc2, 0xff]), ac: ac([0, 0x17, 0x17, 0x17, 0x17, 0x17, 0x17, 0x17, 0x17, 0x17, 0x17, 0x17, 0x17, 0x17, 0x17, 0x17], [1, 0, 1, 0]), gc: g(0, 0x0d, 0) },
        0x0d => Mode { misc: 0x63, seq: [9, 15, 0, 6], crtc: crtc(h40, [0xbf, 0x1f, 0, 0xc0, 0, 0], [0x9c, 0x8e, 0x8f, 0x14, 0, 0x96, 0xb9, 0xe3, 0xff]), ac: ac(CGA, [1, 0, 15, 0]), gc: g(0, 5, 15) },
        0x0e => Mode { misc: 0x63, seq: [1, 15, 0, 6], crtc: crtc(h80, [0xbf, 0x1f, 0, 0xc0, 0, 0], [0x9c, 0x8e, 0x8f, 0x28, 0, 0x96, 0xb9, 0xe3, 0xff]), ac: ac(CGA, [1, 0, 15, 0]), gc: g(0, 5, 15) },
        0x0f => Mode { misc: 0xa3, seq: [1, 15, 0, 6], crtc: crtc(h80, [0xbf, 0x1f, 0, 0x40, 0, 0], [0x83, 0x85, 0x5d, 0x28, 0x0f, 0x63, 0xba, 0xe3, 0xff]), ac: ac([0, 8, 0, 0, 0x18, 0x18, 0, 0, 0, 8, 0, 0, 0, 0x18, 0, 0], [1, 0, 1, 0]), gc: g(0, 5, 5) },
        0x10 => Mode { misc: 0xa3, seq: [1, 15, 0, 6], crtc: crtc(h80, [0xbf, 0x1f, 0, 0x40, 0, 0], [0x83, 0x85, 0x5d, 0x28, 0x0f, 0x63, 0xba, 0xe3, 0xff]), ac: ac(EGA, [1, 0, 15, 0]), gc: g(0, 5, 15) },
        0x11 => Mode { misc: 0xe3, seq: [1, 15, 0, 6], crtc: crtc(h80, [0x0b, 0x3e, 0, 0x40, 0, 0], [0xea, 0x8c, 0xdf, 0x28, 0, 0xe7, 4, 0xc3, 0xff]), ac: ac([0, 0x3f, 0x3f, 0x3f, 0x3f, 0x3f, 0x3f, 0x3f, 0x3f, 0x3f, 0x3f, 0x3f, 0x3f, 0x3f, 0x3f, 0x3f], [1, 0, 15, 0]), gc: g(0, 5, 1) },
        0x12 => Mode { misc: 0xe3, seq: [1, 15, 0, 6], crtc: crtc(h80, [0x0b, 0x3e, 0, 0x40, 0, 0], [0xea, 0x8c, 0xdf, 0x28, 0, 0xe7, 4, 0xe3, 0xff]), ac: ac(EGA, [1, 0, 15, 0]), gc: g(0, 5, 15) },
        0x13 => Mode { misc: 0x63, seq: [1, 15, 0, 14], crtc: crtc(h80, [0xbf, 0x1f, 0, 0x41, 0, 0], [0x9c, 0x8e, 0x8f, 0x28, 0x40, 0x96, 0xb9, 0xa3, 0xff]), ac: ac([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], [0x41, 0, 15, 0]), gc: g(0x40, 5, 15) },
        _ => return None,
    })
}
/// The 16 colours of a CGA monitor: bit 0 blue, 1 green, 2 red, 3 bright. Dark yellow is brown.
fn cga(i: u8) -> [u8; 3] { let up = if i & 8 != 0 { 21 } else { 0 }; let on = |b: u8| if i >> b & 1 != 0 { 42 } else { 0 } + up; if i == 6 { [42, 21, 0] } else { [on(2), on(1), on(0)] } }
fn palette(mode: u8, lines: u32) -> Vec<[u8; 3]> {
    if mode == 0x13 {
        let mut p: Vec<[u8; 3]> = (0..16).map(cga).collect(); p.extend([0, 5, 8, 11, 14, 17, 20, 24, 28, 32, 36, 40, 45, 50, 56, 63].map(|g| [g; 3]));
        for r in [[0, 16, 31, 47, 63], [31, 39, 47, 55, 63], [45, 49, 54, 58, 63], [0, 7, 14, 21, 28], [14, 17, 21, 24, 28], [20, 22, 24, 26, 28], [0, 4, 8, 12, 16], [8, 10, 12, 14, 16], [11, 12, 13, 15, 16]] {
            for h in 0..24 { let (k, s) = (h / 4, h % 4); let (up, down, hi, lo) = (r[s], r[4 - s], r[4], r[0]); p.push(match k { 0 => [up, lo, hi], 1 => [hi, lo, down], 2 => [hi, up, lo], 3 => [down, hi, lo], 4 => [lo, hi, up], _ => [lo, down, hi] }); }
        }
        p.resize(256, [0; 3]); return p;
    }
    if mode == 7 || mode == 0x0f { return (0..64).map(|i| [[0, 42, 21, 63][(i >> 3 & 1 | i >> 3 & 2) as usize]; 3]).collect(); }
    if matches!(mode, 4..=6 | 0x0d | 0x0e) || mode < 4 && lines == 200 { return (0..64u8).map(|i| cga(i & 7 | i >> 1 & 8)).collect(); }
    (0..64u8).map(|i| { let on = |b: u8| (i >> b & 1) * 42 + (i >> (b + 3) & 1) * 21; [on(2), on(1), on(0)] }).collect()
}

impl Cpu {
    fn cell(&self) -> (u32, u32, u32) { (self.b16(0x4a) as u32, self.b8(0x84) as u32 + 1, self.b16(0x85) as u32) } // columns, rows, height
    fn graphics(&self) -> bool { !matches!(self.b8(0x49), 0..=3 | 7) }
    fn text_base(&self) -> u32 { if self.b8(0x49) == 7 { 0xb0000 } else { 0xb8000 } }
    fn lines(&self) -> u32 { match self.b8(0x89) & 0x90 { 0x80 => 200, 0x10 => 400, _ => 350 } }

    pub fn set_mode(&mut self, m: u8) {
        let (mode, keep) = (m & 0x7f, m & 0x80 != 0); let mode = mode; let first = self.b8(0x87) == 0; if first { self.b8s(0x89, 0x11); } let lines = self.lines(); let Some(t) = table(mode, lines) else { return };
        let blanks = self.b8(0x89) & 8 != 0; let v = &mut self.bus.vga; v.misc = t.misc; v.seq = [3, t.seq[0], t.seq[1], t.seq[2], t.seq[3], 0, 0, 0]; v.crtc[..25].copy_from_slice(&t.crtc); v.ac[..20].copy_from_slice(&t.ac); v.ac[20] = 0; v.gc[..9].copy_from_slice(&t.gc); v.dac_mask = 0xff;
        if !blanks || first { let p = palette(mode, lines); for (i, c) in p.iter().enumerate() { v.dac[i * 3..i * 3 + 3].copy_from_slice(c); } for x in &mut v.dac[p.len() * 3..] { *x = 0; } }
        let text = matches!(mode, 0..=3 | 7); if !keep { v.mem.fill(if text { 0x0000_0720 } else { 0 }); }
        let height = match mode { 0..=3 | 7 => match lines { 200 => 8, 350 => 14, _ => 16 }, 0x0f | 0x10 => 14, 0x11 | 0x12 => 16, _ => 8 }; let font = match height { 8 => FONT8, 14 => FONT14, _ => FONT16 };
        if text { self.load_font(ROM as u32 + font as u32, 256, 0, 0, height); }
        let columns = match mode { 0 | 1 | 4 | 5 | 0x0d | 0x13 => 40, _ => 80 }; let rows = match mode { 0x11 | 0x12 => 30, _ => 25 };
        let page = match mode { 0 | 1 => 0x800, 2 | 3 | 7 => 0x1000, 4..=6 => 0x4000, 0x0d => 0x2000, 0x0e => 0x4000, 0x0f | 0x10 => 0x8000, 0x11 | 0x12 => 0xa000, _ => 0xffff & 0x2000 };
        self.b8s(0x49, mode); self.b16s(0x4a, columns); self.b16s(0x4c, page); self.b16s(0x4e, 0); for i in 0..8 { self.b16s(0x50 + 2 * i, 0); } self.b16s(0x60, if text { if height == 8 { 0x0607 } else if height == 14 { 0x0b0c } else { 0x0d0e } } else { 0 }); self.b8s(0x62, 0); self.b16s(0x63, if t.misc & 1 != 0 { 0x3d4 } else { 0x3b4 });
        self.b8s(0x65, [0x2c, 0x28, 0x2d, 0x29, 0x2a, 0x2e, 0x1e, 0x29].get(mode as usize).copied().unwrap_or(0x29)); self.b8s(0x66, if mode == 6 { 0x3f } else { 0x30 }); self.b8s(0x84, rows - 1); self.b16s(0x85, height); let e = 0x60 | (keep as u8) << 7; self.b8s(0x87, e); self.b8s(0x88, 0xf9); self.b8s(0x8a, 8);
        self.vector(0x43, 0xf000, font); self.vector(0x1f, 0xf000, FONT8 + 1024);
    }
    fn load_font(&mut self, from: u32, n: u32, first: u32, block: u32, height: u16) {
        let at = ((block & 3) << 14 | (block >> 2 & 1) << 13) as usize;
        for c in 0..n { for y in 0..32 { let b = if y < height as u32 { self.bus.read::<8>(from + c * height as u32 + y) } else { 0 }; let m = &mut self.bus.vga.mem[at + ((first + c & 0xff) * 32 + y) as usize]; *m = *m & 0xff00_ffff | b << 16; } }
    }
    /// After a font of another height: as many rows as fit.
    fn fit(&mut self, height: u16) {
        let lines = match self.bus.vga.crtc[0x12] as u32 | (self.bus.vga.crtc[7] as u32 >> 1 & 1) << 8 | (self.bus.vga.crtc[7] as u32 >> 6 & 1) << 9 { l if l >= 479 - 32 => 480, l if l >= 399 - 32 && self.lines() != 350 => if self.lines() == 200 { 200 } else { 400 }, _ => 350 };
        let rows = lines / height as u32; let v = &mut self.bus.vga; let twice = lines == 200; let end = rows * height as u32 * if twice { 2 } else { 1 } - 1; v.crtc[9] = v.crtc[9] & 0xe0 | (height as u8 - 1); v.crtc[0x12] = end as u8; v.crtc[7] = v.crtc[7] & !0x42 | (end >> 8 << 1 & 2) as u8 | (end >> 9 << 6 & 0x40) as u8;
        self.b8s(0x84, rows as u8 - 1); self.b16s(0x85, height); let page = (self.b16(0x4a) as u32 * rows * 2 + 0xff) & !0xff; self.b16s(0x4c, page as u16); let (a, b) = if height == 8 { (6, 7) } else { (height as u32 - 3, height as u32 - 2) }; self.shape(a << 8 | b, true);
    }
    fn shape(&mut self, cx: u32, exact: bool) {
        self.b16s(0x60, cx as u16); let h = self.b16(0x85) as u32; let (mut a, mut b) = (cx >> 8 & 0x3f, cx & 0x1f);
        if !exact && h > 8 && self.b8(0x87) & 1 == 0 && a & 0x20 == 0 && b < 8 && a < 8 { if a == b + 1 || b == 0 && a > 0 {} else if b != a + 1 || b < 6 { a = (a + 1) * h / 8 - 1; b = (b + 1) * h / 8 - 1; } else { b = h - 2; a = h - 3; } if b == a && false { a -= 1; } }
        self.bus.vga.crtc[0x0a] = a as u8; self.bus.vga.crtc[0x0b] = b as u8;
    }
    fn show_cursor(&mut self) { let page = self.b8(0x62) as usize; let p = self.b16(0x50 + 2 * page) as u32; let at = self.b16(0x4e) as u32 / 2 + (p >> 8) * self.b16(0x4a) as u32 + (p & 0xff); self.bus.vga.crtc[0x0e] = (at >> 8) as u8; self.bus.vga.crtc[0x0f] = at as u8; }
    fn set_page(&mut self, n: u8) { let at = self.b16(0x4c) as u32 * n as u32; self.b8s(0x62, n); self.b16s(0x4e, at as u16); let a = if self.graphics() { at } else { at / 2 }; self.bus.vga.crtc[0x0c] = (a >> 8) as u8; self.bus.vga.crtc[0x0d] = a as u8; self.show_cursor(); }
    fn at(&self, page: u32, col: u32, row: u32) -> u32 { self.text_base() + self.b16(0x4c) as u32 * page + (row * self.b16(0x4a) as u32 + col) * 2 }

    fn dot(&self, page: u32, x: u32, y: u32) -> usize { let w = self.b16(0x4a) as u32; (self.b16(0x4c) as u32 * page + y * w + x / 8) as usize & 0xffff }
    pub fn set_dot(&mut self, page: u32, x: u32, y: u32, c: u8, xor: bool) {
        match self.b8(0x49) {
            4 | 5 => { let a = 0xb8000 + (y & 1) * 0x2000 + (y >> 1) * 80 + x / 4; let s = 6 - 2 * (x & 3); let old = self.bus.vga.read(a); let v = (c & 3) << s; self.bus.vga.write(a, if xor { old ^ v } else { old & !(3 << s) | v }); }
            6 => { let a = 0xb8000 + (y & 1) * 0x2000 + (y >> 1) * 80 + x / 8; let s = 7 - (x & 7); let old = self.bus.vga.read(a); let v = (c & 1) << s; self.bus.vga.write(a, if xor { old ^ v } else { old & !(1 << s) | v }); }
            0x13 => { let a = 0xa0000 + (y * 320 + x & 0xffff); let old = self.bus.vga.read(a); self.bus.vga.write(a, if xor { old ^ c } else { c }); }
            _ => { let a = self.dot(page, x, y); let s = 7 - (x & 7); let v = (0..4).fold(0u32, |v, p| v | ((c >> p & 1) as u32) << (8 * p + s as usize)); let m = &mut self.bus.vga.mem[a]; *m = if xor { *m ^ v } else { *m & !(0x0101_0101 << s) | v }; }
        }
    }
    fn get_dot(&mut self, page: u32, x: u32, y: u32) -> u8 {
        match self.b8(0x49) { 4 | 5 => self.bus.vga.read(0xb8000 + (y & 1) * 0x2000 + (y >> 1) * 80 + x / 4) >> (6 - 2 * (x & 3)) & 3, 6 => self.bus.vga.read(0xb8000 + (y & 1) * 0x2000 + (y >> 1) * 80 + x / 8) >> (7 - (x & 7)) & 1, 0x13 => self.bus.vga.read(0xa0000 + (y * 320 + x & 0xffff)), _ => { let v = self.bus.vga.mem[self.dot(page, x, y)] >> (7 - (x & 7)); (v & 1 | v >> 7 & 2 | v >> 14 & 4 | v >> 21 & 8) as u8 } }
    }
    fn glyph(&mut self, c: u8, y: u32) -> u8 { let (mode, h) = (self.b8(0x49), self.b16(0x85) as u32); let (v, c) = if c >= 0x80 && matches!(mode, 4..=6) { (0x1f, c - 0x80) } else { (0x43, c) }; let p = u32::from_le_bytes(self.bus.ram[v * 4..v * 4 + 4].try_into().unwrap()); self.bus.read::<8>(((p >> 16) << 4) + (p & 0xffff) + c as u32 * h + y) as u8 }
    fn draw(&mut self, page: u32, col: u32, row: u32, c: u8, colour: u8) {
        let h = self.b16(0x85) as u32; let deep = self.b8(0x49) == 0x13; let xor = colour & 0x80 != 0 && !deep; let ink = if deep { colour } else { colour & 0x7f };
        for y in 0..h { let b = self.glyph(c, y); for x in 0..8 { let on = b >> (7 - x) & 1 != 0; if xor { if on { self.set_dot(page, col * 8 + x, row * h + y, ink, true); } } else { self.set_dot(page, col * 8 + x, row * h + y, if on { ink } else { 0 }, false); } } }
    }
    fn put_char(&mut self, page: u32, col: u32, row: u32, c: u8, attr: Option<u8>) {
        if self.graphics() { return self.draw(page, col, row, c, attr.unwrap_or(7)); }
        let a = self.at(page, col, row); self.bus.write::<8>(a, c as u32); if let Some(t) = attr { self.bus.write::<8>(a + 1, t as u32); }
    }
    fn scroll(&mut self, up: bool, n: u32, attr: u8, (r0, c0): (u32, u32), (r1, c1): (u32, u32), page: u32) {
        let (cols, rows, h) = self.cell(); let (r1, c1) = (r1.min(rows - 1), c1.min(cols - 1)); if r0 > r1 || c0 > c1 { return; } let count = r1 - r0 + 1; let n = if n == 0 || n > count { count } else { n };
        for k in 0..count {
            let r = if up { r0 + k } else { r1 - k }; let from = if up { r + n } else { r.wrapping_sub(n) }; let there = k + n < count;
            if !self.graphics() { for c in c0..=c1 { let v = if there { let a = self.at(page, c, from); self.bus.read::<16>(a) } else { 0x20 | (attr as u32) << 8 }; let a = self.at(page, c, r); self.bus.write::<16>(a, v); } }
            else if matches!(self.b8(0x49), 4..=6 | 0x13) { for y in 0..h { for x in c0 * 8..c1 * 8 + 8 { let v = if there { self.get_dot(page, x, from * h + y) } else { attr }; self.set_dot(page, x, r * h + y, v, false); } } }
            else { let fill = (0..4).fold(0u32, |v, p| v | if attr >> p & 1 != 0 { 0xff << (8 * p) } else { 0 }); for y in 0..h { for c in c0..=c1 { let v = if there { self.bus.vga.mem[self.dot(page, c * 8, from * h + y)] } else { fill }; let a = self.dot(page, c * 8, r * h + y); self.bus.vga.mem[a] = v; } } }
        }
    }
    fn teletype(&mut self, c: u8, attr: Option<u8>, page: u32) {
        let (cols, rows, _) = self.cell(); let p = self.b16(0x50 + 2 * page as usize) as u32; let (mut col, mut row) = (p & 0xff, p >> 8);
        match c { 7 => return, 8 => col = col.saturating_sub(1), 10 => row += 1, 13 => col = 0, _ => { self.put_char(page, col, row, c, attr); col += 1; if col >= cols { col = 0; row += 1; } } }
        if row >= rows { let a = if self.graphics() { 0 } else { let a = self.at(page, col.min(cols - 1), rows - 1); self.bus.read::<8>(a + 1) as u8 }; self.scroll(true, 1, a, (0, 0), (rows - 1, cols - 1), page); row = rows - 1; }
        self.b16s(0x50 + 2 * page as usize, (row << 8 | col) as u16); if page == self.b8(0x62) as u32 { self.show_cursor(); }
    }

    pub fn video(&mut self) {
        let (f, al, bh, bl) = (self.ah(), self.al() as u8, self.reg::<8>(7), self.reg::<8>(3) as u8); let (cx, dx) = (self.r[CX] & 0xffff, self.r[DX] & 0xffff); let page = bh & 7;
        match f {
            0 => { self.set_mode(al); self.set::<8>(0, if al & 0x7f > 7 { 0x20 } else if al & 0x7f == 6 { 0x3f } else { 0x30 }); } 1 => self.shape(cx, false), 2 => { self.b16s(0x50 + 2 * page as usize, dx as u16); if page == self.b8(0x62) as u32 { self.show_cursor(); } }
            3 => { let v = self.b16(0x50 + 2 * page as usize); self.set::<16>(DX, v as u32); let c = self.b16(0x60); self.set::<16>(CX, c as u32); self.set_ax(0); } 4 => self.set_ah(0), 5 => self.set_page(al & 7),
            6 | 7 => { let p = self.b8(0x62) as u32; self.scroll(f == 6, al as u32, bh as u8, (cx >> 8, cx & 0xff), (dx >> 8, dx & 0xff), p) }
            8 => { let p = self.b16(0x50 + 2 * page as usize) as u32; let v = if self.graphics() { self.recognise(page, p & 0xff, p >> 8) } else { let a = self.at(page, p & 0xff, p >> 8); self.bus.read::<16>(a) }; self.set_ax(v); }
            9 | 0x0a => { let p = self.b16(0x50 + 2 * page as usize) as u32; let cols = self.b16(0x4a) as u32; let start = (p >> 8) * cols + (p & 0xff); for k in start..start + cx { if self.graphics() && k / cols > p >> 8 && false { break; } self.put_char(page, k % cols, k / cols, al, if f == 9 || self.graphics() { Some(bl) } else { None }); } }
            0x0b => { let m = self.b8(0x66); if bh == 0 { self.b8s(0x66, m & 0xe0 | bl & 0x1f); let c = bl & 15; let p = c & 7 | (c & 8) << 1; let v = &mut self.bus.vga; v.ac[0x11] = p; if self.b8(0x49) > 3 { self.bus.vga.ac[0] = p; } } else { self.b8s(0x66, m & 0xdf | (bl & 1) << 5); }
                if matches!(self.b8(0x49), 4 | 5) { let m = self.b8(0x66); let hi = (m & 0x10) | (m >> 5 & 1); for i in 1..4 { self.bus.vga.ac[i as usize] = i * 2 | hi & 0x10 | hi & 1; } } }
            0x0c => self.set_dot(page, cx, dx, if self.b8(0x49) == 0x13 { al } else { al & 0x7f }, al & 0x80 != 0 && self.b8(0x49) != 0x13), 0x0d => { let v = self.get_dot(page, cx, dx); self.set::<8>(0, v as u32); }
            0x0e => { let p = self.b8(0x62) as u32; self.teletype(al, if self.graphics() { Some(bl) } else { None }, p) } 0x0f => { let v = self.b8(0x49) as u32 | (self.b8(0x87) as u32 & 0x80) | (self.b16(0x4a) as u32) << 8; self.set_ax(v); let p = self.b8(0x62); self.set::<8>(7, p as u32); }
            0x10 => self.colours(al, bh as u8, bl, cx, dx), 0x11 => self.fonts(al, bh, bl, cx, dx), 0x12 => self.select(al, bl),
            0x13 => {
                let mut o = self.r[BP]; let saved = self.b16(0x50 + 2 * page as usize); self.b16s(0x50 + 2 * page as usize, dx as u16);
                for _ in 0..cx { let c = self.mem8(ES, o); o += 1; let a = if al & 2 != 0 { let a = self.mem8(ES, o); o += 1; a } else { bl }; self.teletype(c, Some(a), page); } if al & 1 == 0 { self.b16s(0x50 + 2 * page as usize, saved); if page == self.b8(0x62) as u32 { self.show_cursor(); } }
            }
            0x1a => { if al == 0 { self.set::<16>(BX, 8); } self.set::<8>(0, 0x1a); }
            0x1b if self.r[BX] & 0xffff == 0 => {
                let mut b = vec![STATE as u8, (STATE >> 8) as u8, 0, 0xf0]; for i in 0..30 { b.push(self.b8(0x49 + i)); } b.extend([self.b8(0x84) + 1, self.b8(0x85), self.b8(0x86), 8, 0, 0, 1, 8]); b.push(match self.lines() { 200 => 0, 350 => 1, _ => 2 }); b.extend([0, 0, 0x10, 0, 0, 0, 3, 0]); b.resize(64, 0);
                for (i, v) in b.into_iter().enumerate() { self.mem8s(ES, self.r[DI] + i as u32, v); } self.set::<8>(0, 0x1b);
            }
            _ => {}
        }
    }
    fn recognise(&mut self, page: u32, col: u32, row: u32) -> u32 {
        let h = self.b16(0x85) as u32; let shape: Vec<u8> = (0..h).map(|y| (0..8).fold(0, |b, x| b << 1 | (self.get_dot(page, col * 8 + x, row * h + y) != 0) as u8)).collect(); let c = (0..=255u8).find(|&c| (0..h).all(|y| self.glyph(c, y) == shape[y as usize])).unwrap_or(0); c as u32
    }
    fn colours(&mut self, al: u8, bh: u8, bl: u8, cx: u32, dx: u32) {
        let grey = self.b8(0x89) & 2 != 0; let _ = grey;
        match al {
            0 => self.bus.vga.ac[bl as usize & 31] = bh, 1 => self.bus.vga.ac[0x11] = bh, 2 => { for i in 0..16 { let v = self.mem8(ES, dx + i); self.bus.vga.ac[i as usize] = v; } let v = self.mem8(ES, dx + 16); self.bus.vga.ac[0x11] = v; } 3 => { let v = &mut self.bus.vga.ac[0x10]; *v = *v & !8 | (bl & 1) << 3; let m = self.b8(0x65); self.b8s(0x65, m & !0x20 | (bl & 1) << 5); }
            7 => { let v = self.bus.vga.ac[bl as usize & 31]; self.set::<8>(7, v as u32); } 8 => { let v = self.bus.vga.ac[0x11]; self.set::<8>(7, v as u32); } 9 => { for i in 0..17 { let v = self.bus.vga.ac[if i == 16 { 0x11 } else { i }]; self.mem8s(ES, dx + i as u32, v); } }
            0x10 => { let i = bl as usize * 3; self.bus.vga.dac[i] = (dx >> 8) as u8 & 63; self.bus.vga.dac[i + 1] = (cx >> 8) as u8 & 63; self.bus.vga.dac[i + 2] = cx as u8 & 63; }
            0x12 => { let first = (self.r[BX] & 0xff) * 3; for i in 0..cx * 3 { let v = self.mem8(ES, dx + i); self.bus.vga.dac[(first + i) as usize % 768] = v & 63; } } 0x13 => { let v = &mut self.bus.vga.ac; if bl == 0 { v[0x10] = v[0x10] & 0x7f | bh << 7; } else { v[0x14] = if v[0x10] & 0x80 != 0 { bh & 15 } else { bh << 2 & 12 }; } }
            0x15 => { let i = bl as usize * 3; let d = [self.bus.vga.dac[i], self.bus.vga.dac[i + 1], self.bus.vga.dac[i + 2]].map(u32::from); self.set::<8>(6, d[0]); self.set::<16>(CX, d[1] << 8 | d[2]); } 0x17 => { let first = (self.r[BX] & 0xff) * 3; for i in 0..cx * 3 { let v = self.bus.vga.dac[(first + i) as usize % 768]; self.mem8s(ES, dx + i, v); } }
            0x18 => self.bus.vga.dac_mask = bl, 0x19 => { let v = self.bus.vga.dac_mask; self.set::<8>(3, v as u32); } 0x1a => { let v = &self.bus.vga.ac; let (m, s) = (v[0x10] >> 7, v[0x14]); self.set::<16>(BX, (if m != 0 { s } else { s >> 2 } as u32) << 8 | m as u32); }
            0x1b => { let first = (self.r[BX] & 0xff) as usize; for i in first..first + cx as usize { let d = &mut self.bus.vga.dac[(i & 255) * 3..(i & 255) * 3 + 3]; let g = ((d[0] as u32 * 77 + d[1] as u32 * 151 + d[2] as u32 * 28 + 128) >> 8) as u8; d.fill(g); } } _ => {}
        }
    }
    fn fonts(&mut self, al: u8, bh: u32, bl: u8, cx: u32, dx: u32) {
        let own = ((self.s[ES] as u32) << 4) + (self.r[BP] & 0xffff); let rom = ROM as u32;
        match al {
            0 | 0x10 => { self.load_font(own, cx, dx, bl as u32, bh as u16); if al == 0x10 { self.fit(bh as u16); } } 1 | 0x11 => { self.load_font(rom + FONT14 as u32, 256, 0, bl as u32, 14); if al == 0x11 { self.fit(14); } } 2 | 0x12 => { self.load_font(rom + FONT8 as u32, 256, 0, bl as u32, 8); if al == 0x12 { self.fit(8); } } 4 | 0x14 => { self.load_font(rom + FONT16 as u32, 256, 0, bl as u32, 16); if al == 0x14 { self.fit(16); } }
            3 => self.bus.vga.seq[3] = bl,
            0x20 => { let (s, o) = (self.s[ES], self.r[BP] & 0xffff); self.vector(0x1f, s, o as usize); }
            0x21..=0x24 => { let (s, o, h) = match al { 0x21 => (self.s[ES], self.r[BP] as usize & 0xffff, cx as u16), 0x22 => (0xf000, FONT14, 14), 0x23 => (0xf000, FONT8, 8), _ => (0xf000, FONT16, 16) }; self.vector(0x43, s, o); self.b16s(0x85, h); self.b8s(0x84, match bl { 0 => dx as u8, 1 => 14, 2 => 25, _ => 43 }.wrapping_sub(1)); }
            0x30 => {
                let v = |c: &Cpu, n: usize| u32::from_le_bytes(c.bus.ram[n * 4..n * 4 + 4].try_into().unwrap()); let p = match bh { 0 => v(self, 0x1f), 1 => v(self, 0x43), 2 | 5 => 0xf000_0000 | FONT14 as u32, 3 => 0xf000_0000 | FONT8 as u32, 4 => 0xf000_0000 | (FONT8 + 1024) as u32, _ => 0xf000_0000 | FONT16 as u32 };
                self.set_seg(ES, (p >> 16) as u16); self.set::<16>(BP, p & 0xffff); let h = self.b16(0x85); self.set::<16>(CX, h as u32); let r = self.b8(0x84); self.set::<8>(DX, r as u32);
            }
            _ => {}
        }
    }
    fn select(&mut self, al: u8, bl: u8) {
        let done = |c: &mut Cpu| c.set::<8>(0, 0x12); let m = self.b8(0x89); let bit = |c: &mut Cpu, b: u8, on: bool| { c.b8s(0x89, if on { m | b } else { m & !b }); done(c) };
        match bl { 0x10 => { self.set::<16>(BX, 3); self.set::<16>(CX, 9); } 0x30 => { self.b8s(0x89, m & !0x90 | match al { 0 => 0x80, 1 => 0, _ => 0x10 }); done(self) } 0x31 => bit(self, 8, al != 0), 0x32 | 0x35 | 0x36 => done(self), 0x33 => bit(self, 2, al == 0), 0x34 => { let v = self.b8(0x87); self.b8s(0x87, v & !1 | al & 1); done(self) } _ => {} }
    }
}

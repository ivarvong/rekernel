// SPDX-License-Identifier: MIT
//! The BIOS, written for this machine. Each vector points at a few bytes of code in ROM that hand over to Rust with an instruction
//! which no processor has (0F 3F n, and only from the ROM). What a program may hook (the timer tick, the keyboard) is real code there.
use crate::cpu::*;
use crate::devices::{bcd, date, unbcd};
use crate::video;

pub const ROM: usize = 0xf0000; const STUBS: usize = 0x3000; const START: u16 = 0x5000;
pub const FONT16: usize = 0; pub const FONT8: usize = 0x1000; pub const FONT14: usize = 0x1800;
const FLOPPY: usize = 0x4000; const CONFIG: usize = 0x4010; const HARD: [usize; 2] = [0x4020, 0x4030]; pub const STATE: usize = 0x4040;
static FONT: &[u8; 6144] = include_bytes!("../../font/font.bin");

const PLAIN: &[u8; 0x39] = b"\x1b1234567890-=\x08\tqwertyuiop[]\r\0asdfghjkl;'`\0\\zxcvbnm,./\0*\0 ";
const SHIFT: &[u8; 0x39] = b"\x1b!@#$%^&*()_+\x08\0QWERTYUIOP{}\r\0ASDFGHJKL:\"~\0|ZXCVBNM<>?\0*\0 ";

fn stub(v: u8) -> Vec<u8> {
    let end = [0x50, 0xb0, 0x20, 0xe6, 0x20, 0x58, 0xcf]; // PUSH AX; MOV AL,20h; OUT 20h,AL; POP AX; IRET
    match v {
        0x08 => [&[0x0f, 0x3f, 8, 0xcd, 0x1c][..], &end].concat(),
        0x09 => vec![0x50, 0xe4, 0x60, 0xb4, 0x4f, 0xf9, 0xcd, 0x15, 0x73, 3, 0x0f, 0x3f, 9, 0xb0, 0x20, 0xe6, 0x20, 0x80, 0xfc, 1, 0x75, 2, 0xcd, 0x1b, 0x80, 0xfc, 2, 0x75, 2, 0xcd, 5, 0x58, 0xcf], // asks INT 15h first, and calls INT 1Bh for Break and INT 5 for Print Screen
        0x0a..=0x0f => end.to_vec(),
        0x75 => vec![0x50, 0x30, 0xc0, 0xe6, 0xf0, 0xb0, 0x20, 0xe6, 0xa0, 0xe6, 0x20, 0x58, 0xcd, 2, 0xcf], // the coprocessor: on to INT 2, as on an AT
        0x70..=0x77 => vec![0x50, 0xb0, 0x20, 0xe6, 0xa0, 0xe6, 0x20, 0x58, 0xcf],
        0x10..=0x1a if v != 0x18 || true => vec![0x0f, 0x3f, v, 0xcf, 0xfb, 0xf4, 0xeb, 0xf8], // IRET, and at 4 a way to wait: STI; HLT; back to the start
        _ => vec![0xcf],
    }
}

impl Cpu {
    pub fn install_rom(&mut self) {
        let r = &mut self.bus.ram; let mut put = |at: usize, b: &[u8]| r[ROM + at..ROM + at + b.len()].copy_from_slice(b);
        put(FONT16, &FONT[..4096]); put(FONT8, &FONT[4096..]); for c in 0..256 { put(FONT14 + c * 14, &FONT[c * 16 + 1..c * 16 + 15]); }
        for v in 0..=255u8 { put(STUBS + v as usize * 48, &stub(v)); }
        put(FLOPPY, &[0xaf, 2, 0x25, 2, 18, 0x1b, 0xff, 0x6c, 0xf6, 15, 8]); put(CONFIG, &[8, 0, 0xfc, 1, 0, 0x70, 0, 0, 0, 0]);
        put(STATE, &[0xff, 0xe0, 0x0f, 0, 0, 0, 0, 7, 2, 8, 0xff, 0x0e, 0, 0, 0x3f, 0]);
        put(START as usize, &[0x0f, 0x3f, 0xff, 0xcd, 0x19]); put(0xfff0, &[0xea, START as u8, (START >> 8) as u8, 0, 0xf0]); put(0xfff5, b"12/31/26"); put(0xfffe, &[0xfc]);
    }
    pub fn b8(&self, a: usize) -> u8 { self.bus.ram[0x400 + a] }
    pub fn b16(&self, a: usize) -> u16 { u16::from_le_bytes([self.b8(a), self.b8(a + 1)]) }
    pub fn b8s(&mut self, a: usize, v: u8) { self.bus.ram[0x400 + a] = v; }
    pub fn b16s(&mut self, a: usize, v: u16) { self.bus.ram[0x400 + a..0x402 + a].copy_from_slice(&v.to_le_bytes()); }
    fn b32(&self, a: usize) -> u32 { self.b16(a) as u32 | (self.b16(a + 2) as u32) << 16 }
    fn b32s(&mut self, a: usize, v: u32) { self.b16s(a, v as u16); self.b16s(a + 2, (v >> 16) as u16); }
    pub fn vector(&mut self, v: usize, seg: u16, off: usize) { self.bus.ram[v * 4..v * 4 + 2].copy_from_slice(&(off as u16).to_le_bytes()); self.bus.ram[v * 4 + 2..v * 4 + 4].copy_from_slice(&seg.to_le_bytes()); }
    pub fn ax(&self) -> u32 { self.r[AX] & 0xffff } pub fn ah(&self) -> u32 { self.reg::<8>(4) } pub fn al(&self) -> u32 { self.reg::<8>(0) }
    pub fn set_ax(&mut self, v: u32) { self.set::<16>(AX, v); } pub fn set_ah(&mut self, v: u32) { self.set::<8>(4, v); }
    /// Changes a flag in the copy that the IRET takes.
    fn answer(&mut self, flag: u32, on: bool) { let a = ((self.s[SS] as usize) << 4) + (self.r[SP].wrapping_add(4) & 0xffff) as usize; let f = self.bus.ram[a] as u32; self.bus.ram[a] = if on { f | flag } else { f & !flag } as u8; }
    fn carry(&mut self, on: bool) { self.answer(CF, on); }
    /// Waits for the next interrupt and comes back to this service.
    fn later(&mut self) { self.ip = self.ip - 3 + 4; }
    pub fn mem8(&mut self, seg: usize, off: u32) -> u8 { self.bus.read::<8>(((self.s[seg] as u32) << 4) + (off & 0xffff)) as u8 }
    pub fn mem8s(&mut self, seg: usize, off: u32, v: u8) { self.bus.write::<8>(((self.s[seg] as u32) << 4) + (off & 0xffff), v as u32) }

    pub fn service(&mut self) -> R {
        if self.s[CS] != 0xf000 { return Err(UD); } let n = self.bus.fetch::<8>(ROM as u32 + self.ip) as u8; self.ip += 1; self.bus.now = self.time();
        match n {
            0x08 => { let t = self.b32(0x6c) + 1; if t >= 0x1800b0 { self.b32s(0x6c, 0); self.b8s(0x70, 1); } else { self.b32s(0x6c, t); } }
            0x09 => self.key(), 0x10 => self.video(), 0x11 => { let v = self.b16(0x10); self.set_ax(v as u32); } 0x12 => { let v = self.b16(0x13); self.set_ax(v as u32); }
            0x13 => self.disk(), 0x14 => self.set_ax(0x8000), 0x15 => self.system(), 0x16 => self.keyboard(), 0x17 => self.print(), 0x1a => self.clock(),
            0x18 => self.stop = Some("nothing to boot from".into()), 0x19 => self.boot(), 0xff => self.post(), _ => {}
        }
        Ok(())
    }

    fn post(&mut self) {
        let r = &mut self.bus.ram; r[..0xa0000].fill(0); let ds = self.s;
        for v in 0..0x78usize { if (0x60..0x68).contains(&v) { continue; } self.vector(v, 0xf000, STUBS + v * 48); }
        self.vector(0x1d, 0xf000, video::PARAMETERS); self.vector(0x1e, 0xf000, FLOPPY); self.vector(0x1f, 0xf000, FONT8 + 1024); self.vector(0x43, 0xf000, FONT16); self.vector(0x41, 0xf000, HARD[0]); self.vector(0x46, 0xf000, HARD[1]); let _ = ds;
        let b = &mut self.bus; for (p, v) in [(0x20, 0x11), (0xa0, 0x11), (0x21, 8), (0xa1, 0x70), (0x21, 4), (0xa1, 2), (0x21, 1), (0xa1, 1), (0x21, 0xb8), (0xa1, 0x9f), (0x43, 0x36), (0x40, 0), (0x40, 0), (0x43, 0xb6), (0x42, 0x33), (0x42, 5)] { b.port_out::<8>(p, v); }
        let floppies = (0..2).filter(|&i| self.bus.disks[i].is_some()).count() as u16; let hard = (2..4).filter(|&i| self.bus.disks[i].is_some()).count() as u8;
        self.b16s(0x10, 0x4020 | if floppies > 0 { 1 | (floppies - 1) << 6 } else { 0 } | (self.fpu.present as u16) << 1); self.b16s(0x13, 640); self.b16s(8, 0x378); self.b8s(0x78, 20); self.b8s(0x75, hard);
        self.b16s(0x1a, 0x1e); self.b16s(0x1c, 0x1e); self.b16s(0x80, 0x1e); self.b16s(0x82, 0x3e); self.b8s(0x96, 0x10);
        for i in 0..2 { if let Some(d) = &self.bus.disks[2 + i] { let mut t = [0u8; 16]; t[..2].copy_from_slice(&(d.cylinders as u16).to_le_bytes()); t[2] = d.heads as u8; t[8] = if d.heads > 8 { 8 } else { 0 }; t[14] = d.sectors as u8; let a = ROM + HARD[i]; self.bus.ram[a..a + 16].copy_from_slice(&t); } }
        let kind = |d: &Option<crate::devices::Disk>| d.as_ref().map_or(0, |d| d.kind); let c = &mut self.bus.clock.ram; c[0x10] = kind(&self.bus.disks[0]) << 4 | kind(&self.bus.disks[1]); c[0x12] = if hard > 0 { 0xf0 } else { 0 }; c[0x14] = 0x20; c[0x15] = 0x80; c[0x16] = 2;
        let t = self.bus.clock.seconds(self.bus.now).rem_euclid(86400) as u64 * 1_000 + self.bus.now % 1_000_000_000 / 1_000_000; self.b32s(0x6c, (t * 1_193_182 / 65_536_000) as u32);
        self.set_mode(3); self.set_seg(SS, 0); self.r[SP] = 0x400 - 2; for s in [DS, ES] { self.set_seg(s, 0); } self.set_flags(IF);
    }
    fn boot(&mut self) {
        self.set_flags(IF); self.bus.reset = false;
        for (i, drive) in [(0, 0u32), (2, 0x80)] {
            let Some(d) = &self.bus.disks[i] else { continue }; if d.data.len() < 512 || d.data[510..512] != [0x55, 0xaa] { continue; } let s: [u8; 512] = d.data[..512].try_into().unwrap();
            self.bus.ram[0x7c00..0x7e00].copy_from_slice(&s); self.r[DX] = drive; for g in [DS, ES, SS] { self.set_seg(g, 0); } self.r[SP] = 0x7c00; self.set_seg(CS, 0); self.ip = 0x7c00; return;
        }
        self.stop = Some("no disk with a boot sector".into());
    }

    // ---- INT 13h
    fn disk(&mut self) {
        let f = self.ah(); let dl = self.reg::<8>(DX); let i = match dl { 0 | 1 => dl as usize, 0x80 | 0x81 => dl as usize - 0x80 + 2, _ => 9 }; let last = if dl < 0x80 { 0x41 } else { 0x74 };
        let done = |c: &mut Cpu, e: u8| { c.b8s(last, e); c.set_ah(e as u32); c.carry(e != 0); };
        if f == 1 { let e = self.b8(last); self.set_ah(e as u32); return self.carry(e != 0); } if f == 0 { return done(self, 0); }
        let Some((cyl, heads, spt, floppy, kind, len)) = self.bus.disks.get(i).and_then(|d| d.as_ref()).map(|d| (d.cylinders, d.heads, d.sectors, d.floppy, d.kind, d.data.len() as u64 / 512)) else {
            if f == 0x15 { self.set_ah(0); self.carry(false); return; } if f == 8 && dl < 0x80 { self.set::<8>(BX, 0); self.r[CX] = 0; self.set::<16>(DX, self.b16(0x10) as u32 >> 6 & 1); self.carry(false); return self.set_ah(0); } return done(self, if dl < 0x80 { 0x80 } else { 1 });
        };
        match f {
            2 | 3 | 4 => {
                let (cx, dh) = (self.r[CX], self.reg::<8>(6)); let (c, s) = (cx >> 8 & 0xff | (cx & 0xc0) << 2, cx & 63); let n = self.al();
                if s == 0 || s > spt || dh >= heads || c >= cyl.max((len / (heads * spt) as u64) as u32) || n == 0 { self.set::<8>(0, 0); return done(self, if n == 0 { 1 } else { 4 }); }
                let lba = ((c * heads + dh) * spt + s - 1) as u64; let to = ((self.s[ES] as u32) << 4) + (self.r[BX] & 0xffff);
                if f != 4 && (self.r[BX] & 0xffff) + n * 512 > 0x10000 { self.set::<8>(0, 0); return done(self, 9); } let e = self.transfer(i, lba, n, to, f); if e != 0 { self.set::<8>(0, 0); } done(self, e)
            }
            5 => { if floppy { let (cx, dh) = (self.r[CX], self.reg::<8>(6)); let at = ((cx >> 8 & 0xff | (cx & 0xc0) << 2) * heads + dh) * spt; let d = self.bus.disks[i].as_mut().unwrap(); let a = at as usize * 512; let b = (a + spt as usize * 512).min(d.data.len()); if a < b { d.data[a..b].fill(0xf6); } } done(self, 0) }
            8 => {
                let c = cyl.min(1024) - 1; self.set::<16>(CX, (c & 0xff) << 8 | c >> 2 & 0xc0 | spt); let n = if floppy { self.bus.disks[..2].iter().flatten().count() } else { self.bus.disks[2..].iter().flatten().count() }; self.set::<16>(DX, (heads - 1) << 8 | n as u32);
                if floppy { self.set::<8>(BX, kind as u32); self.set_seg(ES, 0xf000); self.set::<16>(DI, FLOPPY as u32); } self.set::<8>(0, 0); done(self, 0)
            }
            0x15 => { self.set_ah(if floppy { 2 } else { 3 }); if !floppy { self.set::<16>(CX, (len >> 16) as u32); self.set::<16>(DX, len as u32); } self.carry(false); }
            0x16 => { let d = self.bus.disks[i].as_mut().unwrap(); let c = d.floppy && std::mem::take(&mut d.changed); done(self, if c { 6 } else { 0 }) }
            0x41 if !floppy && self.r[BX] & 0xffff == 0x55aa => { self.set::<16>(BX, 0xaa55); self.set::<16>(CX, 1); self.set_ah(0x21); self.carry(false); }
            0x42 | 0x43 | 0x44 if !floppy => {
                let p: Vec<u32> = (0..16).map(|k| self.mem8(DS, self.r[SI] + k) as u32).collect(); let w = |k: usize| p[k] | p[k + 1] << 8; let lba = (w(8) | w(10) << 16) as u64; let n = w(2);
                let e = self.transfer(i, lba, n, (w(6) << 4) + w(4), f - 0x40); done(self, e)
            }
            0x48 if !floppy => { let mut b = vec![]; b.extend(26u16.to_le_bytes()); b.extend(2u16.to_le_bytes()); for v in [cyl, heads, spt] { b.extend(v.to_le_bytes()); } b.extend(len.to_le_bytes()); b.extend(512u16.to_le_bytes()); for (k, v) in b.into_iter().enumerate() { self.mem8s(DS, self.r[SI] + k as u32, v); } done(self, 0) }
            0x09 | 0x0c | 0x0d | 0x10 | 0x11 | 0x14 | 0x17 | 0x18 | 0x47 => { if f == 0x18 { self.set_seg(ES, 0xf000); self.set::<16>(DI, FLOPPY as u32); } done(self, 0) }
            _ => done(self, 1),
        }
    }
    /// Moves sectors. The time that it takes comes from the seed. what: 2 read, 3 write, 4 verify.
    fn transfer(&mut self, i: usize, lba: u64, n: u32, to: u32, what: u32) -> u8 {
        let b = &mut self.bus; let d = b.disks[i].as_mut().unwrap(); let len = n as usize * 512; let at = lba as usize * 512; if at + len > d.data.len() { return 4; }
        let took = if d.floppy { 2_000_000 + b.luck.below(4_000_000) } else { 200_000 + b.luck.below(800_000) } + n as u64 * 50_000; b.requests += 1; let took = took + (b.requests == b.plant) as u64;
        if what == 3 { b.writes.push([b.now, i as u64, lba, n as u64]); if b.fail_left > 0 && b.fail_disk as usize == i && (lba..lba + n as u64).contains(&b.fail_sector) { b.fail_left -= 1; self.wait(took); return 0x10; } }
        let mut v = std::mem::take(&mut b.disks[i].as_mut().unwrap().data);
        match what { 2 => if to as usize + len < 0xa0000 { b.ram[to as usize..to as usize + len].copy_from_slice(&v[at..at + len]); } else { for k in 0..len { b.write::<8>(to + k as u32, v[at + k] as u32); } }, 3 => for k in 0..len { v[at + k] = b.read::<8>(to + k as u32) as u8; }, _ => {} }
        b.disks[i].as_mut().unwrap().data = v; self.wait(took); 0
    }

    // ---- INT 15h, 17h, 1Ah
    fn system(&mut self) {
        match self.ah() {
            0x4f => {} // the key stays as it is, and so does the carry
            0x24 => { match self.al() { 0 => self.bus.keys.a20 = false, 1 => self.bus.keys.a20 = true, 2 => { let v = self.bus.keys.a20; self.set::<8>(0, v as u32); } 3 => self.set::<16>(BX, 3), _ => { self.set_ah(0x86); return self.carry(true); } } self.set_ah(0); self.carry(false); }
            0x86 => { let us = (self.r[CX] as u64 & 0xffff) << 16 | self.r[DX] as u64 & 0xffff; self.wait(us * 1000); self.carry(false); }
            0x87 => { self.set_ah(3); self.carry(true); } 0x88 => { self.set_ax(0); self.carry(false); } // no memory above the first megabyte
            0x80..=0x82 | 0x85 | 0x90 | 0x91 => { self.set_ah(0); self.carry(false); }
            0xc0 => { self.set_seg(ES, 0xf000); self.set::<16>(BX, CONFIG as u32); self.set_ah(0); self.carry(false); }
            _ => { self.set_ah(0x86); self.carry(true); }
        }
    }
    fn print(&mut self) { if self.r[DX] & 0xffff != 0 { return self.set_ah(1); } match self.ah() { 0 => { let c = self.al() as u8; self.bus.printer.push(c); self.set_ah(0x90); } _ => self.set_ah(0x90) } }
    fn clock(&mut self) {
        let now = self.bus.now; let s = self.bus.clock.seconds(now); let t = s.rem_euclid(86400) as u32; let (y, m, d) = date(s.div_euclid(86400)); let hi = |v: u8| (v as u32) << 8;
        match self.ah() {
            0 => { let t = self.b32(0x6c); self.set::<16>(CX, t >> 16); self.set::<16>(DX, t); let v = self.b8(0x70); self.set::<8>(0, v as u32); self.b8s(0x70, 0); }
            1 => { let t = (self.r[CX] & 0xffff) << 16 | self.r[DX] & 0xffff; self.b32s(0x6c, t); self.b8s(0x70, 0); self.set_ah(0); }
            2 => { self.set::<16>(CX, hi(bcd(t / 3600)) | bcd(t / 60 % 60) as u32); self.set::<16>(DX, hi(bcd(t % 60))); self.carry(false); }
            3 => { let (c, d) = (self.r[CX], self.r[DX]); self.bus.clock.set_time(unbcd((c >> 8) as u8) % 24, unbcd(c as u8) % 60, unbcd((d >> 8) as u8) % 60, now); self.carry(false); }
            4 => { self.set::<16>(CX, hi(bcd((y / 100) as u32)) | bcd((y % 100) as u32) as u32); self.set::<16>(DX, hi(bcd(m)) | bcd(d) as u32); self.carry(false); }
            5 => { let (c, d) = (self.r[CX], self.r[DX]); self.bus.clock.set_date(unbcd((c >> 8) as u8) as i64 * 100 + unbcd(c as u8) as i64, unbcd((d >> 8) as u8).clamp(1, 12), unbcd(d as u8).clamp(1, 31), now); self.carry(false); }
            _ => self.carry(true),
        }
    }

    // ---- The keyboard: INT 9 puts keys into the buffer at 40:1E, INT 16h takes them out.
    fn store_key(&mut self, code: u8, scan: u8) { let t = self.b16(0x1c); let n = if t + 2 >= self.b16(0x82) { self.b16(0x80) } else { t + 2 }; if n == self.b16(0x1a) { return; } self.b8s(t as usize, code); self.b8s(t as usize + 1, scan); self.b16s(0x1c, n); }
    /// A byte from the keyboard, in AL. Leaves 1 in AH for Break, 2 for Print Screen.
    fn key(&mut self) {
        self.starved = 0; let c = self.al() as u8; self.set_ah(0); let ext = self.b8(0x96) & 2 != 0; if c == 0xe0 { let v = self.b8(0x96) | 2; return self.b8s(0x96, v); } let v = self.b8(0x96) & !2; self.b8s(0x96, v);
        let (up, s) = (c & 0x80 != 0, c & 0x7f); let f = self.b8(0x17); let held = match s { 0x2a if !ext => 2, 0x36 if !ext => 1, 0x1d => 4, 0x38 => 8, _ => 0 };
        if held != 0 { self.b8s(0x17, if up { f & !held } else { f | held }); if s == 0x38 && up { let n = self.b8(0x19); if n != 0 { self.b8s(0x19, 0); self.store_key(n, 0); } } if s == 0x1d && !ext { let v = self.b8(0x18); self.b8s(0x18, if up { v & !1 } else { v | 1 }); } return; } if ext && matches!(s, 0x2a | 0x36) { return; }
        let (ctrl, alt, shift) = (f & 4 != 0, f & 8 != 0, f & 3 != 0); let lock = match s { 0x46 if !ctrl => 16, 0x45 if !ctrl => 32, 0x3a => 64, 0x52 if !shift && !alt && !ctrl && (ext || f & 32 == 0) => 128, _ => 0 };
        if lock != 0 { if !up { self.b8s(0x17, f ^ lock); } if lock != 128 { return; } } if up { return; }
        if s == 0x46 && ctrl { let b = self.b8(0x71) | 0x80; self.b8s(0x71, b); let h = self.b16(0x80); self.b16s(0x1a, h); self.b16s(0x1c, h); self.store_key(0, 0); return self.set_ah(1); } // Ctrl+Break
        if ext && s == 0x37 { if ctrl { self.store_key(0, 0x72); } else { self.set_ah(2); } return; } if s == 0x53 && ctrl && alt { self.bus.reset = true; return; }
        let pad = (0x47..=0x53).contains(&s); let i = s as usize;
        let (code, scan) = if pad && !matches!(s, 0x4a | 0x4e) {
            let digit = b"789-456+1230."[i - 0x47];
            if alt && !ext { if digit.is_ascii_digit() { let n = self.b8(0x19).wrapping_mul(10).wrapping_add(digit - 48); self.b8s(0x19, n); } return; }
            let e = if ext { 0xe0 } else { 0 };
            if alt { (0, [0x97, 0x98, 0x99, 0, 0x9b, 0, 0x9d, 0, 0x9f, 0xa0, 0xa1, 0xa2, 0xa3][i - 0x47]) } else if ctrl { (e, [0x77, 0x8d, 0x84, 0x8e, 0x73, 0x8f, 0x74, 0x90, 0x75, 0x91, 0x76, 0x92, 0x93][i - 0x47]) }
            else if !ext && (f & 32 != 0) != shift { (digit, s) } else if s == 0x4c { (0, 0x4c) } else { (e, s) }
        } else { match s {
            0x3b..=0x44 => (0, s + if alt { 0x2d } else if ctrl { 0x23 } else if shift { 0x19 } else { 0 }), 0x57 | 0x58 => (0, s - 0x57 + if alt { 0x8b } else if ctrl { 0x89 } else if shift { 0x87 } else { 0x85 }),
            0x4a | 0x4e => { let c = if s == 0x4a { b'-' } else { b'+' }; if alt { (0, s) } else if ctrl { (0, if s == 0x4a { 0x8e } else { 0x90 }) } else { (c, s) } }
            0x56 => (if shift { b'|' } else { b'\\' }, s),
            1..=0x39 => {
                let (p, h) = (PLAIN[i - 1], SHIFT[i - 1]);
                if ext && s == 0x35 { if ctrl { (0, 0x95) } else if alt { (0, 0xa4) } else { (0xe0, b'/' ) } } else if ext && s == 0x1c { if ctrl { (10, 0xe0) } else if alt { (0, 0xa6) } else { (13, 0xe0) } }
                else if alt { match s { 0x39 => (b' ', s), 2..=0x0d => (0, s + 0x76), 0x0f => (0, 0xa5), 0x37 => (0, s), _ => (0, s) } }
                else if ctrl { match s { 0x37 => (0, 0x96), 1 => (0x1b, 1), 3 => (0, 3), 7 => (0x1e, 7), 0x0c => (0x1f, 0x0c), 0x0e => (0x7f, 0x0e), 0x0f => (0, 0x94), 0x1a => (0x1b, s), 0x1b => (0x1d, s), 0x1c => (10, s), 0x2b => (0x1c, s), 0x39 => (b' ', s), _ if p.is_ascii_lowercase() => (p & 31, s), _ => return } }
                else if s == 0x0f { (if shift { 0 } else { 9 }, s) } else { let up = shift != (f & 64 != 0 && p.is_ascii_lowercase()); (if up { h } else { p }, s) }
            }
            _ => return,
        } };
        if ext && s == 0x35 && !ctrl && !alt { return self.store_key(b'/', 0xe0); }
        if code == 0 && scan == 0 { return; } self.store_key(code, scan);
    }
    fn keyboard(&mut self) {
        let f = self.ah();
        match f {
            0 | 0x10 | 1 | 0x11 => loop {
                let h = self.b16(0x1a); if h == self.b16(0x1c) { self.starved = self.starved.saturating_add(1); if f & 1 == 0 { self.starved = self.starved.max(1 << 20); self.later(); } else { self.answer(ZF, true); } return; }
                let mut k = self.b16(h as usize); let next = if h + 2 >= self.b16(0x82) { self.b16(0x80) } else { h + 2 };
                if f < 0x10 { // programs that don't know the larger keyboard don't see its keys
                    let (c, s) = (k as u8, (k >> 8) as u8); if c == 0xe0 && s != 0 { k &= 0xff00; } else if s == 0xe0 { k = c as u16 | if c == b'/' { 0x3500 } else { 0x1c00 }; } else if c == 0 && s > 0x84 { self.b16s(0x1a, next); continue; }
                }
                self.starved = 0; self.set_ax(k as u32); if f & 1 == 0 { self.b16s(0x1a, next); } else { self.answer(ZF, false); } return;
            },
            2 => { let v = self.b8(0x17); self.set::<8>(0, v as u32); } 0x12 => { let v = self.b8(0x17) as u32 | (self.b8(0x18) as u32) << 8; self.set_ax(v); }
            5 => { let t = self.b16(0x1c); let c = self.r[CX]; self.store_key(c as u8, (c >> 8) as u8); let full = t == self.b16(0x1c); self.set::<8>(0, full as u32); } 9 => self.set::<8>(0, 0x20), _ => {}
        }
    }
}

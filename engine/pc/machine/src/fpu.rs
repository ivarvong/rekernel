// SPDX-License-Identifier: MIT
//! An 80387: its stack, its control and status words, and what each instruction does with them. The arithmetic is in f80.rs.
use crate::cpu::*;
use crate::f80::{self as m, Res, Round, DE, F, IE, NAN, OE, PE, UE};

const STACK_FAULT: u32 = 0x40; const SUMMARY: u32 = 0x80; const BUSY: u32 = 0x8000;
const C0: u32 = 0x100; const C1: u32 = 0x200; const C2: u32 = 0x400; const C3: u32 = 0x4000;

pub struct Fpu {
    pub present: bool,
    pub r: [F; 8], // the registers by number, not by place on the stack
    pub used: u8, // a bit for each register that isn't empty
    pub top: usize, pub cw: u32, pub sw: u32, // sw without the top
    pub at: u32, pub data: u32, pub op: u32, // the last instruction that computed something: its address, its operand's, its opcode
}
impl Fpu {
    pub fn new(present: bool) -> Fpu { Fpu { present, r: [F::zero(false); 8], used: 0, top: 0, cw: 0x37f, sw: 0, at: 0, data: 0, op: 0 } }
    pub fn init(&mut self) { *self = Fpu { r: self.r, ..Fpu::new(self.present) }; }
    pub fn status(&self) -> u32 { self.sw | (self.top as u32) << 11 }
    pub fn set_status(&mut self, v: u32) { self.top = (v >> 11 & 7) as usize; self.sw = v & 0x477f; self.summary(); }
    pub fn set_control(&mut self, v: u32) { self.cw = v & 0x1f7f | 0x40; self.summary(); }
    fn summary(&mut self) { if self.sw & !self.cw & 0x3f != 0 { self.sw |= SUMMARY | BUSY } else { self.sw &= !(SUMMARY | BUSY) } }
    pub fn failed(&self) -> bool { self.sw & SUMMARY != 0 }
    pub fn tags(&self) -> u32 { (0..8).fold(0, |t, i| t | if self.used >> i & 1 == 0 { 3 } else { match self.r[i].kind() { m::Kind::Zero => 1, m::Kind::Normal => 0, _ => 2 } } << (2 * i)) }
    pub fn set_tags(&mut self, v: u32) { self.used = (0..8).fold(0, |u, i| u | ((v >> (2 * i) & 3 != 3) as u8) << i); }
    fn round(&self) -> Round { Round { bits: match self.cw >> 8 & 3 { 0 => 24, 2 => 53, _ => 64 }, mode: self.cw >> 10 & 3, masks: self.cw & 63 } }
    fn full(&self) -> Round { Round { bits: 64, ..self.round() } }
    fn i(&self, i: usize) -> usize { self.top + i & 7 }
    fn has(&self, i: usize) -> bool { self.used >> self.i(i) & 1 != 0 }
    pub fn st(&self, i: usize) -> F { self.r[self.i(i)] }
    fn put(&mut self, i: usize, v: F) { let k = self.i(i); self.r[k] = v; self.used |= 1 << k; }
    fn pop(&mut self) { self.used &= !(1 << self.top); self.top = self.top + 1 & 7; }
    fn flag(&mut self, bit: u32, on: bool) { if on { self.sw |= bit } else { self.sw &= !bit } }
    /// Notes exceptions. False: one of them isn't masked and keeps the result from being stored.
    fn raise(&mut self, f: u32) -> bool { self.sw |= f; self.summary(); f & !self.cw & 7 == 0 }
    /// A register was missing or in the way. True: masked, so the answer is the indefinite number.
    fn stack_fault(&mut self, over: bool) -> bool { self.flag(C1, over); self.raise(IE | STACK_FAULT) }
    pub fn push(&mut self, v: F, f: u32) {
        self.flag(C1, false); let k = self.top + 7 & 7;
        if self.used >> k & 1 != 0 { if self.stack_fault(true) { self.top = k; self.put(0, NAN); } return; }
        if self.raise(f) || f == DE { self.top = k; self.put(0, v); } // a denormal is loaded even if that exception isn't masked
    }
    fn store(&mut self, to: usize, (v, f, up): Res, pops: u32) { self.flag(C1, up); if self.raise(f) { self.put(to, v); for _ in 0..pops { self.pop(); } } }
    /// K: 0 add, 1 multiply, 4 subtract, 5 subtract from, 6 divide, 7 divide into.
    fn arith(&mut self, k: usize, to: usize, a: F, b: F, pops: u32) { let r = self.round(); let v = match k { 0 => m::add(a, b, r), 1 => m::mul(a, b, r), 4 => m::sub(a, b, r), 5 => m::sub(b, a, r), 6 => m::div(a, b, r), _ => m::div(b, a, r) }; self.store(to, v, pops); }
    fn compare(&mut self, b: Option<F>, calm: bool, pops: u32) {
        self.flag(C1, false); let mut bits = C0 | C2 | C3; let mut go;
        match b { Some(b) if self.has(0) => { let (o, f) = m::compare(self.st(0), b, calm); go = self.raise(f); bits = match o { None => bits, Some(o) => match o as i8 { -1 => C0, 0 => C3, _ => 0 } }; if f & !self.cw & IE != 0 { go = false; } } _ => go = self.stack_fault(false) }
        self.sw = self.sw & !(C0 | C2 | C3) | bits; if go { for _ in 0..pops { self.pop(); } }
    }
    fn both(&self, i: usize) -> bool { self.has(0) && self.has(i) }

    /// Instructions with a register. `op` is the first byte, `b` the second.
    fn registers(&mut self, op: u8, b: u8) {
        let i = (b & 7) as usize; let k = (b >> 3 & 7) as usize;
        match (op, b) {
            (0xd8, _) if k == 2 || k == 3 => { let v = self.has(i).then(|| self.st(i)); self.compare(v, false, k as u32 - 2) }
            (0xd8, _) => { let (a, c) = (self.st(0), self.st(i)); if self.both(i) { self.arith(k, 0, a, c, 0) } else if self.stack_fault(false) { self.put(0, NAN) } }
            (0xdc, _) | (0xde, _) if k != 2 && k != 3 => { // here the subtractions and divisions are the other way round
                let pops = (op == 0xde) as u32; let (a, c) = (self.st(i), self.st(0)); let k = if k > 3 { k ^ 1 } else { k };
                if self.both(i) { self.arith(k, i, a, c, pops) } else if self.stack_fault(false) { self.put(i, NAN); for _ in 0..pops { self.pop() } }
            }
            (0xdc, _) => { let v = self.has(i).then(|| self.st(i)); self.compare(v, false, k as u32 - 2) }
            (0xde, 0xd9) => { let v = self.has(1).then(|| self.st(1)); self.compare(v, false, 2) }
            (0xde, 0xd0..=0xd7) => { let v = self.has(i).then(|| self.st(i)); self.compare(v, false, 1) }
            (0xda, 0xe9) => { let v = self.has(1).then(|| self.st(1)); self.compare(v, true, 2) }
            (0xdd, 0xe0..=0xef) => { let v = self.has(i).then(|| self.st(i)); self.compare(v, true, (b >= 0xe8) as u32) }
            (0xd9, 0xc0..=0xc7) => { if self.has(i) { let v = self.st(i); self.push(v, 0) } else if self.stack_fault(false) { self.top = self.top + 7 & 7; self.put(0, NAN) } }
            (0xd9, 0xc8..=0xcf) | (0xdd, 0xc8..=0xcf) | (0xdf, 0xc8..=0xcf) => {
                self.flag(C1, false); if !self.both(i) { if !self.stack_fault(false) { return; } for k in [0, i] { if !self.has(k) { self.put(k, NAN) } } } let (a, c) = (self.st(0), self.st(i)); self.put(0, c); self.put(i, a);
            }
            (0xd9, 0xd0) => {}
            (0xd9, 0xd8..=0xdf) => { self.flag(C1, false); if self.has(0) { let v = self.st(0); self.put(i, v); } self.pop() } // FSTP1, which doesn't mind an empty register
            (0xdd, 0xd0..=0xdf) | (0xdf, 0xd0..=0xdf) => {
                self.flag(C1, false); let v = if self.has(0) { self.st(0) } else if self.stack_fault(false) { NAN } else { return }; self.put(i, v); if !(op == 0xdd && b < 0xd8) { self.pop() }
            }
            (0xdd, 0xc0..=0xc7) => { self.flag(C1, false); let k = self.i(i); self.used &= !(1 << k) }
            (0xdf, 0xc0..=0xc7) => { self.flag(C1, false); let k = self.i(i); self.used &= !(1 << k); self.pop() }
            (0xd9, _) => self.other(b),
            _ => {}
        }
    }
    fn other(&mut self, b: u8) {
        let r = self.full(); let a = self.st(0); let y = self.st(1);
        match b {
            0xe5 => { // FXAM looks at any register, empty or not
                self.sw &= !(C0 | C1 | C2 | C3); self.flag(C1, a.neg());
                self.sw |= if !self.has(0) { C0 | C3 } else { match a.kind() { m::Kind::Bad => 0, m::Kind::Quiet | m::Kind::Signal => C0, m::Kind::Normal => C2, m::Kind::Inf => C0 | C2, m::Kind::Zero => C3, m::Kind::Denormal => C2 | C3 } }; return;
            }
            0xe8..=0xee => { let v = m::constant((b - 0xe8) as usize, r.mode); return self.push(v, 0); }
            0xf6 => { self.flag(C1, false); self.top = self.top + 7 & 7; return; }
            0xf7 => { self.flag(C1, false); self.top = self.top + 1 & 7; return; }
            0xe4 => return self.compare(Some(F::zero(false)), false, 0),
            _ => {}
        }
        let two = matches!(b, 0xf1 | 0xf3 | 0xf5 | 0xf8 | 0xf9 | 0xfd); let to = matches!(b, 0xf1 | 0xf3 | 0xf9) as usize;
        if !self.has(0) || two && !self.has(1) {
            if matches!(b, 0xe0 | 0xe1 | 0xf0..=0xff) {
                if matches!(b, 0xf2 | 0xf5 | 0xf8 | 0xfb | 0xfe | 0xff) { self.flag(C2, false); }
                if !self.stack_fault(false) { return; } self.put(to, NAN); if to == 1 { self.pop(); }
                if matches!(b, 0xf2 | 0xf4 | 0xfb) { self.sw &= !(C1 | if b == 0xf4 { 0 } else { C2 }); self.top = self.top + 7 & 7; self.put(0, NAN); }
            }
            return;
        }
        match b {
            0xe0 => { self.flag(C1, false); self.put(0, a.flip()) } 0xe1 => { self.flag(C1, false); self.put(0, F { se: a.se & 0x7fff, m: a.m }) }
            0xf0 => self.store(0, m::f2xm1(a, r), 0), 0xf1 => self.store(1, m::fyl2x(a, y, r), 1), 0xf3 => self.store(1, m::fpatan(a, y, r), 1), 0xf9 => self.store(1, m::fyl2xp1(a, y, r), 1),
            0xfa => { let p = self.round(); self.store(0, m::sqrt(a, p), 0) } 0xfc => self.store(0, m::round_int(a, r), 0), 0xfd => self.store(0, m::scale(a, y, r), 0),
            0xf4 => { self.flag(C1, false); let k = self.top + 7 & 7; if self.used >> k & 1 != 0 { if self.stack_fault(true) { self.put(0, NAN); self.top = k; self.put(0, NAN); } return; } let (e, s, f) = m::extract(a); if self.raise(f) { self.put(0, e); self.top = k; self.put(0, s); } }
            0xf5 | 0xf8 => { self.sw &= !(C1 | C2); let (v, f, q) = m::rem(a, y, b == 0xf5, r); if self.raise(f) { self.put(0, v); match q { _ if f & IE != 0 || v.is_nan() => {} None => self.sw = self.sw & !(C0 | C3) | C2, Some(q) => { self.flag(C1, q & 1 != 0); self.flag(C3, q & 2 != 0); self.flag(C0, q & 4 != 0); } } } }
            0xf2 | 0xfb | 0xfe | 0xff => {
                self.sw &= !(C1 | C2); let pushes = b == 0xf2 || b == 0xfb; let k = self.top + 7 & 7; if pushes && self.used >> k & 1 != 0 { if self.stack_fault(true) { self.put(0, NAN); self.top = k; self.put(0, NAN); } return; }
                let v = match b { 0xf2 => m::tan(a, r), 0xff => m::cos(a, r), _ => m::sin(a, r) }; let Some(v) = v else { self.sw |= C2; return };
                if !pushes { return self.store(0, v, 0); }
                let odd = v.0.is_nan(); let w = if b == 0xf2 { (if odd { v.0 } else { m::ONE }, 0, v.2) } else { m::cos(a, r).unwrap() };
                self.flag(C1, w.2); if self.raise(v.1 | w.1) { self.put(0, v.0); self.top = k; self.put(0, w.0); }
            }
            _ => {}
        }
    }
    fn bcd(&self, v: F) -> ([u8; 10], u32, bool) {
        let bad = { let mut b = [0u8; 10]; b[7] = 0xc0; b[8] = 0xff; b[9] = 0xff; b }; let (n, f, up) = m::to_int(v, 64, self.cw >> 10 & 3); let Some(n) = n else { return (bad, IE, false) };
        let mut a = n.unsigned_abs(); if a >= 1_000_000_000_000_000_000 { return (bad, IE, false); } let mut b = [0u8; 10]; for x in b.iter_mut().take(9) { let d = (a % 100) as u8; a /= 100; *x = d / 10 << 4 | d % 10; } b[9] = (v.neg() as u8) << 7; (b, f, up)
    }
}

impl Cpu {
    pub fn fwait(&mut self) -> R { if self.cr0 & 10 == 10 { return Err(NM); } Ok(()) }
    fn mem(&mut self, a: &Rm, n: usize) -> R<[u8; 10]> { let mut b = [0u8; 10]; for (i, x) in b.iter_mut().take(n).enumerate() { *x = self.read::<8>(a.seg, self.near(a.off, i as u32))? as u8; } Ok(b) }
    fn mem_put(&mut self, a: &Rm, b: &[u8]) -> R { let last = self.near(a.off, b.len() as u32 - 1); if last > 0xffff { return Err(GP); } for (i, x) in b.iter().enumerate() { self.write::<8>(a.seg, self.near(a.off, i as u32), *x as u32)?; } Ok(()) }
    fn near(&self, o: u32, i: u32) -> u32 { if self.wide_address() { o.wrapping_add(i) } else { o + i & 0xffff } }

    pub fn x87<const B: u32>(&mut self, op: u8) -> R {
        if self.cr0 & 12 != 0 { self.modrm()?; return Err(NM); }
        let a = self.modrm()?; let b = (0xc0 | a.reg << 3 | a.rm) as u8; let k = a.reg;
        if !self.fpu.present { return self.no_x87(op, &a, b); }
        let before = self.fpu.failed();
        // The instructions about the coprocessor itself, which leave its pointers alone.
        let control = match (op, a.mem) {
            (0xd9, true) => match k { 4 | 6 => { self.environment::<B>(&a, k == 6)?; true } 5 => { let v = self.read::<16>(a.seg, a.off)?; self.fpu.set_control(v); true } 7 => { let v = self.fpu.cw; self.write::<16>(a.seg, a.off, v)?; true } _ => false },
            (0xdd, true) => match k { 4 | 6 => { self.save::<B>(&a, k == 6)?; true } 7 => { let v = self.fpu.status(); self.write::<16>(a.seg, a.off, v)?; true } _ => false },
            (0xdb, false) if b >= 0xe0 && b < 0xe8 => { match b { 0xe2 => { self.fpu.sw &= 0x7f00; } 0xe3 => self.fpu.init(), _ => {} } true }
            (0xdf, false) if b == 0xe0 => { let v = self.fpu.status(); self.set::<16>(AX, v); true }
            _ => false,
        };
        if !control {
            let at = ((self.s[CS] as u32) << 4) + self.first_byte();
            if a.mem { let data = ((self.s[a.seg] as u32) << 4) + a.off; self.with_memory(op, &a)?; self.fpu.data = data; } else { self.fpu.registers(op, b); }
            self.fpu.at = at; let m = if a.mem { self.modrm_byte } else { b }; self.fpu.op = (op as u32 & 7) << 8 | m as u32;
        }
        if self.fpu.failed() != before { let on = self.fpu.failed(); self.bus.fpu_error(on); self.deadline = 0; }
        Ok(())
    }
    fn with_memory(&mut self, op: u8, a: &Rm) -> R {
        let k = a.reg;
        match (op, k) {
            (0xd8, _) | (0xda, _) | (0xdc, _) | (0xde, _) => {
                let v = match op { 0xd8 => F::from_f32(self.read::<32>(a.seg, a.off)?), 0xda => F::from_int(self.read::<32>(a.seg, a.off)? as i32 as i64), 0xdc => F::from_f64(u64::from_le_bytes(self.mem(a, 8)?[..8].try_into().unwrap())), _ => F::from_int(self.read::<16>(a.seg, a.off)? as i16 as i64) };
                let short = match op { 0xd8 => 0x3f80, 0xdc => 0x3c00, _ => 0 }; let small = short != 0 && v.kind() == m::Kind::Normal && v.exp() <= if op == 0xd8 { 16383 - 127 } else { 16383 - 1023 }; // it was a denormal in memory
                let f = &mut self.fpu;
                if k == 2 || k == 3 { if small && f.has(0) && !f.st(0).is_nan() && f.st(0).kind() != m::Kind::Bad { if f.raise(DE) { f.compare(Some(v), false, k as u32 - 2) } else { f.compare(Some(v), false, 0) } } else { f.compare(Some(v), false, k as u32 - 2) } }
                else if !f.has(0) { if f.stack_fault(false) { f.put(0, NAN) } } else { let x = f.st(0); if small && !x.is_nan() && x.kind() != m::Kind::Bad && !(k == 7 && x.kind() == m::Kind::Zero) { f.flag(C1, false); if !f.raise(DE) { return Ok(()); } } f.arith(k, 0, x, v, 0) }
            }
            (0xd9, 0) => { let v = self.read::<32>(a.seg, a.off)?; let x = F::from_f32(v); let f = if x.kind() == m::Kind::Signal { IE } else if v & 0x7f80_0000 == 0 && v << 1 != 0 { DE } else { 0 }; self.fpu.push(x.kind_quiet(), f) }
            (0xdd, 0) => { let v = u64::from_le_bytes(self.mem(a, 8)?[..8].try_into().unwrap()); let x = F::from_f64(v); let f = if x.kind() == m::Kind::Signal { IE } else if v & 0x7ff0_0000_0000_0000 == 0 && v << 1 != 0 { DE } else { 0 }; self.fpu.push(x.kind_quiet(), f) }
            (0xdb, 5) => { let b = self.mem(a, 10)?; self.fpu.push(F { m: u64::from_le_bytes(b[..8].try_into().unwrap()), se: u16::from_le_bytes([b[8], b[9]]) }, 0) }
            (0xdb, 0) => { let v = self.read::<32>(a.seg, a.off)? as i32; self.fpu.push(F::from_int(v as i64), 0) }
            (0xdf, 0) => { let v = self.read::<16>(a.seg, a.off)? as i16; self.fpu.push(F::from_int(v as i64), 0) }
            (0xdf, 5) => { let b = self.mem(a, 8)?; self.fpu.push(F::from_int(i64::from_le_bytes(b[..8].try_into().unwrap())), 0) }
            (0xdf, 4) => { let b = self.mem(a, 10)?; let mut v = 0i64; for x in b[..9].iter().rev() { v = v * 100 + (x >> 4) as i64 * 10 + (x & 15) as i64; } let mut f = F::from_int(v); if b[9] >> 7 != 0 { f = f.flip(); } self.fpu.push(f, 0) }
            _ => {
                // The stores. (bytes, exceptions, rounded up), or no bytes if an exception that isn't masked keeps them back.
                let f = &mut self.fpu; let empty = !f.has(0); let v = if empty { NAN } else { f.st(0) }; let r = f.round(); let pops = !matches!((op, k), (0xd9, 2) | (0xdb, 2) | (0xdd, 2) | (0xdf, 2));
                let int = |bits: u32| { let (n, e, up) = m::to_int(v, bits, r.mode); (n.unwrap_or(i64::MIN >> (64 - bits)).to_le_bytes().to_vec()[..bits as usize / 8].to_vec(), e, up, true) };
                let (bytes, e, up, some) = match (op, k) {
                    (0xd9, 2 | 3) => { let (n, e, up) = m::narrow(v, 24, 127, r); ((n.unwrap_or(0) as u32).to_le_bytes().to_vec(), e, up, n.is_some()) } (0xdd, 2 | 3) => { let (n, e, up) = m::narrow(v, 53, 1023, r); (n.unwrap_or(0).to_le_bytes().to_vec(), e, up, n.is_some()) }
                    (0xdb, 7) => { let mut b = v.m.to_le_bytes().to_vec(); b.extend(v.se.to_le_bytes()); (b, 0, false, true) } (0xdb, 2 | 3) => int(32), (0xdf, 2 | 3) => int(16), (0xdf, 7) => int(64),
                    (0xdf, 6) => { let (b, e, up) = f.bcd(v); (b.to_vec(), e, up, true) } _ => return Err(UD),
                };
                let e = if empty { IE | STACK_FAULT } else { e }; let go = e & !f.cw & IE == 0 && some; if go { self.mem_put(a, &bytes)?; }
                let f = &mut self.fpu; f.flag(C1, up && !empty); f.raise(e); if go && pops { f.pop(); }
            }
        }
        Ok(())
    }
    fn environment<const B: u32>(&mut self, a: &Rm, out: bool) -> R {
        let w = B / 8; let f = &self.fpu;
        if out {
            let v = if B == 16 { [f.cw, f.status(), f.tags(), f.at, f.at >> 4 & 0xf000 | f.op, f.data, f.data >> 4 & 0xf000] }
                else { let h = 0xffff_0000; [h | f.cw, h | f.status(), h | f.tags(), h | f.at & 0xffff, f.at >> 4 & 0xfff_f000 | f.op, h | f.data & 0xffff, f.data >> 4 & 0xfff_f000] };
            for (i, v) in v.into_iter().enumerate() { self.write::<B>(a.seg, self.near(a.off, i as u32 * w), v)?; }
            self.fpu.cw |= 0x3f; self.fpu.summary();
        } else {
            let mut v = [0; 7]; for (i, x) in v.iter_mut().enumerate() { *x = self.read::<B>(a.seg, self.near(a.off, i as u32 * w))?; }
            let f = &mut self.fpu; f.set_control(v[0]); f.set_status(v[1]); f.set_tags(v[2]); f.op = v[4] & 0x7ff;
            let hi = if B == 16 { 0xf000 } else { 0xfff_f000 }; f.at = v[3] & 0xffff | (v[4] & hi) << 4; f.data = v[5] & 0xffff | (v[6] & hi) << 4;
        }
        Ok(())
    }
    fn save<const B: u32>(&mut self, a: &Rm, out: bool) -> R {
        let base = 7 * B / 8;
        for i in 0..8 {
            let at = Rm { off: self.near(a.off, base + 10 * i), ..*a }; let k = i as usize;
            if out { let v = self.fpu.st(k); let mut b = [0; 10]; b[..8].copy_from_slice(&v.m.to_le_bytes()); b[8..].copy_from_slice(&v.se.to_le_bytes()); self.mem_put(&at, &b)?; }
        }
        if out { self.environment::<B>(a, true)?; self.fpu.init(); return Ok(()); }
        let mut r = [F::zero(false); 8]; for i in 0..8 { let b = self.mem(&Rm { off: self.near(a.off, base + 10 * i as u32), ..*a }, 10)?; r[i] = F { m: u64::from_le_bytes(b[..8].try_into().unwrap()), se: u16::from_le_bytes([b[8], b[9]]) }; }
        self.environment::<B>(a, false)?; for i in 0..8 { let k = self.fpu.top + i & 7; self.fpu.r[k] = r[i]; } Ok(())
    }
    /// Without a coprocessor nothing answers on the bus: what it should have stored is all ones, and so the tests for one fail.
    fn no_x87(&mut self, op: u8, a: &Rm, b: u8) -> R {
        if !a.mem { if op == 0xdf && b == 0xe0 { self.set::<16>(AX, 0xffff); } return Ok(()); }
        let n = match (op, a.reg) { (0xd9, 2 | 3) | (0xdb, 2 | 3) => 4, (0xd9, 7) | (0xdd, 7) | (0xdf, 2 | 3) => 2, (0xd9, 6) => 14, (0xdd, 2 | 3) | (0xdf, 7) => 8, (0xdb, 7) | (0xdf, 6) => 10, (0xdd, 6) => 94, _ => 0 };
        for i in 0..n { self.write::<8>(a.seg, self.near(a.off, i), 0xff)?; } Ok(())
    }
}
impl F { fn kind_quiet(self) -> F { if self.kind() == m::Kind::Signal { self.quiet() } else { self } } }
#[allow(dead_code)] const ALL: u32 = OE | UE | PE;

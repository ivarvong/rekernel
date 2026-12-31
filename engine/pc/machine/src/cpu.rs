// SPDX-License-Identifier: MIT
//! An 80386 in real mode: every instruction that a 386 has there, 32-bit registers and addresses included.
//! Protected mode isn't here. A program that asks for it stops the machine with a message.
//! One interpreter loop, no JIT. Nothing here can ask the host anything.
use crate::bus::Bus;
use crate::fpu::Fpu;
use crate::trace::Trace;

pub const ES: usize = 0; pub const CS: usize = 1; pub const SS: usize = 2; pub const DS: usize = 3; pub const FS: usize = 4; pub const GS: usize = 5;
pub const AX: usize = 0; pub const CX: usize = 1; pub const DX: usize = 2; pub const BX: usize = 3; pub const SP: usize = 4; pub const BP: usize = 5; pub const SI: usize = 6; pub const DI: usize = 7;
pub const CF: u32 = 1; pub const PF: u32 = 4; pub const AF: u32 = 16; pub const ZF: u32 = 64; pub const SF: u32 = 128;
pub const TF: u32 = 256; pub const IF: u32 = 512; pub const DF: u32 = 1024; pub const OF: u32 = 2048;
const ARITH: u32 = CF | PF | AF | ZF | SF | OF;
const NO_SEG: usize = 6;

/// Exceptions, by their vectors.
pub const DE: u8 = 0; pub const BR: u8 = 5; pub const UD: u8 = 6; pub const NM: u8 = 7; pub const STACK: u8 = 12; pub const GP: u8 = 13;
/// Not a vector: the instruction isn't finished and runs again from its first byte, without a fault.
pub const AGAIN: u8 = 255;
pub type R<T = ()> = Result<T, u8>;

/// Where a ModRM byte points: a register, or a segment and an offset.
#[derive(Clone, Copy)]
pub struct Rm { pub reg: usize, pub rm: usize, pub mem: bool, pub seg: usize, pub off: u32 }

pub struct Cpu {
    pub r: [u32; 8],
    pub s: [u16; 6],
    base: [u32; 6],
    pub ip: u32,
    start: u32, // where the instruction that runs now begins, prefixes included
    // The arithmetic flags, as what they come from: they are worked out only when something reads them.
    fz: u32, // zero if ZF
    fs: u32, // bit 31 is SF
    fp: u32, // PF is the parity of the low byte
    fv: u32, // carries out of each bit, shifted so that the top one is bit 31: CF is bit 31, OF is bit 31 xor bit 30
    fa: u32, // AF is bit 3
    fx: u32, // the other flags
    pub cr0: u32, cr2: u32, cr3: u32, dr: [u32; 8],
    pub idt: (u32, u32), gdt: (u32, u32), // base, limit
    seg: usize, a32: bool, rep: u8, lock: bool, prefixed: bool, pub modrm_byte: u8, // prefixes of this instruction
    pub bus: Bus,
    pub fpu: Fpu,
    pub trace: Trace,
    pub icount: u64,
    pub deadline: u64, // the instruction count at which the loop has to look at the devices again
    pub until: u64, // the time at which run() returns
    pub halted: bool,
    shadow: bool, // the instruction after STI, MOV SS and POP SS runs before any interrupt
    pub stop: Option<String>,
    pub path: u64, // a hash of the way taken: every interrupt and its time goes in
    /// The machine has asked for a key this often in a row and got none. The host may take that as "it waits for the user".
    pub starved: u32,
}

#[inline(always)] const fn mask(b: u32) -> u32 { if b == 32 { !0 } else { (1 << b) - 1 } }
#[inline(always)] const fn sext(v: u32, b: u32) -> u32 { ((v << (32 - b)) as i32 >> (32 - b)) as u32 }

impl Cpu {
    pub fn new(bus: Bus, fpu: bool) -> Cpu {
        let mut c = Cpu {
            r: [0; 8], s: [0; 6], base: [0; 6], ip: 0xfff0, start: 0, fz: 1, fs: 0, fp: 1, fv: 0, fa: 0, fx: 0,
            cr0: 0, cr2: 0, cr3: 0, dr: [0; 8], idt: (0, 0x3ff), gdt: (0, 0), seg: NO_SEG, a32: false, rep: 0, lock: false, prefixed: false, modrm_byte: 0,
            bus, fpu: Fpu::new(fpu), trace: Trace::default(), icount: 0, deadline: 0, until: 0, halted: false, shadow: false, stop: None, path: 0, starved: 0,
        };
        c.set_seg(CS, 0xf000); c.r[DX] = 0x0300; // a 386 after reset says what it is in DH
        c.cr0 = if fpu { 0x10 } else { 0 };
        c
    }

    /// Ctrl+Alt+Del, or the reset line: from the start again, with the disks as they are.
    fn reset(&mut self) { self.bus.reset = false; self.bus.keys.reset = false; self.bus.keys.a20 = false; self.halted = false; self.fpu.init(); self.r = [0; 8]; self.r[DX] = 0x300; self.set_flags(0); self.idt = (0, 0x3ff); self.set_seg(CS, 0xf000); self.ip = 0xfff0; self.bus.vga.mem.fill(0); }

    // ---- registers and flags
    #[inline(always)] pub fn reg<const B: u32>(&self, i: usize) -> u32 {
        match B { 8 => self.r[i & 3] >> ((i & 4) * 2) & 0xff, 16 => self.r[i & 7] & 0xffff, _ => self.r[i & 7] }
    }
    #[inline(always)] pub fn set<const B: u32>(&mut self, i: usize, v: u32) {
        match B {
            8 => { let s = (i & 4) * 2; let r = &mut self.r[i & 3]; *r = *r & !(0xff << s) | (v & 0xff) << s }
            16 => { let r = &mut self.r[i & 7]; *r = *r & 0xffff_0000 | v & 0xffff }
            _ => self.r[i & 7] = v,
        }
    }
    #[inline(always)] pub fn set_seg(&mut self, i: usize, v: u16) { self.s[i] = v; self.base[i] = (v as u32) << 4; }
    #[inline(always)] fn cf(&self) -> u32 { self.fv >> 31 }
    #[inline(always)] fn of(&self) -> bool { (self.fv ^ self.fv << 1) >> 31 != 0 }
    #[inline(always)] fn pf(&self) -> bool { (self.fp as u8).count_ones() & 1 == 0 }
    #[inline(always)] fn set_co(&mut self, c: bool, o: bool) { self.fv = (c as u32) << 31 | ((c ^ o) as u32) << 30; }
    #[inline(always)] fn set_cf(&mut self, c: bool) { let o = self.of(); self.set_co(c, o); }
    fn arith(&self) -> u32 { self.cf() | (self.pf() as u32) << 2 | (self.fa >> 3 & 1) << 4 | ((self.fz == 0) as u32) << 6 | (self.fs >> 31) << 7 | (self.of() as u32) << 11 }
    pub fn flags(&self) -> u32 { self.arith() | self.fx | 2 }
    pub fn set_flags(&mut self, v: u32) {
        self.fz = !v & ZF; self.fs = v << 24; self.fp = (v & PF == 0) as u32; self.fa = v >> 1 & 8; self.set_co(v & CF != 0, v & OF != 0);
        self.fx = v & (0x3_7fd5 & !ARITH); self.deadline = 0;
    }
    #[inline(always)] fn szp<const B: u32>(&mut self, r: u32) { self.fz = r & mask(B); self.fs = r << (32 - B); self.fp = r; }
    fn cond(&self, k: u8) -> bool {
        let r = match k >> 1 & 7 {
            0 => self.of(), 1 => self.fv >> 31 != 0, 2 => self.fz == 0, 3 => self.fv >> 31 != 0 || self.fz == 0,
            4 => self.fs >> 31 != 0, 5 => self.pf(), 6 => (self.fs >> 31 != 0) != self.of(), _ => self.fz == 0 || (self.fs >> 31 != 0) != self.of(),
        };
        r != (k & 1 != 0)
    }

    // ---- memory
    #[inline(always)] pub fn read<const B: u32>(&mut self, seg: usize, off: u32) -> R<u32> {
        if off > 0x10000 - B / 8 { return Err(if seg == SS { STACK } else { GP }); }
        Ok(self.bus.read::<B>(self.base[seg] + off))
    }
    #[inline(always)] pub fn write<const B: u32>(&mut self, seg: usize, off: u32, v: u32) -> R {
        if off > 0x10000 - B / 8 { return Err(if seg == SS { STACK } else { GP }); }
        self.bus.write::<B>(self.base[seg] + off, v); Ok(())
    }
    /// The next bytes of the instruction. A fetch past the end of the segment is a fault, and so is an instruction of more than 15 bytes.
    #[inline(always)] fn fetch<const B: u32>(&mut self) -> R<u32> {
        let at = self.ip; if at > 0x10000 - B / 8 { return Err(GP); }
        self.ip = at + B / 8; Ok(self.bus.fetch::<B>(self.base[CS] + at))
    }
    #[inline(always)] fn push<const B: u32>(&mut self, v: u32) -> R {
        let sp = self.r[SP].wrapping_sub(B / 8) & 0xffff; self.write::<B>(SS, sp, v)?; self.set::<16>(SP, sp); Ok(())
    }
    #[inline(always)] fn pop<const B: u32>(&mut self) -> R<u32> {
        let sp = self.r[SP] & 0xffff; let v = self.read::<B>(SS, sp)?; self.set::<16>(SP, sp + B / 8); Ok(v)
    }
    /// A value `n` bytes above the top of the stack, which stays where it is.
    #[inline(always)] fn above<const B: u32>(&mut self, n: u32) -> R<u32> { let o = self.r[SP].wrapping_add(n) & 0xffff; self.read::<B>(SS, o) }

    pub fn wide_address(&self) -> bool { self.a32 }
    pub fn first_byte(&self) -> u32 { self.start }

    // ---- operands
    #[inline(always)] pub fn modrm(&mut self) -> R<Rm> {
        let m = self.fetch::<8>()?; self.modrm_byte = m as u8; let (reg, rm) = ((m >> 3 & 7) as usize, (m & 7) as usize);
        if m >= 0xc0 { return Ok(Rm { reg, rm, mem: false, seg: DS, off: 0 }); }
        if self.a32 { return self.modrm32(m, reg, rm); }
        let r = &self.r;
        let (seg, o) = match rm {
            0 => (DS, r[BX].wrapping_add(r[SI])), 1 => (DS, r[BX].wrapping_add(r[DI])), 2 => (SS, r[BP].wrapping_add(r[SI])), 3 => (SS, r[BP].wrapping_add(r[DI])),
            4 => (DS, r[SI]), 5 => (DS, r[DI]), 6 if m < 0x40 => { let d = self.fetch::<16>()?; return Ok(Rm { reg, rm, mem: true, seg: if self.seg < 6 { self.seg } else { DS }, off: d }); }
            6 => (SS, r[BP]), _ => (DS, r[BX]),
        };
        let d = match m >> 6 { 0 => 0, 1 => sext(self.fetch::<8>()?, 8), _ => self.fetch::<16>()? };
        Ok(Rm { reg, rm, mem: true, seg: if self.seg < 6 { self.seg } else { seg }, off: o.wrapping_add(d) & 0xffff })
    }
    fn modrm32(&mut self, m: u32, reg: usize, rm: usize) -> R<Rm> {
        let (mut seg, mut o) = (DS, 0u32); let md = m >> 6;
        if rm == 4 {
            let sib = self.fetch::<8>()?; let (sc, ix, bs) = (sib >> 6, (sib >> 3 & 7) as usize, (sib & 7) as usize);
            if bs == 5 && md == 0 { o = self.fetch::<32>()?; } else { o = self.r[bs]; if bs == SP || bs == BP { seg = SS; } }
            // Without an index the scale should mean nothing. A 386 applies it to the base.
            if ix != 4 { o = o.wrapping_add(self.r[ix] << sc); } else if !(bs == 5 && md == 0) { o <<= sc; }
        } else if rm == 5 && md == 0 { o = self.fetch::<32>()?; } else { o = o.wrapping_add(self.r[rm]); if rm == BP { seg = SS; } }
        let d = match md { 0 => 0, 1 => sext(self.fetch::<8>()?, 8), _ => self.fetch::<32>()? };
        Ok(Rm { reg, rm, mem: true, seg: if self.seg < 6 { self.seg } else { seg }, off: o.wrapping_add(d) })
    }
    #[inline(always)] fn get<const B: u32>(&mut self, m: &Rm) -> R<u32> { if m.mem { self.read::<B>(m.seg, m.off) } else { Ok(self.reg::<B>(m.rm)) } }
    #[inline(always)] fn put<const B: u32>(&mut self, m: &Rm, v: u32) -> R { if m.mem { self.write::<B>(m.seg, m.off, v) } else { self.set::<B>(m.rm, v); Ok(()) } }
    #[inline(always)] fn no_lock(&self) -> R { if self.lock { Err(UD) } else { Ok(()) } }
    #[inline(always)] fn lockable(&self, m: &Rm) -> R { if self.lock && !m.mem { Err(UD) } else { Ok(()) } }

    // ---- arithmetic
    /// K: 0 ADD, 1 OR, 2 ADC, 3 SBB, 4 AND, 5 SUB, 6 XOR, 7 CMP.
    #[inline(always)] fn alu<const B: u32, const K: u32>(&mut self, a: u32, b: u32) -> u32 {
        let r = match K {
            0 | 2 => { let r = a.wrapping_add(b).wrapping_add(if K == 2 { self.cf() } else { 0 }); let v = a & b | (a | b) & !r; self.fv = v << (32 - B); self.fa = v; r }
            3 | 5 | 7 => { let r = a.wrapping_sub(b).wrapping_sub(if K == 3 { self.cf() } else { 0 }); let v = !a & b | (!a | b) & r; self.fv = v << (32 - B); self.fa = v; r }
            _ => { self.fv = 0; self.fa = 0; match K { 1 => a | b, 4 => a & b, _ => a ^ b } }
        };
        self.szp::<B>(r); r & mask(B)
    }
    fn alu_by<const B: u32>(&mut self, k: usize, a: u32, b: u32) -> u32 {
        match k { 0 => self.alu::<B, 0>(a, b), 1 => self.alu::<B, 1>(a, b), 2 => self.alu::<B, 2>(a, b), 3 => self.alu::<B, 3>(a, b), 4 => self.alu::<B, 4>(a, b), 5 => self.alu::<B, 5>(a, b), 6 => self.alu::<B, 6>(a, b), _ => self.alu::<B, 7>(a, b) }
    }
    #[inline(always)] fn alu_mr<const B: u32, const K: u32>(&mut self) -> R {
        let m = self.modrm()?; if self.lock && (!m.mem || K == 7) { return Err(UD); }
        let a = self.get::<B>(&m)?; let b = self.reg::<B>(m.reg); let r = self.alu::<B, K>(a, b); if K != 7 { self.put::<B>(&m, r)?; } Ok(())
    }
    #[inline(always)] fn alu_rm<const B: u32, const K: u32>(&mut self) -> R {
        let m = self.modrm()?; self.no_lock()?; let b = self.get::<B>(&m)?; let a = self.reg::<B>(m.reg); let r = self.alu::<B, K>(a, b); if K != 7 { self.set::<B>(m.reg, r); } Ok(())
    }
    #[inline(always)] fn alu_ai<const B: u32, const K: u32>(&mut self) -> R {
        let b = self.fetch::<B>()?; self.no_lock()?; let a = self.reg::<B>(AX); let r = self.alu::<B, K>(a, b); if K != 7 { self.set::<B>(AX, r); } Ok(())
    }
    #[inline(always)] fn incdec<const B: u32>(&mut self, a: u32, down: bool) -> u32 {
        let c = self.cf() != 0; let r = if down { a.wrapping_sub(1) } else { a.wrapping_add(1) } & mask(B); let top = 1 << (B - 1);
        self.szp::<B>(r); self.fa = (a ^ r) >> 1; self.set_co(c, if down { a == top } else { r == top }); r
    }
    fn shift<const B: u32>(&mut self, k: usize, a: u32, count: u32) -> u32 {
        let n = count & 31; if n == 0 { return a; }
        let (m, top) = (mask(B), B - 1); let wide = a as u64; let whole = B == 8 && n > 8 && n & 7 == 0; // a byte shifted by 16 or 24 gives the same carry as by 8
        match k {
            0 | 1 => { // ROL, ROR
                let s = n % B; let r = if s == 0 { a } else if k == 0 { a << s | a >> (B - s) } else { a >> s | a << (B - s) } & m;
                let hi = r >> top & 1; if k == 0 { self.set_co(r & 1 != 0, (hi ^ r & 1) != 0) } else { self.set_co(hi != 0, (hi ^ r >> (top - 1) & 1) != 0) } r
            }
            2 | 3 => { // RCL, RCR: the carry is one more bit
                let w = B + 1; let s = n % w; let v = (self.cf() as u64) << B | wide; let all = (1u64 << w) - 1;
                let x = if s == 0 { v } else if k == 2 { v << s | v >> (w - s) } else { v >> s | v << (w - s) } & all;
                let r = x as u32 & m; let c = x >> B & 1 != 0; let hi = r >> top & 1 != 0;
                self.set_co(c, if k == 2 { hi != c } else { hi != (r >> (top - 1) & 1 != 0) }); r
            }
            5 => { // SHR
                let r = (wide >> n) as u32; let c = wide >> (if whole { 7 } else { n - 1 }) & 1 != 0; self.szp::<B>(r); self.fa = 8; self.set_co(c, (r >> top ^ r >> (top - 1)) & 1 != 0); r
            }
            7 => { // SAR
                let v = sext(a, B) as i32 as i64; let r = (v >> n) as u32 & m; let c = v >> (n - 1) & 1 != 0; self.szp::<B>(r); self.fa = 8; self.set_co(c, false); r
            }
            _ => { // SHL
                let x = wide << n; let r = x as u32 & m; let c = x >> (if whole { n } else { B }) & 1 != 0; self.szp::<B>(r); self.fa = 8; self.set_co(c, c != (r >> top & 1 != 0)); r
            }
        }
    }
    fn shift_rm<const B: u32>(&mut self, m: &Rm, n: u32) -> R { self.no_lock()?; let a = self.get::<B>(m)?; let r = self.shift::<B>(m.reg, a, n); self.put::<B>(m, r) }
    /// SHLD and SHRD.
    fn double<const B: u32>(&mut self, m: &Rm, n: u32, left: bool) -> R {
        self.no_lock()?; let a = self.get::<B>(m)?; let n = n & 31; if n == 0 { return if m.mem { self.put::<B>(m, a) } else { Ok(()) }; }
        let f = self.reg::<B>(m.reg); let (a64, f64_) = (a as u64, f as u64); let top = B - 1;
        // For 16 bits, counts above 16 go on into a second copy of the register: undefined on paper.
        let (r, c) = if left { let x = if B == 16 { a64 << 32 | f64_ << 16 | f64_ } else { a64 << 32 | f64_ }; let y = x << n; ((y >> 32) as u32 & mask(B), if n <= B { a64 >> (B - n) & 1 } else { f64_ >> (2 * B - n) & 1 }) }
            else { let x = if B == 16 { f64_ << 32 | f64_ << 16 | a64 } else { f64_ << 32 | a64 }; ((x >> n) as u32 & mask(B), x >> (n - 1) & 1) };
        self.szp::<B>(r); self.fa = 8; self.set_co(c != 0, if left { (r >> top) as u64 & 1 != c } else { (r >> top ^ r >> (top - 1)) & 1 != 0 }); self.put::<B>(m, r)
    }
    fn mul<const B: u32>(&mut self, b: u32, signed: bool) {
        let a = self.reg::<B>(AX);
        let p = if signed { (sext(a, B) as i32 as i64).wrapping_mul(sext(b, B) as i32 as i64) as u64 } else { a as u64 * b as u64 };
        if B == 8 { self.set::<16>(AX, p as u32); } else { self.set::<B>(AX, p as u32); self.set::<B>(DX, (p >> B) as u32); }
        let big = if signed { p as i64 != sext(p as u32 & mask(B), B) as i32 as i64 } else { p >> B != 0 };
        self.szp::<B>(p as u32); self.fa = 0; self.set_co(big, big);
    }
    fn div<const B: u32>(&mut self, b: u32, signed: bool) -> R {
        if b == 0 { return Err(DE); }
        let n: u64 = if B == 8 { self.reg::<16>(AX) as u64 } else { (self.reg::<B>(DX) as u64) << B | self.reg::<B>(AX) as u64 };
        let (q, r) = if signed {
            let s = 64 - 2 * B; let n = ((n << s) as i64) >> s; let d = sext(b, B) as i32 as i64; let q = n.checked_div(d).ok_or(DE)?;
            if q != sext(q as u32 & mask(B), B) as i32 as i64 { return Err(DE); } (q as u32, (n % d) as u32)
        } else { let q = n / b as u64; if q > mask(B) as u64 { return Err(DE); } (q as u32, (n % b as u64) as u32) };
        if B == 8 { self.set::<16>(AX, q & 0xff | (r & 0xff) << 8); } else { self.set::<B>(AX, q); self.set::<B>(DX, r); } Ok(())
    }
    fn imul_to<const B: u32>(&mut self, reg: usize, a: u32, b: u32) {
        let p = (sext(a, B) as i32 as i64).wrapping_mul(sext(b, B) as i32 as i64); let r = p as u32 & mask(B); let big = p != sext(r, B) as i32 as i64;
        self.set::<B>(reg, r); self.szp::<B>(r); self.fa = 0; self.set_co(big, big);
    }

    // ---- control
    #[inline(always)] fn jump_to<const B: u32>(&mut self, to: u32) -> R { if B == 16 { self.ip = to & 0xffff; } else { if to > 0xffff { return Err(GP); } self.ip = to; } Ok(()) }
    #[inline(always)] fn jump_if<const B: u32>(&mut self, d: u32, yes: bool) -> R { if yes { self.jump_to::<B>(self.ip.wrapping_add(d)) } else { Ok(()) } }
    fn far<const B: u32>(&mut self, seg: u16, off: u32) -> R { if off > 0xffff { return Err(GP); } self.set_seg(CS, seg); self.ip = off; Ok(()) }
    fn call_far<const B: u32>(&mut self, seg: u16, off: u32) -> R {
        if B == 32 && off > 0xffff { return Err(GP); }
        let sp = self.r[SP]; let (cs, ip) = (self.s[CS] as u32, self.ip); self.push::<B>(cs)?; if let Err(e) = self.push::<B>(ip) { self.r[SP] = sp; return Err(e); } self.far::<B>(seg, off)
    }
    /// Through the interrupt table. `ip` is where the handler returns to.
    pub fn interrupt(&mut self, v: u8, ip: u32) -> R {
        if v as u32 * 4 + 3 > self.idt.1 { return Err(8); }
        let e = self.bus.read::<32>(self.idt.0 + v as u32 * 4); let sp = self.r[SP]; let f = self.flags(); let cs = self.s[CS] as u32;
        if (|| -> R { self.push::<16>(f)?; self.push::<16>(cs)?; self.push::<16>(ip) })().is_err() { self.r[SP] = sp; return Err(STACK); }
        self.fx &= !(IF | TF); self.set_seg(CS, (e >> 16) as u16); self.ip = e & 0xffff; Ok(())
    }
    #[cold] #[inline(never)] fn fault(&mut self, v: u8) {
        self.ip = self.start; if v == AGAIN { return; }
        self.trace.fault(v, self.bus.now, self.s[CS], self.start as u16);
        if self.interrupt(v, self.start).is_err() && self.interrupt(8, self.start).is_err() { self.stop = Some(format!("the processor shut down: fault {v} at {:04x}:{:04x} with no room on the stack", self.s[CS], self.start)); }
    }
    pub fn time(&self) -> u64 { self.icount * self.bus.ns + self.bus.skipped }
    /// Lets time pass that no instruction accounts for.
    pub fn wait(&mut self, ns: u64) { self.bus.skipped += ns; self.deadline = 0; }

    /// Runs until the time `until`, or until the machine stops.
    pub fn run(&mut self, until: u64) {
        if self.stop.is_some() { return; } self.until = until; self.deadline = 0;
        while self.stop.is_none() {
            if self.icount >= self.deadline && !self.look() { break; }
            self.step();
        }
        self.until = 0; self.deadline = 0; // so that two runs are equal in every byte, whatever pieces they were run in
    }
    /// Brings the devices up to date, delivers an interrupt if one waits, and says when to look again. False if run() is over.
    #[cold] #[inline(never)] fn look(&mut self) -> bool {
        loop {
            if let Some(v) = self.bus.off { self.stop = Some(format!("switched off by the program, code {v}")); return false; }
            if self.bus.reset { self.reset(); }
            let now = self.time(); self.bus.now = now; if now >= self.until { return false; }
            let next = self.bus.update().min(self.until);
            if self.shadow { self.shadow = false; self.deadline = self.icount + 1; return true; }
            if self.fx & IF != 0 { if let Some(v) = self.bus.acknowledge() {
                self.halted = false; self.path = (self.path ^ now ^ (v as u64) << 56 ^ self.ip as u64).wrapping_mul(0x100_0000_01b3).rotate_left(23);
                self.trace.irq(v, now, self.s[CS], self.ip as u16);
                if self.interrupt(v, self.ip).is_err() { self.stop = Some(format!("an interrupt found no room on the stack at {:04x}:{:04x}", self.s[CS], self.ip)); return false; }
            } }
            if self.halted {
                if self.fx & IF == 0 { self.stop = Some(format!("halted with interrupts off at {:04x}:{:04x}", self.s[CS], self.ip)); return false; }
                self.bus.skipped += next - now; continue;
            }
            if self.fx & TF != 0 { // one instruction, then INT 1
                self.deadline = u64::MAX; self.step(); self.bus.now = self.time(); if self.fx & TF != 0 && !self.shadow { let _ = self.interrupt(1, self.ip); } self.deadline = 0; continue;
            }
            self.deadline = self.icount + (next - now).div_ceil(self.bus.ns); return true;
        }
    }

    #[inline(always)] pub fn step(&mut self) {
        self.icount += 1; self.start = self.ip;
        let r = match self.fetch::<8>() { Ok(op) => self.exec::<16>(op as u8), Err(e) => Err(e) };
        if let Err(v) = r { self.fault(v); }
    }
    #[inline(never)] fn prefixes(&mut self, first: u8) -> R {
        let (mut op, mut o32) = (first, false);
        let r = loop {
            match op {
                0x26 => self.seg = ES, 0x2e => self.seg = CS, 0x36 => self.seg = SS, 0x3e => self.seg = DS, 0x64 => self.seg = FS, 0x65 => self.seg = GS,
                0x66 => o32 = true, 0x67 => self.a32 = true, 0xf0 => self.lock = true, 0xf2 | 0xf3 => self.rep = op,
                _ => { self.prefixed = true; let r = if o32 { self.exec::<32>(op) } else { self.exec::<16>(op) }; break if self.ip.wrapping_sub(self.start) > 15 && self.ip > self.start && false { Err(GP) } else { r }; }
            }
            if self.ip - self.start >= 15 { break Err(GP); }
            op = match self.fetch::<8>() { Ok(b) => b as u8, Err(e) => break Err(e) };
        };
        self.seg = NO_SEG; self.a32 = false; self.lock = false; self.rep = 0; self.prefixed = false; r
    }

    #[inline(always)] fn exec<const B: u32>(&mut self, op: u8) -> R {
        macro_rules! both { ($f:ident $(, $a:expr)*) => { if op & 1 == 0 { self.$f::<8>($($a),*) } else { self.$f::<B>($($a),*) } } }
        if self.prefixed && self.lock && !matches!(op, 0x00..=0x3f | 0x80..=0x83 | 0x86 | 0x87 | 0xf6 | 0xf7 | 0xfe | 0xff) { return Err(UD); }
        match op {
            0x00 => self.alu_mr::<8, 0>(), 0x01 => self.alu_mr::<B, 0>(), 0x02 => self.alu_rm::<8, 0>(), 0x03 => self.alu_rm::<B, 0>(), 0x04 => self.alu_ai::<8, 0>(), 0x05 => self.alu_ai::<B, 0>(),
            0x08 => self.alu_mr::<8, 1>(), 0x09 => self.alu_mr::<B, 1>(), 0x0a => self.alu_rm::<8, 1>(), 0x0b => self.alu_rm::<B, 1>(), 0x0c => self.alu_ai::<8, 1>(), 0x0d => self.alu_ai::<B, 1>(),
            0x10 => self.alu_mr::<8, 2>(), 0x11 => self.alu_mr::<B, 2>(), 0x12 => self.alu_rm::<8, 2>(), 0x13 => self.alu_rm::<B, 2>(), 0x14 => self.alu_ai::<8, 2>(), 0x15 => self.alu_ai::<B, 2>(),
            0x18 => self.alu_mr::<8, 3>(), 0x19 => self.alu_mr::<B, 3>(), 0x1a => self.alu_rm::<8, 3>(), 0x1b => self.alu_rm::<B, 3>(), 0x1c => self.alu_ai::<8, 3>(), 0x1d => self.alu_ai::<B, 3>(),
            0x20 => self.alu_mr::<8, 4>(), 0x21 => self.alu_mr::<B, 4>(), 0x22 => self.alu_rm::<8, 4>(), 0x23 => self.alu_rm::<B, 4>(), 0x24 => self.alu_ai::<8, 4>(), 0x25 => self.alu_ai::<B, 4>(),
            0x28 => self.alu_mr::<8, 5>(), 0x29 => self.alu_mr::<B, 5>(), 0x2a => self.alu_rm::<8, 5>(), 0x2b => self.alu_rm::<B, 5>(), 0x2c => self.alu_ai::<8, 5>(), 0x2d => self.alu_ai::<B, 5>(),
            0x30 => self.alu_mr::<8, 6>(), 0x31 => self.alu_mr::<B, 6>(), 0x32 => self.alu_rm::<8, 6>(), 0x33 => self.alu_rm::<B, 6>(), 0x34 => self.alu_ai::<8, 6>(), 0x35 => self.alu_ai::<B, 6>(),
            0x38 => self.alu_mr::<8, 7>(), 0x39 => self.alu_mr::<B, 7>(), 0x3a => self.alu_rm::<8, 7>(), 0x3b => self.alu_rm::<B, 7>(), 0x3c => self.alu_ai::<8, 7>(), 0x3d => self.alu_ai::<B, 7>(),
            0x06 | 0x0e | 0x16 | 0x1e => { self.no_lock()?; let v = self.s[(op >> 3) as usize]; self.push_seg::<B>(v) }
            0x07 | 0x17 | 0x1f => { self.no_lock()?; self.pop_seg::<B>((op >> 3) as usize) }
            0x0f => self.exec_0f::<B>(),
            0x26 | 0x2e | 0x36 | 0x3e | 0x64..=0x67 | 0xf0 | 0xf2 | 0xf3 => self.prefixes(op),
            0x27 | 0x2f => { // DAA, DAS
                self.no_lock()?; let al = self.reg::<8>(AX); let (c, a) = (self.cf() != 0, self.fa >> 3 & 1 != 0); let sub = op == 0x2f; let mut r = al; let (mut nc, mut na) = (false, false);
                if al & 15 > 9 || a { r = if sub { r.wrapping_sub(6) } else { r + 6 }; na = true; nc = c || r > 0xff; r &= 0xff; }
                if al > 0x99 || c { r = if sub { r.wrapping_sub(0x60) } else { r + 0x60 } & 0xff; nc = true; } else if !sub { nc = false; }
                self.set::<8>(AX, r); self.szp::<8>(r); self.fa = (na as u32) << 3; let o = if sub { al & !r & 0x80 } else { !al & r & 0x80 } != 0; self.set_co(nc, o); Ok(())
            }
            0x37 | 0x3f => { // AAA, AAS
                self.no_lock()?; let ax = self.reg::<16>(AX); let y = ax & 15 > 9 || self.fa >> 3 & 1 != 0; let sub = op == 0x3f; let al = ax & 0xff;
                let r = if y { if sub { ax.wrapping_sub(0x106) } else { ax + 0x106 } } else { ax };
                let t = if y { if sub { al.wrapping_sub(6) } else { al + 6 } } else { al } & 0xff;
                self.set::<16>(AX, r & 0xff0f); self.szp::<8>(t); self.fa = (y as u32) << 3; let o = if sub { al & !t & 0x80 } else { !al & t & 0x80 } != 0; self.set_co(y, o); Ok(())
            }
            0x40..=0x4f => { let i = (op & 7) as usize; let a = self.reg::<B>(i); let r = self.incdec::<B>(a, op & 8 != 0); self.set::<B>(i, r); Ok(()) }
            0x50..=0x57 => { let v = self.reg::<B>((op & 7) as usize); self.push::<B>(v) }
            0x58..=0x5f => { let v = self.pop::<B>()?; self.set::<B>((op & 7) as usize, v); Ok(()) }
            0x60 => { let (sp, all) = (self.r[SP], self.r); let mut r = Ok(()); for i in 0..8 { // a push that doesn't fit is a fault, but the others are still written
                let v = all[i]; if let Err(e) = self.push::<B>(v) { r = Err(e); let sp = self.r[SP].wrapping_sub(B / 8); self.set::<16>(SP, sp); }
            } if r.is_err() { self.r[SP] = sp; } r }
            0x61 => {
                let mut up = 0; for i in 0..8 { let v = self.above::<B>(i as u32 * B / 8)?; if i == 3 { up = v; } else { self.set::<B>(7 - i, v); } } // what fits stays loaded after a fault
                let sp = self.r[SP].wrapping_add(B) & 0xffff; self.r[SP] = if B == 32 { up } else { self.r[SP] } & 0xffff_0000 | sp; Ok(()) // a 386 does take the upper half of ESP
            }
            0x62 => { // BOUND
                let m = self.modrm()?; if !m.mem { return Err(UD); } let i = sext(self.reg::<B>(m.reg), B) as i32;
                let lo = self.read::<B>(m.seg, m.off)?; let hi = self.read::<B>(m.seg, self.next_off(m.off, B / 8))?; if i < sext(lo, B) as i32 || i > sext(hi, B) as i32 { Err(BR) } else { Ok(()) }
            }
            0x63 => Err(UD), // ARPL is for protected mode
            0x68 => { let v = self.fetch::<B>()?; self.push::<B>(v) }
            0x6a => { let v = sext(self.fetch::<8>()?, 8); self.push::<B>(v) }
            0x69 | 0x6b => { let m = self.modrm()?; let a; let b; if op == 0x69 { b = self.fetch::<B>()?; } else { b = sext(self.fetch::<8>()?, 8); } a = self.get::<B>(&m)?; self.imul_to::<B>(m.reg, a, b); Ok(()) }
            0x6c..=0x6f | 0xa4..=0xa7 | 0xaa..=0xaf => both!(string, op),
            0x70..=0x7f => { let d = sext(self.fetch::<8>()?, 8); let y = self.cond(op); self.jump_if::<B>(d, y) }
            0x80 | 0x82 | 0x81 | 0x83 => {
                let m = self.modrm()?; if self.lock && (!m.mem || m.reg == 7) { return Err(UD); }
                if op & 1 == 0 { let b = self.fetch::<8>()?; let a = self.get::<8>(&m)?; let r = self.alu_by::<8>(m.reg, a, b); if m.reg != 7 { self.put::<8>(&m, r)?; } }
                else { let b = if op == 0x81 { self.fetch::<B>()? } else { sext(self.fetch::<8>()?, 8) & mask(B) }; let a = self.get::<B>(&m)?; let r = self.alu_by::<B>(m.reg, a, b); if m.reg != 7 { self.put::<B>(&m, r)?; } }
                Ok(())
            }
            0x84 => { let m = self.modrm()?; let a = self.get::<8>(&m)?; let b = self.reg::<8>(m.reg); self.alu::<8, 4>(a, b); Ok(()) }
            0x85 => { let m = self.modrm()?; let a = self.get::<B>(&m)?; let b = self.reg::<B>(m.reg); self.alu::<B, 4>(a, b); Ok(()) }
            0x86 => { let m = self.modrm()?; self.lockable(&m)?; let a = self.get::<8>(&m)?; let b = self.reg::<8>(m.reg); self.put::<8>(&m, b)?; self.set::<8>(m.reg, a); Ok(()) }
            0x87 => { let m = self.modrm()?; self.lockable(&m)?; let a = self.get::<B>(&m)?; let b = self.reg::<B>(m.reg); self.put::<B>(&m, b)?; self.set::<B>(m.reg, a); Ok(()) }
            0x88 => { let m = self.modrm()?; let v = self.reg::<8>(m.reg); self.put::<8>(&m, v) }
            0x89 => { let m = self.modrm()?; let v = self.reg::<B>(m.reg); self.put::<B>(&m, v) }
            0x8a => { let m = self.modrm()?; let v = self.get::<8>(&m)?; self.set::<8>(m.reg, v); Ok(()) }
            0x8b => { let m = self.modrm()?; let v = self.get::<B>(&m)?; self.set::<B>(m.reg, v); Ok(()) }
            0x8c => { let m = self.modrm()?; if m.reg > 5 { return Err(UD); } let v = self.s[m.reg] as u32; if m.mem { self.write::<16>(m.seg, m.off, v) } else { self.set::<B>(m.rm, v); Ok(()) } }
            0x8d => { let m = self.modrm()?; if !m.mem { return Err(UD); } self.set::<B>(m.reg, m.off); Ok(()) }
            0x8e => { let m = self.modrm()?; if m.reg > 5 || m.reg == CS { return Err(UD); } let v = self.get::<16>(&m)?; self.set_seg(m.reg, v as u16); if m.reg == SS { self.shade(); } Ok(()) }
            0x8f => { // POP to memory: an address made with SP is worked out after the pop
                let sp = self.r[SP]; let v = { let ip = self.ip; let m = self.fetch::<8>()?; self.ip = ip; let _ = m; self.above::<B>(0) };
                self.set::<16>(SP, sp.wrapping_add(B / 8));
                let r = (|| { let m = self.modrm()?; if m.reg != 0 { return Err(UD); } let v = v?; self.put::<B>(&m, v) })(); if r.is_err() { self.r[SP] = sp; } r
            }
            0x90..=0x97 => { let i = (op & 7) as usize; let (a, b) = (self.reg::<B>(AX), self.reg::<B>(i)); self.set::<B>(AX, b); self.set::<B>(i, a); Ok(()) }
            0x98 => { let v = sext(self.reg::<16>(AX), if B == 16 { 8 } else { 16 }); self.set::<B>(AX, v); Ok(()) }
            0x99 => { let v = (sext(self.reg::<B>(AX), B) as i32 >> 31) as u32; self.set::<B>(DX, v); Ok(()) }
            0x9a => { let o = self.fetch::<B>()?; let s = self.fetch::<16>()?; self.call_far::<B>(s as u16, o) }
            0x9b => self.fwait(),
            0x9c => { let f = self.flags() & 0xffff; self.push::<B>(f) }
            0x9d => { let v = self.pop::<B>()?; self.set_flags(v & 0x7fff | self.fx & 0x1_0000); Ok(()) }
            0x9e => { let v = self.reg::<8>(4) & 0xd5 | self.flags() & !0xd5; let d = self.deadline; self.set_flags(v); self.deadline = d; Ok(()) }
            0x9f => { let v = self.flags(); self.set::<8>(4, v); Ok(()) }
            0xa0 => { let o = self.moffs()?; let v = self.read::<8>(self.data_seg(), o)?; self.set::<8>(AX, v); Ok(()) }
            0xa1 => { let o = self.moffs()?; let v = self.read::<B>(self.data_seg(), o)?; self.set::<B>(AX, v); Ok(()) }
            0xa2 => { let o = self.moffs()?; let v = self.reg::<8>(AX); self.write::<8>(self.data_seg(), o, v) }
            0xa3 => { let o = self.moffs()?; let v = self.reg::<B>(AX); self.write::<B>(self.data_seg(), o, v) }
            0xa8 => { let b = self.fetch::<8>()?; let a = self.reg::<8>(AX); self.alu::<8, 4>(a, b); Ok(()) }
            0xa9 => { let b = self.fetch::<B>()?; let a = self.reg::<B>(AX); self.alu::<B, 4>(a, b); Ok(()) }
            0xb0..=0xb7 => { let v = self.fetch::<8>()?; self.set::<8>((op & 7) as usize, v); Ok(()) }
            0xb8..=0xbf => { let v = self.fetch::<B>()?; self.set::<B>((op & 7) as usize, v); Ok(()) }
            0xc0 | 0xc1 => { let m = self.modrm()?; let n = self.fetch::<8>()?; both!(shift_rm, &m, n) }
            0xd0 | 0xd1 => { let m = self.modrm()?; both!(shift_rm, &m, 1) }
            0xd2 | 0xd3 => { let m = self.modrm()?; let n = self.reg::<8>(CX); both!(shift_rm, &m, n) }
            0xc2 => { let n = self.fetch::<16>()?; let to = self.above::<B>(0)?; self.jump_to::<B>(to)?; let sp = self.r[SP].wrapping_add(B / 8 + n); self.set::<16>(SP, sp); Ok(()) }
            0xc3 => { let to = self.above::<B>(0)?; self.jump_to::<B>(to)?; let sp = self.r[SP].wrapping_add(B / 8); self.set::<16>(SP, sp); Ok(()) }
            0xc4 | 0xc5 => { let m = self.modrm()?; if !m.mem { return Err(UD); } self.load_far::<B>(&m, if op == 0xc4 { ES } else { DS }) }
            0xc6 => { let m = self.modrm()?; if m.reg != 0 { return Err(UD); } let v = self.fetch::<8>()?; self.put::<8>(&m, v) }
            0xc7 => { let m = self.modrm()?; if m.reg != 0 { return Err(UD); } let v = self.fetch::<B>()?; self.put::<B>(&m, v) }
            0xc8 => self.enter::<B>(),
            0xc9 => { let bp = self.r[BP] & 0xffff; let v = self.read::<B>(SS, bp)?; self.set::<16>(SP, bp + B / 8); self.set::<B>(BP, v); Ok(()) }
            0xca | 0xcb => {
                let n = if op == 0xca { self.fetch::<16>()? } else { 0 }; let o = self.above::<B>(0)?; let s = self.above::<B>(B / 8)?;
                self.far::<B>(s as u16, o)?; let sp = self.r[SP].wrapping_add(B / 4 + n); self.set::<16>(SP, sp); self.returned(); Ok(())
            }
            0xcc => self.software(3),
            0xcd => { let v = self.fetch::<8>()? as u8; self.software(v) }
            0xce => if self.of() { self.software(4) } else { Ok(()) },
            0xcf => {
                let o = self.above::<B>(0)?; let s = self.above::<B>(B / 8)?; let f = self.above::<B>(B / 4)?; self.far::<B>(s as u16, o)?;
                let sp = self.r[SP].wrapping_add(3 * B / 8); self.set::<16>(SP, sp); self.set_flags(if B == 32 { f & 0x1_7fff } else { f & 0x7fff | self.fx & 0x1_0000 }); self.returned(); Ok(())
            }
            0xd4 => { let b = self.fetch::<8>()?; if b == 0 { return Err(DE); } let a = self.reg::<8>(AX); self.set::<16>(AX, a / b << 8 | a % b); self.szp::<8>(a % b); self.fa = 0; self.fv = 0; Ok(()) }
            0xd5 => { let b = self.fetch::<8>()?; let ax = self.reg::<16>(AX); let r = self.alu::<8, 0>(ax & 0xff, (ax >> 8) * b & 0xff); self.set::<16>(AX, r); Ok(()) }
            0xd6 => { let v = if self.cf() != 0 { 0xff } else { 0 }; self.set::<8>(AX, v); Ok(()) } // SALC, not in Intel's manual of the time
            0xd7 => { let o = if self.a32 { self.r[BX].wrapping_add(self.reg::<8>(AX)) } else { self.r[BX].wrapping_add(self.reg::<8>(AX)) & 0xffff }; let v = self.read::<8>(self.data_seg(), o)?; self.set::<8>(AX, v); Ok(()) }
            0xd8..=0xdf => self.x87::<B>(op),
            0xe0..=0xe3 => {
                let d = sext(self.fetch::<8>()?, 8); let was = self.r[CX]; if op != 0xe3 { if self.a32 { self.r[CX] = was.wrapping_sub(1); } else { self.set::<16>(CX, was.wrapping_sub(1)); } }
                let c = if self.a32 { self.r[CX] } else { self.r[CX] & 0xffff }; let y = match op { 0xe0 => c != 0 && self.fz != 0, 0xe1 => c != 0 && self.fz == 0, 0xe2 => c != 0, _ => c == 0 };
                let r = self.jump_if::<B>(d, y); if r.is_err() { self.r[CX] = was; } r
            }
            0xe4 => { let p = self.fetch::<8>()?; let v = self.port_in::<8>(p); self.set::<8>(AX, v); Ok(()) }
            0xe5 => { let p = self.fetch::<8>()?; let v = self.port_in::<B>(p); self.set::<B>(AX, v); Ok(()) }
            0xe6 => { let p = self.fetch::<8>()?; let v = self.reg::<8>(AX); self.port_out::<8>(p, v); Ok(()) }
            0xe7 => { let p = self.fetch::<8>()?; let v = self.reg::<B>(AX); self.port_out::<B>(p, v); Ok(()) }
            0xec => { let v = self.port_in::<8>(self.r[DX] & 0xffff); self.set::<8>(AX, v); Ok(()) }
            0xed => { let v = self.port_in::<B>(self.r[DX] & 0xffff); self.set::<B>(AX, v); Ok(()) }
            0xee => { let v = self.reg::<8>(AX); self.port_out::<8>(self.r[DX] & 0xffff, v); Ok(()) }
            0xef => { let v = self.reg::<B>(AX); self.port_out::<B>(self.r[DX] & 0xffff, v); Ok(()) }
            0xe8 => { let d = self.fetch::<B>()?; let ip = self.ip; let to = ip.wrapping_add(d); if B == 32 && to > 0xffff { return Err(GP); } self.push::<B>(ip)?; self.jump_to::<B>(to) }
            0xe9 => { let d = self.fetch::<B>()?; self.jump_if::<B>(d, true) }
            0xea => { let o = self.fetch::<B>()?; let s = self.fetch::<16>()?; self.far::<B>(s as u16, o) }
            0xeb => { let d = sext(self.fetch::<8>()?, 8); self.jump_if::<B>(d, true) }
            0xf1 => self.software(1),
            0xf4 => { self.halted = true; self.deadline = 0; Ok(()) }
            0xf5 => { let c = self.cf() == 0; self.set_cf(c); Ok(()) }
            0xf8 => { self.set_cf(false); Ok(()) }
            0xf9 => { self.set_cf(true); Ok(()) }
            0xfa => { self.fx &= !IF; Ok(()) }
            0xfb => { if self.fx & IF == 0 { self.fx |= IF; self.shade(); } Ok(()) }
            0xfc => { self.fx &= !DF; Ok(()) }
            0xfd => { self.fx |= DF; Ok(()) }
            0xf6 => self.group3::<8>(), 0xf7 => self.group3::<B>(),
            0xfe => { let m = self.modrm()?; if m.reg > 1 { return Err(UD); } self.lockable(&m)?; let a = self.get::<8>(&m)?; let r = self.incdec::<8>(a, m.reg == 1); self.put::<8>(&m, r) }
            0xff => self.group5::<B>(),
        }
    }
    #[inline(always)] fn data_seg(&self) -> usize { if self.seg < 6 { self.seg } else { DS } }
    #[inline(always)] fn moffs(&mut self) -> R<u32> { if self.a32 { self.fetch::<32>() } else { self.fetch::<16>() } }
    #[inline(always)] fn next_off(&self, off: u32, by: u32) -> u32 { if self.a32 { off.wrapping_add(by) } else { off + by & 0xffff } }
    fn shade(&mut self) { self.shadow = true; self.deadline = 0; }
    fn push_seg<const B: u32>(&mut self, v: u16) -> R { // a 386 moves the stack by four and writes two
        if B == 16 { return self.push::<16>(v as u32); }
        let sp = self.r[SP].wrapping_sub(4) & 0xffff; self.write::<16>(SS, sp, v as u32)?; self.set::<16>(SP, sp); Ok(())
    }
    fn pop_seg<const B: u32>(&mut self, i: usize) -> R { let v = self.above::<16>(0)?; let sp = self.r[SP].wrapping_add(B / 8); self.set::<16>(SP, sp); self.set_seg(i, v as u16); if i == SS { self.shade(); } Ok(()) }
    fn load_far<const B: u32>(&mut self, m: &Rm, seg: usize) -> R { let o = self.read::<B>(m.seg, m.off)?; let s = self.read::<16>(m.seg, self.next_off(m.off, B / 8))?; self.set_seg(seg, s as u16); self.set::<B>(m.reg, o); Ok(()) }
    fn enter<const B: u32>(&mut self) -> R {
        let n = self.fetch::<16>()?; let level = self.fetch::<8>()? & 31; let (sp0, bp0) = (self.r[SP], self.r[BP]);
        let r = (|| -> R {
            self.push::<B>(bp0)?; let frame = self.r[SP];
            if level > 0 { let mut bp = bp0; for _ in 1..level { bp = bp.wrapping_sub(B / 8); let v = self.read::<B>(SS, bp & 0xffff)?; self.push::<B>(v)?; } self.push::<B>(frame)?; }
            self.set::<B>(BP, frame); let sp = self.r[SP].wrapping_sub(n); self.set::<16>(SP, sp); Ok(())
        })();
        if r.is_err() { self.r[SP] = sp0; self.r[BP] = bp0; } r
    }
    fn group3<const B: u32>(&mut self) -> R {
        let m = self.modrm()?; if self.lock && !(m.mem && (m.reg == 2 || m.reg == 3)) { return Err(UD); }
        if m.reg < 2 { let b = self.fetch::<B>()?; let a = self.get::<B>(&m)?; self.alu::<B, 4>(a, b); return Ok(()); }
        let a = self.get::<B>(&m)?;
        match m.reg { 2 => self.put::<B>(&m, !a), 3 => { let r = self.alu::<B, 5>(0, a); self.put::<B>(&m, r) } 4 => { self.mul::<B>(a, false); Ok(()) } 5 => { self.mul::<B>(a, true); Ok(()) } 6 => self.div::<B>(a, false), _ => self.div::<B>(a, true) }
    }
    fn group5<const B: u32>(&mut self) -> R {
        let m = self.modrm()?; if self.lock && !(m.mem && m.reg < 2) { return Err(UD); }
        match m.reg {
            0 | 1 => { let a = self.get::<B>(&m)?; let r = self.incdec::<B>(a, m.reg == 1); self.put::<B>(&m, r) }
            2 => { let to = self.get::<B>(&m)?; if B == 32 && to > 0xffff { return Err(GP); } let ip = self.ip; self.push::<B>(ip)?; self.jump_to::<B>(to) }
            4 => { let to = self.get::<B>(&m)?; self.jump_to::<B>(to) }
            3 | 5 => { if !m.mem { return Err(UD); } let o = self.read::<B>(m.seg, m.off)?; let s = self.read::<16>(m.seg, self.next_off(m.off, B / 8))? as u16; if m.reg == 3 { self.call_far::<B>(s, o) } else { self.far::<B>(s, o) } }
            6 => { let v = self.get::<B>(&m)?; self.push::<B>(v) }
            _ => Err(UD),
        }
    }
    fn software(&mut self, v: u8) -> R {
        let ip = self.ip; if !self.trace.on[v as usize] { return self.interrupt(v, ip); }
        self.trace_call(v); self.interrupt(v, ip)
    }
    #[inline(always)] fn returned(&mut self) { if self.trace.open() { self.trace_return(); } }
    #[inline(always)] fn port_in<const B: u32>(&mut self, p: u32) -> u32 { self.bus.now = self.time(); let v = self.bus.port_in::<B>(p as u16); if p == 0x60 { self.deadline = 0; } if self.trace.ports & 1 != 0 { self.trace.port(false, p as u16, B, v, self.bus.now, self.s[CS], self.start as u16); } v }
    #[inline(always)] fn port_out<const B: u32>(&mut self, p: u32, v: u32) { self.bus.now = self.time(); if self.trace.ports & 2 != 0 { self.trace.port(true, p as u16, B, v, self.bus.now, self.s[CS], self.start as u16); } self.bus.port_out::<B>(p as u16, v); self.deadline = 0; }

    /// The string instructions, with REP. A long one can be interrupted between two elements, as on the processor: then it starts again with what is left.
    fn string<const B: u32>(&mut self, op: u8) -> R {
        let step = if self.fx & DF != 0 { (B / 8).wrapping_neg() } else { B / 8 }; let (from, a32, rep) = (self.data_seg(), self.a32, self.rep); let wide = if a32 { !0 } else { 0xffff };
        let compares = matches!(op, 0xa6 | 0xa7 | 0xae | 0xaf);
        loop {
            if rep != 0 && self.r[CX] & wide == 0 { return Ok(()); }
            let (si, di) = (self.r[SI] & wide, self.r[DI] & wide); let mut s = false; let mut d = false;
            match op & 0xfe {
                0xa4 => { let v = self.read::<B>(from, si)?; self.write::<B>(ES, di, v)?; s = true; d = true; }
                0xa6 => { let a = self.read::<B>(from, si)?; let b = self.read::<B>(ES, di)?; self.alu::<B, 7>(a, b); s = true; d = true; }
                0xaa => { let v = self.reg::<B>(AX); self.write::<B>(ES, di, v)?; d = true; }
                0xac => { let v = self.read::<B>(from, si)?; self.set::<B>(AX, v); s = true; }
                0xae => { let a = self.reg::<B>(AX); let b = self.read::<B>(ES, di)?; self.alu::<B, 7>(a, b); d = true; }
                0x6c => { if di > 0x10000 - B / 8 { return Err(GP); } let v = self.port_in::<B>(self.r[DX] & 0xffff); self.write::<B>(ES, di, v)?; d = true; }
                _ => { let v = self.read::<B>(from, si)?; self.port_out::<B>(self.r[DX] & 0xffff, v); s = true; }
            }
            if s { self.r[SI] = self.r[SI] & !wide | self.r[SI].wrapping_add(step) & wide; }
            if d { self.r[DI] = self.r[DI] & !wide | self.r[DI].wrapping_add(step) & wide; }
            if rep == 0 { return Ok(()); }
            self.r[CX] = self.r[CX] & !wide | self.r[CX].wrapping_sub(1) & wide;
            if compares && (self.fz == 0) != (rep == 0xf3) { return Ok(()); }
            if self.r[CX] & wide == 0 { return Ok(()); }
            if self.icount + 1 >= self.deadline { return Err(AGAIN); } self.icount += 1; // starting again counts as the next element, so a look at the devices costs nothing
        }
    }

    fn exec_0f<const B: u32>(&mut self) -> R {
        let op = self.fetch::<8>()? as u8;
        if self.lock && !matches!(op, 0xa3 | 0xab | 0xb3 | 0xbb | 0xba) { return Err(UD); }
        match op {
            0x01 => {
                let m = self.modrm()?;
                match m.reg {
                    0 | 1 => { if !m.mem { return Err(UD); } let t = if m.reg == 0 { self.gdt } else { self.idt }; self.write::<16>(m.seg, m.off, t.1)?; self.write::<32>(m.seg, self.next_off(m.off, 2), t.0) }
                    2 | 3 => { if !m.mem { return Err(UD); } let l = self.read::<16>(m.seg, m.off)?; let b = self.read::<32>(m.seg, self.next_off(m.off, 2))?; let t = (if B == 16 { b & 0xff_ffff } else { b }, l); if m.reg == 2 { self.gdt = t; } else { self.idt = t; } Ok(()) }
                    4 => { let v = self.cr0; if m.mem { self.write::<16>(m.seg, m.off, v) } else { self.set::<B>(m.rm, v); Ok(()) } }
                    6 => { let v = self.get::<16>(&m)?; let c = self.cr0 & !14 | v & 15; self.set_cr0(c) }
                    _ => Err(UD),
                }
            }
            0x06 => { self.cr0 &= !8; Ok(()) }
            0x20 | 0x22 => {
                let m = self.fetch::<8>()?; let (n, g) = (m >> 3 & 7, (m & 7) as usize);
                if op == 0x20 { self.r[g] = match n { 0 => self.cr0, 2 => self.cr2, 3 => self.cr3, _ => return Err(UD) }; } else { let v = self.r[g]; match n { 0 => return self.set_cr0(v), 2 => self.cr2 = v, 3 => self.cr3 = v, _ => return Err(UD) } } Ok(())
            }
            0x21 => { let m = self.fetch::<8>()?; self.r[(m & 7) as usize] = self.dr[(m >> 3 & 7) as usize]; Ok(()) }
            0x23 => { let m = self.fetch::<8>()?; self.dr[(m >> 3 & 7) as usize] = self.r[(m & 7) as usize]; Ok(()) }
            0x24 | 0x26 => { self.fetch::<8>()?; Ok(()) } // the test registers of the TLB, which isn't here
            0x3f => self.service(),
            0x80..=0x8f => { let d = self.fetch::<B>()?; let y = self.cond(op); self.jump_if::<B>(d, y) }
            0x90..=0x9f => { let m = self.modrm()?; let v = self.cond(op) as u32; self.put::<8>(&m, v) }
            0xa0 | 0xa8 => { let v = self.s[if op == 0xa0 { FS } else { GS }]; self.push_seg::<B>(v) }
            0xa1 | 0xa9 => self.pop_seg::<B>(if op == 0xa1 { FS } else { GS }),
            0xa4 | 0xac => { let m = self.modrm()?; let n = self.fetch::<8>()?; self.double::<B>(&m, n, op == 0xa4) }
            0xa5 | 0xad => { let m = self.modrm()?; let n = self.reg::<8>(CX); self.double::<B>(&m, n, op == 0xa5) }
            0xa3 | 0xab | 0xb3 | 0xbb => { let mut m = self.modrm()?; let i = self.reg::<B>(m.reg); if m.mem { let by = (sext(i, B) as i32 >> if B == 16 { 4 } else { 5 }) as u32; m.off = m.off.wrapping_add(by.wrapping_mul(B / 8)); if !self.a32 { m.off &= 0xffff; } } self.bit::<B>(&m, i, op >> 3 & 3) }
            0xba => { let m = self.modrm()?; if m.reg < 4 { return Err(UD); } let i = self.fetch::<8>()?; self.bit::<B>(&m, i, m.reg as u8 & 3) }
            0xaf => { let m = self.modrm()?; let b = self.get::<B>(&m)?; let a = self.reg::<B>(m.reg); self.imul_to::<B>(m.reg, a, b); Ok(()) }
            0xb2 | 0xb4 | 0xb5 => { let m = self.modrm()?; if !m.mem { return Err(UD); } self.load_far::<B>(&m, match op { 0xb2 => SS, 0xb4 => FS, _ => GS }) }
            0xb6 => { let m = self.modrm()?; let v = self.get::<8>(&m)?; self.set::<B>(m.reg, v); Ok(()) }
            0xb7 => { let m = self.modrm()?; let v = self.get::<16>(&m)?; self.set::<B>(m.reg, v); Ok(()) }
            0xbe => { let m = self.modrm()?; let v = sext(self.get::<8>(&m)?, 8); self.set::<B>(m.reg, v); Ok(()) }
            0xbf => { let m = self.modrm()?; let v = sext(self.get::<16>(&m)?, 16); self.set::<B>(m.reg, v); Ok(()) }
            0xbc | 0xbd => { let m = self.modrm()?; let v = self.get::<B>(&m)?; self.fz = v; if v != 0 { let r = if op == 0xbc { v.trailing_zeros() } else { 31 - v.leading_zeros() }; self.set::<B>(m.reg, r); } Ok(()) }
            _ => Err(UD),
        }
    }
    /// K: 0 BT, 1 BTS, 2 BTR, 3 BTC.
    fn bit<const B: u32>(&mut self, m: &Rm, i: u32, k: u8) -> R {
        if self.lock && (!m.mem || k == 0) { return Err(UD); }
        let i = i & (B - 1); let a = self.get::<B>(m)?; self.set_cf(a >> i & 1 != 0); match k { 0 => Ok(()), 1 => self.put::<B>(m, a | 1 << i), 2 => self.put::<B>(m, a & !(1 << i)), _ => self.put::<B>(m, a ^ 1 << i) }
    }
    fn set_cr0(&mut self, v: u32) -> R {
        if v & 1 != 0 { self.stop = Some(format!("the program at {:04x}:{:04x} switched to protected mode, which this machine doesn't have", self.s[CS], self.start)); return Err(AGAIN); }
        self.cr0 = v & 0xe | self.cr0 & 0x10; Ok(())
    }
}

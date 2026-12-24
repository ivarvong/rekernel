// SPDX-License-Identifier: MIT
//! An arm64 processor: enough of ARMv8.0-A at EL1 and EL0 to boot an unmodified kernel.
//! One interpreter loop, no JIT. Nothing here can ask the host anything.
use crate::devices::Devices;
#[path = "fast.rs"]
mod fast;
use crate::watch::Watch;

pub const RAM: u64 = 0x4000_0000;
const TLB: usize = 1024;

/// Address spaces whose translations are still in the TLB, by the registers that name them, so that a switch
/// between two of them keeps both. Only the guest's own TLBI instructions forget them, as on the real processor.
struct Spaces {
    low: [(u64, u64, u64); 16], high: [(u64, u64, u64); 16], turn: usize, last: u64, // (ttbr0, asid, tag), (ttbr1, asid if any entry there belongs to one, tag)
    blocks: [u64; 64], giant: bool, high_asid: bool, // 2 MB regions that came from a block, 1 GB blocks, entries of the high half that belong to an ASID
}
const NOBODY: u64 = u64::MAX;
impl Spaces { fn none(&mut self) { self.low = [(NOBODY, 0, 0); 16]; self.high = [(NOBODY, 0, 0); 16]; self.blocks = [0; 64]; self.giant = false; self.high_asid = false; } }
#[derive(Clone, Copy)]
struct Tlb { tag: u64, off: u64 } // host offset into ram = va + off

/// A synchronous exception that an instruction causes.
pub struct Trap { ec: u32, iss: u32, far: Option<u64> }
pub(crate) type R<T> = Result<T, Trap>;
#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Acc { R = 0, W = 1, X = 2 }

pub struct Cpu {
    pub x: [u64; 32], // [31] is scratch
    pub sp: [u64; 2],
    pub pc: u64,
    pub el: usize,
    pub spsel: usize,
    n: bool, z: bool, c: bool, v: bool,
    daif: u32,
    pub q: [u128; 32],
    pub fpcr: u32, pub fpsr: u32,
    excl: Option<(u64, u32)>,
    pub sys: Sys,
    tlb: Vec<[Tlb; TLB]>, // [el * 3 + access]
    gen: [u64; 2], // the tag of the address space in use, for the low and the high half
    spaces: Spaces,
    pub ram: Vec<u8>,
    pub dev: Devices,
    pub icount: u64,
    pub skipped: u64, // virtual time that no instruction accounts for
    pub deadline: u64, // the instruction count at which the loop has to look at devices again
    pending: bool, // an interrupt waits, by the last look at the devices
    code: u64, code_off: u64, code_len: u64, decoded: fast::Decoded, // the page that instructions come from now, where it is in ram, and 4096, or 0 for none
    pub wfi: bool,
    il: bool, ss: bool, stepped: u32, // PSTATE.IL and PSTATE.SS, and the syndrome of the step that has just run, or 0
    careful: bool, // SCTLR.A or a watchpoint is on: each access is looked at first, and nothing runs in fast.rs
    pub odd: Vec<String>, // registers and operations that this processor doesn't know and that the guest used: undefined, as on hardware
    pub stop: Option<String>,
    pub plant_clock: u64, // the read of the clock that is 1 ns off, for tests
    pub reads: u64,
    pub watch: Watch,
    pub plain: bool, // use the plain loop, to compare
    pub branches: u64, // hash of the path taken, for finding where two runs part
}

#[derive(Default, Clone)]
pub struct Sys {
    pub sctlr: u64, pub ttbr0: u64, ttbr1: u64, tcr: u64, mair: u64, pub vbar: u64, pub elr: u64, spsr: u64, pub esr: u64, pub far: u64,
    tpidr_el0: u64, tpidrro: u64, pub tpidr_el1: u64, contextidr: u64, cpacr: u64, par: u64, cntkctl: u64, mdscr: u64, debug: [[u64; 6]; 4], // DBGBVR, DBGBCR, DBGWVR, DBGWCR
}

const fn sr(op0: u32, op1: u32, crn: u32, crm: u32, op2: u32) -> u32 { op0 << 14 | op1 << 11 | crn << 7 | crm << 3 | op2 }
#[inline(always)] pub(crate) fn bits(i: u32, hi: u32, lo: u32) -> u32 { (i >> lo) & ((1u32 << (hi - lo + 1)) - 1) }
#[inline(always)] pub(crate) fn sext(v: u64, bits: u32) -> u64 { ((v << (64 - bits)) as i64 >> (64 - bits)) as u64 }
pub(crate) fn undef() -> Trap { Trap { ec: 0, iss: 0, far: None } }

fn bitmask(n: u32, imms: u32, immr: u32, sf: bool) -> Option<(u64, u64)> {
    let len = 31 - ((n << 6) | (!imms & 0x3f)).leading_zeros().min(31);
    if (n << 6 | (!imms & 0x3f)) == 0 || len < 1 { return None; }
    if !sf && n == 1 { return None; }
    let size = 1u32 << len; let levels = size - 1;
    let (s, r) = (imms & levels, immr & levels);
    let d = s.wrapping_sub(r) & levels;
    let ones = |k: u32| if k >= 64 { u64::MAX } else { (1u64 << k) - 1 };
    let welem = ones(s + 1); let telem = ones(d + 1);
    let mask = ones(size);
    let ror = if r == 0 { welem } else { ((welem >> r) | (welem << (size - r))) & mask };
    let rep = |e: u64| { let mut o = 0u64; let mut i = 0; while i < 64 { o |= e << i; i += size; } o };
    Some((rep(ror), rep(telem)))
}

impl Cpu {
    pub fn new(ram: usize, dev: Devices) -> Cpu {
        Cpu { x: [0; 32], sp: [0; 2], pc: RAM, el: 1, spsel: 1, n: false, z: false, c: false, v: false, daif: 0xf, q: [0; 32], fpcr: 0, fpsr: 0,
            excl: None, sys: Sys::default(), tlb: vec![[Tlb { tag: u64::MAX, off: 0 }; TLB]; 6], gen: [0; 2], spaces: Spaces { low: [(NOBODY, 0, 0); 16], high: [(NOBODY, 0, 0); 16], turn: 0, last: 0, blocks: [0; 64], giant: false, high_asid: false }, ram: vec![0; ram], dev,
            icount: 0, skipped: 0, deadline: 0, pending: false, code: 0, code_off: 0, code_len: 0, decoded: Default::default(), wfi: false, il: false, ss: false, stepped: 0, careful: false, odd: vec![], stop: None, plant_clock: u64::MAX, reads: 0, watch: Watch::default(), plain: false, branches: 0 }
    }
    #[inline(always)] pub fn vtime(&self) -> u64 { self.icount + self.skipped }

    // ---- memory
    #[inline(always)] fn tag(&self, va: u64) -> u64 { (va >> 12) | self.gen[(va >> 55 & 1) as usize] << 52 }
    fn new_tag(&mut self) -> u64 { self.spaces.last += 1; self.spaces.last }
    /// Forgets everything.
    fn flush(&mut self) { self.spaces.none(); self.space(); }
    /// Takes the tags of the address spaces that TTBR0 and TTBR1 name now.
    fn space(&mut self) {
        self.code_len = 0;
        if self.spaces.last >= 0xff0 { self.spaces.last = 0; self.spaces.none(); for t in self.tlb.iter_mut() { for e in t.iter_mut() { e.tag = u64::MAX; } } }
        let asid = self.asid(); let base = self.sys.ttbr1 & 0x0000_ffff_ffff_fffe; let base0 = self.sys.ttbr0 & 0x0000_ffff_ffff_fffe;
        self.gen[0] = match self.spaces.low.iter().find(|e| e.0 == base0 && e.1 == asid) { Some(e) => e.2, None => { let k = self.new_tag(); self.spaces.turn += 1; self.spaces.low[self.spaces.turn % 16] = (base0, asid, k); k } };
        let own = if self.spaces.high_asid { asid } else { 0 };
        self.gen[1] = match self.spaces.high.iter().find(|e| e.0 == base && e.1 == own) { Some(e) => e.2, None => { let k = self.new_tag(); self.spaces.turn += 1; self.spaces.high[self.spaces.turn % 16] = (base, own, k); k } };
    }
    fn asid(&self) -> u64 { (if self.sys.tcr >> 22 & 1 == 1 { self.sys.ttbr1 } else { self.sys.ttbr0 }) >> 48 }
    fn flush_asid(&mut self, asid: u64) {
        if self.spaces.high_asid { return self.flush(); }
        for e in self.spaces.low.iter_mut() { if e.1 == asid { e.0 = NOBODY; } } self.space();
    }
    fn flush_va(&mut self, va: u64) {
        self.code_len = 0;
        if self.spaces.giant { return self.flush(); }
        let i = (va >> 12) as usize % TLB; for t in self.tlb.iter_mut() { t[i].tag = u64::MAX; }
        // One TLBI of a 2 MB block ends all of it.
        let r = (va >> 21) as usize; if self.spaces.blocks[r >> 6 & 63] >> (r & 63) & 1 == 1 {
            let at = (va >> 21 << 9) as usize % TLB; for t in self.tlb.iter_mut() { for e in &mut t[at..at + 512] { if (e.tag ^ va >> 12) << 20 >> 29 == 0 { e.tag = u64::MAX; } } } }
    }
    fn phys<const N: usize>(&self, pa: u64) -> Option<usize> {
        let o = pa.wrapping_sub(RAM); if o <= (self.ram.len() - N) as u64 { Some(o as usize) } else { None }
    }
    fn fault(&self, acc: Acc, el: usize, va: u64, code: u32) -> Trap {
        // from a lower level: 0x20 and 0x24; from this one: 0x21 and 0x25
        let _ = el;
        let same = (self.el == 1) as u32;
        match acc { Acc::X => Trap { ec: 0x20 + same, iss: code, far: Some(va) }, _ => Trap { ec: 0x24 + same, iss: code | ((acc == Acc::W) as u32) << 6, far: Some(va) } }
    }
    /// Walks the page tables. Gives the physical address, or the fault status code.
    pub(crate) fn walk(&self, va: u64, acc: Acc, el: usize) -> Result<u64, u32> { self.walk_with(va, acc, el).map(|w| w.0) }
    /// Also gives the level of the last table and the descriptor.
    fn walk_with(&self, va: u64, acc: Acc, el: usize) -> Result<(u64, u32, u64), u32> {
        if self.sys.sctlr & 1 == 0 { return if va >> 40 != 0 { Err(0) } else { Ok((va, 3, 0)) }; }
        let high = va >> 55 & 1 == 1;
        let (mut table, tsz, tbi, epd) = if high { (self.sys.ttbr1, self.sys.tcr >> 16 & 63, self.sys.tcr >> 38 & 1, self.sys.tcr >> 23 & 1) } else { (self.sys.ttbr0, self.sys.tcr & 63, self.sys.tcr >> 37 & 1, self.sys.tcr >> 7 & 1) };
        let vb = 64 - tsz as u32;
        let top = if tbi == 1 { sext(va, 56) } else { va };
        if (if high { !top } else { top }) >> vb != 0 || epd == 1 { return Err(0b000100); }
        let start = (4 - (vb - 12 + 8) / 9) as u32; let first = vb.saturating_sub(39u32.saturating_sub(9 * start)).clamp(1, 9);
        table &= 0x0000_ffff_ffff_ffff & !((8u64 << first).max(64) - 1);
        let ps = [32, 36, 40][(self.sys.tcr >> 32 & 7).min(2) as usize]; if table >> ps != 0 { return Err(0); }
        let (mut ap_table_ro, mut ap_table_noel0, mut uxn_t, mut pxn_t) = (false, false, false, false);
        for level in start..4 {
            let shift = 12 + 9 * (3 - level);
            let idx = va >> shift & if level == start { (1 << (vb - shift).min(9)) - 1 } else { 511 };
            let Some(o) = self.phys::<8>(table + idx * 8) else { return Err(0b010100 + level) };
            let d = u64::from_le_bytes(self.ram[o..o + 8].try_into().unwrap());
            if d & 1 == 0 || (d & 2 == 0 && (level == 0 || level == 3)) { return Err(0b000100 + level); }
            if d << 16 >> 28 >> (ps - 12) != 0 { return Err(level); } // an address that the processor doesn't have
            if level < 3 && d & 2 != 0 {
                ap_table_ro |= d >> 62 & 1 == 1; ap_table_noel0 |= d >> 61 & 1 == 1; uxn_t |= d >> 60 & 1 == 1; pxn_t |= d >> 59 & 1 == 1;
                table = d & 0x0000_ffff_ffff_f000; continue;
            }
            if d >> 10 & 1 == 0 { return Err(0b001000 + level); }
            let ro = d >> 7 & 1 == 1 || ap_table_ro; let el0 = d >> 6 & 1 == 1 && !ap_table_noel0;
            let (uxn, pxn) = (d >> 54 & 1 == 1 || uxn_t, d >> 53 & 1 == 1 || pxn_t);
            let wxn = self.sys.sctlr >> 19 & 1 == 1;
            let ok = match (el, acc) {
                (0, Acc::R) => el0, (0, Acc::W) => el0 && !ro, (0, Acc::X) => !uxn && !(wxn && el0 && !ro),
                (_, Acc::R) => true, (_, Acc::W) => !ro, (_, Acc::X) => !pxn && !(el0 && !ro) && !(wxn && !ro),
            };
            if !ok { return Err(0b001100 + level); }
            let m = (1u64 << shift) - 1;
            return Ok(((d & 0x0000_ffff_ffff_f000 & !m) | (va & m), level, d));
        }
        Err(0b000111)
    }
    /// Gives Ok(offset into ram), or Err(None) for a device address in `self.dev_pa`.
    #[inline(always)]
    pub(crate) fn lookup(&mut self, va: u64, acc: Acc, el: usize) -> R<Result<usize, u64>> {
        let e = unsafe { *self.tlb.get_unchecked(el * 3 + acc as usize).get_unchecked((va >> 12) as usize % TLB) };
        if e.tag == self.tag(va) { return Ok(Ok(va.wrapping_add(e.off) as usize)); }
        self.miss(va, acc, el)
    }
    /// What a descriptor points to is device memory, by MAIR_EL1. Without translation (0) it is taken as normal memory.
    fn device(&self, d: u64) -> bool { d != 0 && self.sys.mair >> (8 * (d >> 2 & 7)) & 0xf0 == 0 }
    fn misaligned(&self, acc: Acc, va: u64) -> Trap { self.fault(acc, self.el, va, 0b100001) }
    #[cold] #[inline(never)]
    fn miss(&mut self, va: u64, acc: Acc, el: usize) -> R<Result<usize, u64>> {
        let (pa, level, d) = match self.walk_with(va, acc, el) { Ok(w) => w, Err(c) => return Err(self.fault(acc, el, va, c)) };
        if level < 2 { self.spaces.giant = true; } else if level == 2 { let r = (va >> 21) as usize; self.spaces.blocks[r >> 6 & 63] |= 1 << (r & 63); }
        if va >> 55 & 1 == 1 && d >> 11 & 1 == 1 && !self.spaces.high_asid { self.spaces.high_asid = true; let asid = self.asid(); for e in self.spaces.high.iter_mut() { if e.2 == self.gen[1] { e.1 = asid; } } } // until now it held only what belongs to all; from now on the ASID is part of the name
        if self.device(d) { return Ok(Err(pa)); }
        match self.phys::<4096>(pa & !4095) {
            Some(o) => {
                if acc == Acc::W { self.code_written(o >> 12); }
                let tag = self.tag(va);
                self.tlb[el * 3 + acc as usize][(va >> 12) as usize % TLB] = Tlb { tag, off: (o as u64).wrapping_sub(va & !4095) };
                Ok(Ok(o + (va & 4095) as usize))
            }
            None => Ok(Err(pa)),
        }
    }
    #[inline(always)]
    pub(crate) fn load(&mut self, va: u64, size: u32, el: usize) -> R<u64> {
        let n = 1usize << size; if self.careful { self.look(va, n as u64, Acc::R, el)?; }
        if (va & 4095) as usize + n > 4096 {
            if self.lookup(va, Acc::R, el)?.is_err() { return Err(self.misaligned(Acc::R, va)); }
            let mut v = 0u64; for i in 0..n { v |= self.load(va.wrapping_add(i as u64), 0, el)? << (8 * i); } return Ok(v);
        }
        match self.lookup(va, Acc::R, el)? {
            Ok(o) => unsafe {
                let p = self.ram.as_ptr().add(o);
                Ok(match size { 0 => *p as u64, 1 => (p as *const u16).read_unaligned() as u64, 2 => (p as *const u32).read_unaligned() as u64, _ => (p as *const u64).read_unaligned() })
            },
            Err(pa) => { if pa & (n as u64 - 1) != 0 && self.sys.sctlr & 1 == 1 { return Err(self.misaligned(Acc::R, va)); } if let Some(o) = self.phys::<8>(pa & !7) { let o = o + (pa & 7) as usize; let mut b = [0u8; 8]; b[..n].copy_from_slice(&self.ram[o..o + n]); return Ok(u64::from_le_bytes(b)); }
                let t = self.vtime(); let r = self.dev.read(pa, size, t); self.deadline = 0; r.ok_or_else(|| self.fault(Acc::R, el, va, 0b010000)) }
        }
    }
    #[inline(always)]
    pub(crate) fn store(&mut self, va: u64, size: u32, v: u64, el: usize) -> R<()> {
        let n = 1usize << size; if self.careful { self.look(va, n as u64, Acc::W, el)?; }
        if (va & 4095) as usize + n > 4096 {
            if self.lookup(va, Acc::W, el)?.is_err() { return Err(self.misaligned(Acc::W, va)); } self.lookup(va.wrapping_add(n as u64) & !4095, Acc::W, el)?;
            for i in 0..n { self.store(va.wrapping_add(i as u64), 0, v >> (8 * i) & 0xff, el)?; } return Ok(());
        }
        match self.lookup(va, Acc::W, el)? {
            Ok(o) => unsafe {
                let p = self.ram.as_mut_ptr().add(o);
                match size { 0 => *p = v as u8, 1 => (p as *mut u16).write_unaligned(v as u16), 2 => (p as *mut u32).write_unaligned(v as u32), _ => (p as *mut u64).write_unaligned(v) }
                Ok(())
            },
            Err(pa) => { if pa & (n as u64 - 1) != 0 && self.sys.sctlr & 1 == 1 { return Err(self.misaligned(Acc::W, va)); }
                if let Some(o) = self.phys::<8>(pa & !7) { self.code_forget(Some(o >> 12)); let o = o + (pa & 7) as usize; self.ram[o..o + n].copy_from_slice(&v.to_le_bytes()[..n]); return Ok(()); }
                let t = self.vtime(); let ok = self.dev.write(pa, size, v, t, &mut self.ram); self.deadline = 0;
                if ok { Ok(()) } else { Err(self.fault(Acc::W, el, va, 0b010000)) }
            }
        }
    }

    // ---- registers
    #[inline(always)] pub(crate) fn r(&self, i: u32) -> u64 { if i == 31 { 0 } else { self.x[i as usize] } }
    #[inline(always)] pub(crate) fn w(&mut self, i: u32, v: u64, sf: bool) { if i != 31 { self.x[i as usize] = if sf { v } else { v as u32 as u64 } } }
    #[inline(always)] fn spi(&self) -> usize { if self.el == 0 { 0 } else { self.spsel } }
    #[inline(always)] pub(crate) fn rsp(&self, i: u32) -> u64 { if i == 31 { self.sp[self.spi()] } else { self.x[i as usize] } }
    #[inline(always)] pub(crate) fn wsp(&mut self, i: u32, v: u64, sf: bool) { let v = if sf { v } else { v as u32 as u64 }; if i == 31 { let s = self.spi(); self.sp[s] = v } else { self.x[i as usize] = v } }
    pub(crate) fn nzcv(&self) -> u32 { (self.n as u32) << 31 | (self.z as u32) << 30 | (self.c as u32) << 29 | (self.v as u32) << 28 }
    pub(crate) fn set_nzcv(&mut self, v: u32) { self.n = v >> 31 & 1 == 1; self.z = v >> 30 & 1 == 1; self.c = v >> 29 & 1 == 1; self.v = v >> 28 & 1 == 1; }
    #[inline(always)] fn addc(&mut self, a: u64, b: u64, c: bool, sf: bool, flags: bool) -> u64 {
        if sf {
            let (s, c1) = a.overflowing_add(b); let (s, c2) = s.overflowing_add(c as u64);
            if flags { self.n = (s as i64) < 0; self.z = s == 0; self.c = c1 | c2; self.v = (!(a ^ b) & (a ^ s)) >> 63 == 1; }
            s
        } else {
            let (a, b) = (a as u32, b as u32);
            let (s, c1) = a.overflowing_add(b); let (s, c2) = s.overflowing_add(c as u32);
            if flags { self.n = (s as i32) < 0; self.z = s == 0; self.c = c1 | c2; self.v = (!(a ^ b) & (a ^ s)) >> 31 == 1; }
            s as u64
        }
    }
    #[inline(always)] fn logic_flags(&mut self, v: u64, sf: bool) { self.n = if sf { (v as i64) < 0 } else { (v as i32) < 0 }; self.z = if sf { v == 0 } else { v as u32 == 0 }; self.c = false; self.v = false; }
    #[inline(always)] pub(crate) fn cond(&self, c: u32) -> bool {
        let r = match c >> 1 { 0 => self.z, 1 => self.c, 2 => self.n, 3 => self.v, 4 => self.c && !self.z, 5 => self.n == self.v, 6 => self.n == self.v && !self.z, _ => return true };
        r ^ (c & 1 == 1)
    }

    // ---- exceptions
    fn enter(&mut self, kind: u64, ret: u64) {
        let mode = if self.el == 0 { 0 } else { 4 | self.spsel as u32 };
        self.sys.spsr = (self.nzcv() | (self.ss as u32) << 21 | (self.il as u32) << 20 | self.daif << 6 | mode) as u64; self.il = false; self.ss = false; self.stepped = 0; if self.sys.mdscr & 1 == 1 { self.deadline = 0; }
        self.sys.elr = ret;
        let base = if self.el == 0 { 0x400 } else if self.spsel == 1 { 0x200 } else { 0 };
        self.pc = self.sys.vbar + base + kind;
        self.el = 1; self.spsel = 1; self.daif = 0xf; self.code_len = 0;
        self.excl = None;
    }
    fn trap(&mut self, t: Trap) {
        self.sys.esr = (t.ec << 26 | 1 << 25 | t.iss) as u64;
        if let Some(f) = t.far { self.sys.far = f; }
        if self.sys.vbar == 0 { self.halt(format!("exception with no vectors: ec {:x} iss {:x} pc {:x} far {:x}", t.ec, t.iss, self.pc, self.sys.far)); return; }
        if t.ec == 0x15 && self.watch.on && self.el == 0 { self.saw_call(); }
        let ret = if t.ec == 0x15 { self.pc.wrapping_add(4) } else { self.pc };
        self.enter(0, ret);
    }
    #[inline(always)] fn unmasked(&mut self) { if self.pending && self.daif & 2 == 0 { self.deadline = 0; } }
    /// Something this processor doesn't know: the machine ends here and says what it was.
    #[cold] #[inline(never)] fn halt(&mut self, why: String) { self.stop = Some(why); self.deadline = 0; }
    fn eret(&mut self) {
        let s = self.sys.spsr as u32;
        let from = self.stepping(); self.set_nzcv(s); self.daif = s >> 6 & 0xf; self.il = s >> 20 & 1 == 1;
        if matches!(s & 31, 0 | 4 | 5) { self.el = (s >> 2 & 3) as usize; self.spsel = (s & 1) as usize; self.ss = s >> 21 & 1 == 1 && !from && self.stepping(); } else { self.il = true; } // an illegal return stays where it is
        self.pc = self.untagged(self.sys.elr);
        if self.il || self.sys.mdscr & 1 == 1 { self.deadline = 0; } self.stepped = 0; self.excl = None; self.code_len = 0; self.unmasked();
        if self.watch.on && self.el == 0 { self.saw_return(); }
    }

    /// Where a jump to this address goes: a tag that the level ignores isn't kept.
    pub(crate) fn untagged(&self, to: u64) -> u64 { let on = if to >> 55 & 1 == 1 { self.el == 1 && self.sys.tcr >> 38 & 1 == 1 || self.el == 0 && self.sys.tcr >> 38 & 1 == 1 } else { self.sys.tcr >> 37 & 1 == 1 }; if on { sext(to, 56) } else { to } }
    /// Notes what the guest asked for and doesn't exist here.
    #[cold] #[inline(never)] fn unknown(&mut self, what: String) -> Trap { if self.odd.len() < 64 { self.odd.push(what); } undef() }

    // ---- debugging: software step, breakpoints and watchpoints
    /// Whether debug exceptions are taken at this level now.
    fn debugged(&self) -> bool { self.el == 0 || (self.sys.mdscr >> 13 & 1 == 1 && self.daif & 8 == 0) }
    fn stepping(&self) -> bool { self.sys.mdscr & 1 == 1 && self.debugged() }
    fn debug_changed(&mut self) { self.deadline = 0; self.careful = self.sys.sctlr & 2 != 0 || (self.sys.mdscr >> 15 & 1 == 1 && self.sys.debug[3].iter().any(|c| c & 1 == 1)); }
    /// The slow loop is needed: a debugger, an illegal state or alignment checks.
    fn special(&self) -> bool { self.il || self.careful || self.sys.mdscr & 1 == 1 || (self.sys.mdscr >> 15 & 1 == 1 && self.sys.debug[1].iter().any(|c| c & 1 == 1)) }
    fn level_in(c: u64, el: usize) -> bool { if el == 0 { c >> 2 & 1 == 1 } else { c >> 1 & 1 == 1 } }
    fn breakpoint(&self) -> bool {
        self.sys.mdscr >> 15 & 1 == 1 && self.debugged() && (0..6).any(|k| { let (v, c) = (self.sys.debug[0][k], self.sys.debug[1][k]); c & 1 == 1 && c >> 20 & 15 == 0 && c >> 5 & 15 != 0 && Self::level_in(c, self.el) && sext(v, 49) & !3 == self.pc })
    }
    /// Before an access: does it have to be aligned, and does a debugger wait for it?
    #[cold] #[inline(never)] fn look(&mut self, va: u64, n: u64, acc: Acc, el: usize) -> R<()> {
        if self.sys.sctlr & 2 != 0 && va & (n - 1) != 0 { return Err(self.misaligned(acc, va)); }
        if self.sys.mdscr >> 15 & 1 == 0 || !self.debugged() { return Ok(()); }
        let a = self.untagged(va);
        for k in 0..4 { let (v, c) = (sext(self.sys.debug[2][k], 49), self.sys.debug[3][k]); if c & 1 == 0 || c >> 3 & if acc == Acc::W { 2 } else { 1 } == 0 || !Self::level_in(c, el) { continue; }
            let m = c >> 24 & 31; let hit = (0..n).any(|i| { let b = a.wrapping_add(i); if m != 0 { (b ^ v) >> m == 0 } else { b & !7 == v & !7 && c >> (5 + (b & 7)) & 1 == 1 } });
            if hit { self.lookup(va, acc, el)?; return Err(Trap { ec: 0x34 + (self.el == 1) as u32, iss: 0x22 | ((acc == Acc::W) as u32) << 6, far: Some(va) }); } }
        Ok(())
    }

    // ---- system registers
    /// What EL1 keeps from programs: an MRS, MSR or SYS that has to go to the kernel first.
    fn kept(&self, i: u32) -> Option<Trap> {
        let (l, op0, op1, crn, crm, op2) = (i >> 21 & 1, i >> 19 & 3, i >> 16 & 7, i >> 12 & 15, i >> 8 & 15, i >> 5 & 7); let s = |b: u32| self.sys.sctlr >> b & 1 == 1; let k = |b: u32| self.sys.cntkctl >> b & 1 == 1;
        let open = match (op0, op1, crn, crm, op2) {
            (3, 3, 0, 0, 1) => s(15), (3, 3, 4, 2, 1) | (0, 3, 4, _, 6 | 7) => s(9),
            (1, 3, 7, 4, 1) => s(14), (1, 3, 7, 5 | 10 | 11 | 14, 1) => s(26),
            (3, 3, 14, 0, 0) => k(0) || k(1), (3, 3, 14, 0, 1) => k(0), (3, 3, 14, 0, 2) => k(1), (3, 3, 14, 2, 0..=2) => k(9), (3, 3, 14, 3, 0..=2) => k(8), _ => true };
        if open { None } else { Some(Trap { ec: 0x18, iss: op0 << 20 | op2 << 17 | op1 << 14 | crn << 10 | (i & 31) << 5 | crm << 1 | l, far: None }) }
    }
    fn mrs(&mut self, reg: u32) -> R<u64> {
        let t = self.vtime();
        if reg == sr(3,0,4,1,0) && self.spsel == 0 { return Err(undef()); }
        const EL0: [u32; 11] = [sr(3,3,14,0,1), sr(3,3,4,2,1), sr(3,3,0,0,1), sr(3,3,0,0,7), sr(3,3,4,2,0), sr(3,3,4,4,0), sr(3,3,4,4,1), sr(3,3,13,0,2), sr(3,3,13,0,3), sr(3,3,14,0,0), sr(3,3,14,0,2)];
        if reg == sr(3,3,4,4,0) || reg == sr(3,3,4,4,1) { self.fp_ok()?; }
        if self.el == 0 && !EL0.contains(&reg) && reg != sr(3,3,2,4,0) && reg != sr(3,3,2,4,1) && !(sr(3,3,14,2,0)..=sr(3,3,14,3,2)).contains(&reg) { return Err(undef()); }
        let s = &self.sys;
        Ok(match reg {
            r if r == sr(3,0,0,0,0) => 0x410f_d070, // Cortex-A57 r0p0-like
            r if r == sr(3,0,0,0,5) => 0x8000_0000,
            r if r == sr(3,0,0,4,0) => 0x0000_0011, // PFR0: AArch64 only at EL0 and EL1, FP and SIMD
            r if r == sr(3,0,0,5,0) => 0x0030_5006, // DFR0: v8 debug, 6 breakpoints, 4 watchpoints; no performance monitors, no trace
            r if r == sr(3,0,0,6,0) => 1 << 60 | 1 << 16, // ISAR0: RNDR, CRC32
            r if r == sr(3,0,0,7,0) => 0x0f00_1022, // MMFR0: 40 bit PA, 16 bit ASID, 4K granule only, little-endian only
            r if r >> 11 == sr(3,0,0,0,0) >> 11 && (r >> 7 & 15) == 0 => 0,
            r if r == sr(3,1,0,0,1) => 0, r if r == sr(3,1,0,0,0) => 0, r if r == sr(3,1,0,0,7) => 0, // CLIDR, CCSIDR
            r if r == sr(3,3,0,0,1) => 0x8444_c004, r if r == sr(3,3,0,0,7) => 4 | ((self.el == 0 && s.sctlr >> 14 & 1 == 0) as u64) << 4,
            r if r == sr(3,0,1,0,0) => s.sctlr, r if r == sr(3,0,1,0,2) => s.cpacr, r if r == sr(3,0,2,0,0) => s.ttbr0, r if r == sr(3,0,2,0,1) => s.ttbr1,
            r if r == sr(3,0,2,0,2) => s.tcr, r if r == sr(3,0,4,0,0) => s.spsr, r if r == sr(3,0,4,0,1) => s.elr, r if r == sr(3,0,4,1,0) => self.sp[0],
            r if r == sr(3,0,4,2,0) => self.spsel as u64, r if r == sr(3,0,4,2,2) => (self.el as u64) << 2, r if r == sr(3,3,4,2,1) => (self.daif << 6) as u64,
            r if r == sr(3,3,4,2,0) => self.nzcv() as u64, r if r == sr(3,3,4,4,0) => self.fpcr as u64, r if r == sr(3,3,4,4,1) => self.fpsr as u64,
            r if r == sr(3,0,5,2,0) => s.esr, r if r == sr(3,0,6,0,0) => s.far, r if r == sr(3,0,7,4,0) => s.par, r if r == sr(3,0,10,2,0) => s.mair,
            r if r == sr(3,0,12,0,0) => s.vbar, r if r == sr(3,0,13,0,1) => s.contextidr, r if r == sr(3,0,13,0,4) => s.tpidr_el1,
            r if r == sr(3,3,13,0,2) => s.tpidr_el0, r if r == sr(3,3,13,0,3) => s.tpidrro, r if r == sr(3,0,14,1,0) => s.cntkctl, r if r == sr(2,0,0,2,2) => s.mdscr,
            r if r == sr(2,0,1,1,4) => 0, // OSLSR
            r if r == sr(3,3,14,0,0) => 1_000_000_000, r if r == sr(3,3,14,0,1) || r == sr(3,3,14,0,2) => { self.reads += 1; t + (self.reads == self.plant_clock) as u64 }
            r if (sr(3,3,14,2,0)..=sr(3,3,14,3,2)).contains(&r) => self.dev.timer_read((r >> 3 & 1) as usize, r & 7, t),
            r if r == sr(3,3,2,4,0) || r == sr(3,3,2,4,1) => { let v = self.dev.rndr(); self.set_nzcv(0); v }
            r if r == sr(3,0,12,1,0) => (self.dev.irq() as u64) << 7, r if r == sr(3,2,0,0,0) => 0, // ISR, CSSELR
            r if r >> 14 == 2 && r >> 7 & 15 == 0 && r & 7 >= 4 && (r >> 3 & 15) < 6 => s.debug[(r & 3) as usize][(r >> 3 & 15) as usize],
            r if r >> 14 == 2 => 0, // the other debug registers
            r if r == sr(3,3,9,12,0) || r >> 7 & 15 == 9 => 0, // performance monitors: none
            r if r == sr(3,0,5,1,0) || r == sr(3,0,5,1,1) || r == sr(3,0,10,3,0) || r == sr(3,0,1,0,1) => 0,
            r => return Err(self.unknown(format!("mrs of register {}_{}_{}_{}_{} at {:x}", r >> 14, r >> 11 & 7, r >> 7 & 15, r >> 3 & 15, r & 7, self.pc))),
        })
    }
    fn msr(&mut self, reg: u32, v: u64) -> R<()> {
        const EL0: [u32; 5] = [sr(3,3,4,2,1), sr(3,3,4,2,0), sr(3,3,4,4,0), sr(3,3,4,4,1), sr(3,3,13,0,2)];
        if reg == sr(3,3,4,4,0) || reg == sr(3,3,4,4,1) { self.fp_ok()?; }
        if self.el == 0 && !EL0.contains(&reg) && !(sr(3,3,14,2,0)..=sr(3,3,14,3,2)).contains(&reg) { return Err(undef()); }
        if reg == sr(3,0,4,1,0) && self.spsel == 0 { return Err(undef()); }
        let t = self.vtime();
        let s = &mut self.sys;
        match reg {
            r if r == sr(3,0,1,0,0) => { if s.sctlr != v { s.sctlr = v; self.flush(); self.debug_changed(); } } r if r == sr(3,0,1,0,2) => s.cpacr = v,
            r if r == sr(3,0,2,0,0) => { s.ttbr0 = v; self.space() } r if r == sr(3,0,2,0,1) => { s.ttbr1 = v; self.space() } r if r == sr(3,0,2,0,2) => { if s.tcr != v { s.tcr = v; self.flush() } }
            r if r == sr(3,0,4,0,0) => s.spsr = v, r if r == sr(3,0,4,0,1) => s.elr = v, r if r == sr(3,0,4,1,0) => self.sp[0] = v, r if r == sr(3,0,4,2,0) => self.spsel = (v & 1) as usize,
            r if r == sr(3,3,4,2,1) => { self.daif = (v >> 6 & 15) as u32; self.unmasked(); } r if r == sr(3,3,4,2,0) => self.set_nzcv(v as u32), r if r == sr(3,3,4,4,0) => self.fpcr = v as u32 & 0x07c0_0000, r if r == sr(3,3,4,4,1) => self.fpsr = v as u32 & 0x0800_009f,
            r if r == sr(3,0,5,2,0) => s.esr = v, r if r == sr(3,0,6,0,0) => s.far = v, r if r == sr(3,0,7,4,0) => s.par = v, r if r == sr(3,0,10,2,0) => s.mair = v,
            r if r == sr(3,0,12,0,0) => s.vbar = v, r if r == sr(3,0,13,0,1) => s.contextidr = v, r if r == sr(3,0,13,0,4) => s.tpidr_el1 = v,
            r if r == sr(3,3,13,0,2) => s.tpidr_el0 = v, r if r == sr(3,3,13,0,3) => s.tpidrro = v, r if r == sr(3,0,14,1,0) => s.cntkctl = v, r if r == sr(2,0,0,2,2) => { s.mdscr = v; self.debug_changed(); }
            r if (sr(3,3,14,2,0)..=sr(3,3,14,3,2)).contains(&r) => { self.dev.timer_write((r >> 3 & 1) as usize, r & 7, v, t); self.deadline = 0; }
            r if r >> 14 == 2 && r >> 7 & 15 == 0 && r & 7 >= 4 && (r >> 3 & 15) < 6 => { s.debug[(r & 3) as usize][(r >> 3 & 15) as usize] = v; self.debug_changed(); }
            r if r >> 14 == 2 || r >> 7 & 15 == 9 => {}
            r if r == sr(3,3,14,15,7) => {} // PMCCFILTR
            r if r == sr(3,0,5,1,0) || r == sr(3,0,5,1,1) || r == sr(3,0,10,3,0) || r == sr(3,0,1,0,1) || r == sr(3,2,0,0,0) => {}
            r => return Err(self.unknown(format!("msr of register {}_{}_{}_{}_{} = {:x} at {:x}", r >> 14, r >> 11 & 7, r >> 7 & 15, r >> 3 & 15, r & 7, v, self.pc))),
        }
        Ok(())
    }
    fn sys_op(&mut self, reg: u32, v: u64) -> R<()> {
        let (op1, crn, crm, op2) = (reg >> 11 & 7, reg >> 7 & 15, reg >> 3 & 15, reg & 7);
        match (op1, crn, crm, op2) {
            (3, 7, 4, 1) => { let a = v & !63; if self.lookup(v, Acc::W, self.el)?.is_err() { return Err(self.misaligned(Acc::W, v)); } for i in 0..8 { self.store(a + i * 8, 3, 0, self.el)?; } } // DC ZVA
            (3, 7, 5, 1) => if let Ok(pa) = self.walk(v, Acc::R, 1) { if let Some(o) = self.phys::<1>(pa) { self.code_forget(Some(o >> 12)); } }
            (3, 7, 10 | 11 | 14, 1) | (0, 7, 6, 1) => if let Err(mut t) = self.lookup(v, Acc::R, self.el) { t.iss |= 1 << 8 | 1 << 6; return Err(t); } // cache maintenance by address: only its fault can be seen
            (3, 7, _, _) => return Err(undef()),
            _ if self.el == 0 => return Err(undef()),
            (0, 7, 8, 0..=3) => { // AT S1E1R, S1E1W, S1E0R, S1E0W
                self.sys.par = match self.walk_with(v, if op2 & 1 == 1 { Acc::W } else { Acc::R }, (op2 < 2) as usize) { Ok((p, _, d)) => p & 0x0000_ffff_ffff_f000 | if self.device(d) { (self.sys.mair >> (8 * (d >> 2 & 7)) & 0xff) << 56 | 0x900 } else { (if d == 0 { 0xff } else { self.sys.mair >> (8 * (d >> 2 & 7)) & 0xff }) << 56 | (if d == 0 { 3 } else { d >> 8 & 3 }) << 7 | 0x800 }, Err(c) => (1 | c << 1 | 1 << 11) as u64 };
            }
            (0, 7, 1 | 5, 0) => self.code_forget(None),
            (0, 7, _, _) => {}
            (0, 8, _, 0) => self.flush(), (0, 8, _, 2) => self.flush_asid(v >> 48),
            (0, 8, _, _) => self.flush_va(sext(v << 12, 56)),
            _ => return Err(self.unknown(format!("sys {op1} {crn} {crm} {op2} at {:x}", self.pc))),
        }
        Ok(())
    }

    // ---- the loop
    /// Runs until virtual time `until`, or until the machine stops.
    pub fn run(&mut self, until: u64) { self.go(until); self.deadline = 0; }
    fn go(&mut self, until: u64) {
        while self.stop.is_none() {
            let t = self.vtime();
            if t >= until { return; }
            if self.icount >= self.deadline {
                let by = self.dev.jump(t);
                if by != 0 { self.skipped += by; continue; }
                let next = self.dev.poll(t, &mut self.ram);
                if self.dev.exit { self.stop = Some("power off".into()); return; }
                self.pending = self.dev.irq();
                if self.pending {
                    self.wfi = false;
                    if self.daif & 2 == 0 { let pc = self.pc; self.enter(0x80, pc); }
                }
                let next = next.min(until);
                if self.wfi { self.skipped += next.saturating_sub(t); self.deadline = 0; continue; }
                self.deadline = next.saturating_sub(self.skipped);
            }
            if self.special() { self.single(); } else if self.plain { self.slice_plain() } else { self.slice() }
        }
    }
    /// One instruction, with the checks that come before it when a debugger steps or the state is illegal.
    fn single(&mut self) {
        let same = (self.el == 1) as u32; self.icount += 1; let on = self.stepping();
        if on && !self.ss { let iss = 0x22 | self.stepped; return self.trap(Trap { ec: 0x32 + same, iss, far: None }); }
        if self.pc & 3 == 0 && self.il { return self.trap(Trap { ec: 0x0e, iss: 0, far: None }); }
        if self.breakpoint() { return self.trap(Trap { ec: 0x30 + same, iss: 0x22, far: None }); }
        let mut ex = 0; let r = match self.fetch() { Ok(i) => { ex = (i & 0x3fc0_0000 == 0x0840_0000 || i & 0x3fe0_0000 == 0x0860_0000) as u32; self.exec(i) } Err(t) => Err(t) };
        match r { Ok(jumped) => { if !jumped { self.pc = self.pc.wrapping_add(4); } if on { self.stepped = 1 << 24 | ex << 6; self.ss = false; } } Err(t) => { if t.ec == 0x15 { self.ss = false; } self.trap(t) } } // after any other exception the instruction is stepped again
    }
    #[inline(always)] fn fetch(&mut self) -> R<u32> {
        if self.pc.wrapping_sub(self.code) < self.code_len && self.pc & 3 == 0 { return Ok(unsafe { (self.ram.as_ptr().add(self.pc.wrapping_add(self.code_off) as usize) as *const u32).read_unaligned() }); }
        self.fetch_page()
    }
    #[inline(never)] fn fetch_page(&mut self) -> R<u32> {
        if self.pc & 3 != 0 { return Err(Trap { ec: 0x22, iss: 0, far: Some(self.pc) }); }
        match self.lookup(self.pc, Acc::X, self.el)? { Ok(o) => { self.code = self.pc & !4095; self.code_len = 4096; self.code_off = (o as u64).wrapping_sub(self.pc); Ok(unsafe { (self.ram.as_ptr().add(o) as *const u32).read_unaligned() }) } Err(_) => Err(self.fault(Acc::X, self.el, self.pc, 0b010000)) }
    }
    /// The plain loop, one instruction after the other. fast.rs has to do the same, sooner.
    fn slice_plain(&mut self) {
        while self.icount < self.deadline {
            self.icount += 1;
            let r = match self.fetch() { Ok(i) => self.exec(i), Err(t) => Err(t) };
            match r { Ok(true) => {} Ok(false) => self.pc = self.pc.wrapping_add(4), Err(t) => self.trap(t) }
        }
    }
    #[inline(always)] fn jump(&mut self, to: u64) -> R<bool> { self.pc = to; self.branches = (self.branches ^ to).wrapping_mul(0x0000_0100_0000_01b3).rotate_left(23); Ok(true) }

    /// Executes one instruction. True if it set the program counter.
    #[inline(never)]
    fn exec(&mut self, i: u32) -> R<bool> {
        let (rd, rn, rm) = (i & 31, i >> 5 & 31, i >> 16 & 31);
        let sf = i >> 31 == 1; let width = if sf { 64 } else { 32 };
        match i >> 25 & 15 {
            0b1000 | 0b1001 => match i >> 23 & 7 { // immediate
                0 | 1 => { let imm = sext((i >> 5 & 0x7ffff) as u64 * 4 + (i >> 29 & 3) as u64, 21);
                    let v = if sf { (self.pc & !4095).wrapping_add(imm << 12) } else { self.pc.wrapping_add(imm) }; self.w(rd, v, true); }
                2 => { let imm = (bits(i, 21, 10) as u64) << if i >> 22 & 1 == 1 { 12 } else { 0 };
                    let (sub, s) = (i >> 30 & 1 == 1, i >> 29 & 1 == 1); let a = self.rsp(rn);
                    let v = self.addc(a, if sub { !imm } else { imm }, sub, sf, s); if s { self.w(rd, v, sf) } else { self.wsp(rd, v, sf) } }
                4 => { let Some((imm, _)) = bitmask(i >> 22 & 1, bits(i, 15, 10), bits(i, 21, 16), sf) else { return Err(undef()) }; if imm == u64::MAX { return Err(undef()) }
                    let a = self.r(rn);
                    match i >> 29 & 3 { 0 => self.wsp(rd, a & imm, sf), 1 => self.wsp(rd, a | imm, sf), 2 => self.wsp(rd, a ^ imm, sf), _ => { let v = a & imm; self.logic_flags(v, sf); self.w(rd, v, sf) } } }
                5 => { let (sh, imm) = (bits(i, 22, 21) * 16, bits(i, 20, 5) as u64); if !sf && sh > 16 { return Err(undef()) }
                    match i >> 29 & 3 { 0 => self.w(rd, !(imm << sh), sf), 2 => self.w(rd, imm << sh, sf), 3 => { let o = self.r(rd); self.w(rd, o & !(0xffff << sh) | imm << sh, sf) } _ => return Err(undef()) } }
                6 => { let (immr, imms) = (bits(i, 21, 16), bits(i, 15, 10)); if (i >> 22 & 1 == 1) != sf || (!sf && (immr | imms) > 31) { return Err(undef()) }
                    let Some((wm, tm)) = bitmask(i >> 22 & 1, imms, immr, sf) else { return Err(undef()) };
                    let src = self.r(rn); let src = if sf { src } else { src as u32 as u64 };
                    let rot = if sf { src.rotate_right(immr) } else { (src as u32).rotate_right(immr) as u64 };
                    let v = match i >> 29 & 3 {
                        0 => { let bot = rot & wm; let top = if src >> imms & 1 == 1 { u64::MAX } else { 0 }; top & !tm | bot & tm }
                        1 => { let d = self.r(rd); let bot = d & !wm | rot & wm; d & !tm | bot & tm }
                        2 => rot & wm & tm, _ => return Err(undef()) };
                    self.w(rd, v, sf) }
                7 => { let l = bits(i, 15, 10); if (i >> 22 & 1 == 1) != sf || i >> 29 & 3 != 0 || i >> 21 & 1 == 1 || (!sf && l > 31) { return Err(undef()) } let (a, b) = (self.r(rn), self.r(rm));
                    let v = if l == 0 { b } else if sf { b >> l | a << (64 - l) } else { ((b as u32) >> l | (a as u32) << (32 - l)) as u64 }; self.w(rd, v, sf) }
                _ => return Err(undef()),
            },
            0b1010 | 0b1011 => { // branches, exceptions, system
                match i >> 29 {
                    0b000 | 0b100 => { let to = self.pc.wrapping_add(sext((i & 0x3ff_ffff) as u64 * 4, 28)); if sf { self.x[30] = self.pc.wrapping_add(4); } return self.jump(to); }
                    0b001 | 0b101 => {
                        let v = self.r(rd);
                        if i >> 25 & 1 == 0 { let z = if sf { v == 0 } else { v as u32 == 0 };
                            if z ^ (i >> 24 & 1 == 1) { let to = self.pc.wrapping_add(sext((i >> 5 & 0x7ffff) as u64 * 4, 21)); return self.jump(to); } }
                        else { let b = (i >> 31 << 5) | bits(i, 23, 19);
                            if (v >> b & 1 == 1) == (i >> 24 & 1 == 1) { let to = self.pc.wrapping_add(sext((i >> 5 & 0x3fff) as u64 * 4, 16)); return self.jump(to); } }
                    }
                    0b010 => if i >> 24 & 3 != 0 || i >> 4 & 1 != 0 { return Err(undef()) } else if self.cond(i & 15) { let to = self.pc.wrapping_add(sext((i >> 5 & 0x7ffff) as u64 * 4, 21)); return self.jump(to); },
                    0b110 if i >> 25 & 1 == 1 => { let to = self.r(rn); if i & 0x011f_fc1f != 0x001f_0000 { return Err(undef()) } let to = self.untagged(to);
                        match i >> 21 & 15 { 0 | 2 => return self.jump(to), 1 => { self.x[30] = self.pc.wrapping_add(4); return self.jump(to) }
                            4 if self.el == 1 && rn == 31 => { self.eret(); return Ok(true) } _ => return Err(undef()) } }
                    0b110 if i >> 24 & 1 == 0 => { let imm = bits(i, 20, 5); if i >> 2 & 7 != 0 { return Err(undef()) }
                        match (i >> 21 & 7, i & 3) {
                            (0, 1) => return Err(Trap { ec: 0x15, iss: imm, far: None }),
                            (0, 2) | (0, 3) if self.el == 1 => { let t = self.vtime(); self.x[0] = self.dev.psci(self.x[0], t); self.deadline = 0; }
                            (1, 0) => return Err(Trap { ec: 0x3c, iss: imm, far: None }), _ => return Err(undef()) } }
                    0b110 => {
                        if i >> 22 & 3 != 0 { return Err(undef()) } if self.el == 0 { if let Some(t) = self.kept(i) { return Err(t) } }
                        let reg = bits(i, 20, 5) & 0xffff; let l = i >> 21 & 1; let op0 = i >> 19 & 3;
                        if op0 >= 2 { if l == 1 { let v = self.mrs(reg)?; self.w(rd, v, true) } else { let v = self.r(rd); self.pc_after_msr(reg, v)? } }
                        else if op0 == 1 { if l == 1 { return Err(undef()) } let v = self.r(rd); self.sys_op(reg, v)? }
                        else if bits(i, 15, 12) == 4 { // MSR immediate
                            if l == 1 || rd != 31 || (self.el == 0 && !(bits(i, 18, 16) == 3 && bits(i, 7, 5) >= 6)) { return Err(undef()) }
                            let imm = bits(i, 11, 8);
                            match (bits(i, 18, 16), bits(i, 7, 5)) { (0, 5) => self.spsel = (imm & 1) as usize, (3, 6) => self.daif |= imm, (3, 7) => { self.daif &= !imm; self.unmasked(); } _ => return Err(undef()) } }
                        else if l == 1 || rd != 31 || bits(i, 18, 16) != 3 { return Err(undef()) }
                        else if bits(i, 15, 12) == 2 { // hints
                            match bits(i, 11, 5) { 3 if self.el == 0 && self.sys.sctlr >> 16 & 1 == 0 => return Err(Trap { ec: 1, iss: 1 << 24 | 0xe << 20, far: None }), 3 => { self.wfi = true; self.deadline = 0; } _ => {} } }
                        else if bits(i, 15, 12) == 3 { match bits(i, 7, 5) { 2 => self.excl = None, 4 | 5 | 6 => {} _ => return Err(undef()) } }
                        else { return Err(undef()) }
                    }
                    _ => return Err(undef()),
                }
            }
            0b0101 | 0b1101 => return self.dpreg(i, rd, rn, rm, sf, width),
            0b0100 | 0b0110 | 0b1100 | 0b1110 => return self.ldst(i, rd, rn, rm).map(|_| false),
            0b0111 | 0b1111 => return self.simd(i).map(|_| false),
            _ => return Err(undef()),
        }
        Ok(false)
    }
    fn pc_after_msr(&mut self, reg: u32, v: u64) -> R<()> { self.msr(reg, v) }

    #[inline(always)]
    fn shifted(&self, v: u64, kind: u32, n: u32, sf: bool) -> u64 {
        if sf { match kind { 0 => v << n, 1 => v >> n, 2 => ((v as i64) >> n) as u64, _ => v.rotate_right(n) } }
        else { let v = v as u32; (match kind { 0 => v << n, 1 => v >> n, 2 => ((v as i32) >> n) as u32, _ => v.rotate_right(n) }) as u64 }
    }
    #[inline(always)]
    fn extended(&self, r: u32, opt: u32, sh: u32) -> u64 {
        let v = self.r(r);
        (match opt { 0 => v as u8 as u64, 1 => v as u16 as u64, 2 => v as u32 as u64, 3 => v, 4 => v as i8 as u64, 5 => v as i16 as u64, 6 => v as i32 as u64, _ => v }) << sh
    }
    #[inline(always)]
    fn dpreg(&mut self, i: u32, rd: u32, rn: u32, rm: u32, sf: bool, width: u32) -> R<bool> {
        let (a, op, s) = (self.r(rn), i >> 30 & 1 == 1, i >> 29 & 1 == 1);
        match i >> 21 & 0xff {
            x if x & 0b1111_1000 == 0b0101_0000 => { // logical, shifted register
                let sh = bits(i, 15, 10); if !sf && sh > 31 { return Err(undef()) }
                let mut b = self.shifted(self.r(rm), i >> 22 & 3, sh, sf); if i >> 21 & 1 == 1 { b = !b; }
                let v = match i >> 29 & 3 { 0 => a & b, 1 => a | b, 2 => a ^ b, _ => { let v = a & b; self.logic_flags(v, sf); v } }; self.w(rd, v, sf) }
            x if x & 0b1111_1001 == 0b0101_1000 => { let sh = bits(i, 15, 10); if (!sf && sh > 31) || i >> 22 & 3 == 3 { return Err(undef()) }
                let b = self.shifted(self.r(rm), i >> 22 & 3, sh, sf); let v = self.addc(a, if op { !b } else { b }, op, sf, s); self.w(rd, v, sf) }
            x if x & 0b1111_1001 == 0b0101_1001 => { if i >> 22 & 3 != 0 || bits(i, 12, 10) > 4 { return Err(undef()) } let b = self.extended(rm, bits(i, 15, 13), bits(i, 12, 10)); let a = self.rsp(rn);
                let v = self.addc(a, if op { !b } else { b }, op, sf, s); if s { self.w(rd, v, sf) } else { self.wsp(rd, v, sf) } }
            0b1101_0000 if bits(i, 15, 10) == 0 => { let b = self.r(rm); let c = self.c; let v = self.addc(a, if op { !b } else { b }, c, sf, s); self.w(rd, v, sf) }
            0b1101_0010 if s && i & 0x410 == 0 => { let b = if i >> 11 & 1 == 1 { rm as u64 } else { self.r(rm) };
                if self.cond(bits(i, 15, 12)) { self.addc(a, if op { !b } else { b }, op, sf, true); } else { self.set_nzcv(i << 28); } }
            0b1101_0100 if !s && i & 0x800 == 0 => { let b = self.r(rm); let v = if self.cond(bits(i, 15, 12)) { a } else { match (op, i >> 10 & 1) { (false, 0) => b, (false, _) => b.wrapping_add(1), (true, 0) => !b, _ => (!b).wrapping_add(1) } }; self.w(rd, v, sf) }
            0b1101_0110 if op && !s && rm == 0 => { // one source
                let v = match bits(i, 15, 10) {
                    0 => if sf { a.reverse_bits() } else { (a as u32).reverse_bits() as u64 },
                    1 => { let f = |x: u64| (x & 0x00ff_00ff_00ff_00ff) << 8 | (x >> 8 & 0x00ff_00ff_00ff_00ff); f(a) }
                    2 => if sf { a.swap_bytes().rotate_right(32) } else { (a as u32).swap_bytes() as u64 },
                    3 if sf => a.swap_bytes(),
                    4 => if sf { a.leading_zeros() as u64 } else { (a as u32).leading_zeros() as u64 },
                    5 => if sf { ((a ^ (a << 1)) | 1).leading_zeros() as u64 } else { let a = a as u32; ((a ^ (a << 1)) | 1).leading_zeros() as u64 },
                    _ => return Err(undef()) }; self.w(rd, v, sf) }
            0b1101_0110 if !op && !s => { let b = self.r(rm); // two source
                let v = match bits(i, 15, 10) {
                    2 => if sf { a.checked_div(b).unwrap_or(0) } else { (a as u32).checked_div(b as u32).unwrap_or(0) as u64 },
                    3 => if sf { if b == 0 { 0 } else { (a as i64).wrapping_div(b as i64) as u64 } } else if b as u32 == 0 { 0 } else { (a as i32).wrapping_div(b as i32) as u32 as u64 },
                    k @ 8..=11 => self.shifted(a, k - 8, (b as u32) & (width - 1), sf),
                    k @ 16..=23 if (k & 3 == 3) == sf => { let poly: u32 = if k & 4 != 0 { 0x82f6_3b78 } else { 0xedb8_8320 }; let mut c = a as u32;
                        for n in 0..1u32 << (k & 3) { c ^= (b >> (8 * n)) as u8 as u32; for _ in 0..8 { c = c >> 1 ^ if c & 1 == 1 { poly } else { 0 }; } } c as u64 }
                    _ => return Err(undef()) }; self.w(rd, v, sf) }
            x if x & 0b1111_1000 == 0b1101_1000 && !op && !s && (sf || x & 7 == 0) && (x & 3 != 2 || i >> 15 & 1 == 0) => { let (b, ra) = (self.r(rm), self.r(bits(i, 14, 10))); let neg = i >> 15 & 1 == 1;
                let v = match x & 7 {
                    0 => { let p = a.wrapping_mul(b); if neg { ra.wrapping_sub(p) } else { ra.wrapping_add(p) } }
                    1 => { let p = (a as i32 as i64).wrapping_mul(b as i32 as i64) as u64; if neg { ra.wrapping_sub(p) } else { ra.wrapping_add(p) } }
                    5 => { let p = (a as u32 as u64).wrapping_mul(b as u32 as u64); if neg { ra.wrapping_sub(p) } else { ra.wrapping_add(p) } }
                    2 => ((a as i64 as i128 * b as i64 as i128) >> 64) as u64, 6 => ((a as u128 * b as u128) >> 64) as u64, _ => return Err(undef()) };
                self.w(rd, v, sf) }
            _ => return Err(undef()),
        }
        Ok(false)
    }

    pub(crate) fn fp_ok(&self) -> R<()> { let e = self.sys.cpacr >> 20 & 3; if e == 3 || (e == 1 && self.el == 1) { Ok(()) } else { Err(Trap { ec: 7, iss: 1 << 24 | 0xe << 20, far: None }) } }
    pub(crate) fn loadq(&mut self, va: u64, size: u32) -> R<u128> { if size < 4 { Ok(self.load(va, size, self.el)? as u128) } else { if self.careful { self.look(va, 16, Acc::R, self.el)?; } Ok(self.load(va, 3, self.el)? as u128 | (self.load(va.wrapping_add(8), 3, self.el)? as u128) << 64) } }
    /// Faults now, at the first byte that can't be written, if any of these can't.
    #[inline(always)] fn writable(&mut self, va: u64, n: u64) -> R<()> { let el = self.el; self.lookup(va, Acc::W, el)?; if (va & 4095) + n > 4096 { self.lookup(va.wrapping_add(n) & !4095, Acc::W, el)?; } Ok(()) }
    pub(crate) fn storeq(&mut self, va: u64, size: u32, v: u128) -> R<()> { if size < 4 { self.store(va, size, v as u64, self.el) } else { if self.careful { self.look(va, 16, Acc::W, self.el)?; } self.writable(va, 16)?; self.store(va, 3, v as u64, self.el)?; self.store(va.wrapping_add(8), 3, (v >> 64) as u64, self.el) } }

    #[inline(always)]
    fn ldst(&mut self, i: u32, rt: u32, rn: u32, rm: u32) -> R<()> {
        let el = self.el; let vec = i >> 26 & 1 == 1; let size = i >> 30;
        if rn == 31 && i >> 27 & 7 != 0b011 && self.sp[self.spi()] & 15 != 0 && self.sys.sctlr >> (4 - el) & 1 == 1 && !(i >> 30 == 3 && i >> 27 & 7 == 7 && !vec && i >> 22 & 3 == 2) { return Err(Trap { ec: 0x26, iss: 0, far: None }) }
        match i >> 27 & 7 {
            0b111 => { // one register
                let opc = i >> 22 & 3; let offset = i >> 24 & 1 == 1; let mode = i >> 10 & 3;
                if if vec { (opc >= 2 && size != 0) || (!offset && i >> 21 & 1 == 0 && mode == 2) } else { (size == 3 && (opc == 3 || (opc == 2 && !offset && i >> 21 & 1 == 0 && mode != 0))) || (size == 2 && opc == 3) } { return Err(undef()) }
                let (addr, wb) = if i >> 24 & 1 == 1 {
                    let sz = if vec && opc >= 2 { 4 } else { size };
                    (self.rsp(rn).wrapping_add((bits(i, 21, 10) as u64) << sz), None)
                } else if i >> 21 & 1 == 1 {
                    if mode != 2 || i >> 14 & 1 == 0 { return Err(undef()) } // atomics: not in this processor
                    let sz = if vec && opc >= 2 { 4 } else { size };
                    (self.rsp(rn).wrapping_add(self.extended(rm, bits(i, 15, 13), if i >> 12 & 1 == 1 { sz } else { 0 })), None)
                } else {
                    let imm = sext(bits(i, 20, 12) as u64, 9); let b = self.rsp(rn);
                    match i >> 10 & 3 { 0 | 2 => (b.wrapping_add(imm), None), 1 => (b, Some(b.wrapping_add(imm))), _ => (b.wrapping_add(imm), Some(b.wrapping_add(imm))) }
                };
                let unpriv = i >> 24 & 1 == 0 && i >> 21 & 1 == 0 && i >> 10 & 3 == 2;
                if vec {
                    self.fp_ok()?; let sz = if opc >= 2 { 4 } else { size };
                    if opc & 1 == 1 { self.q[rt as usize] = self.loadq(addr, sz)?; } else { self.storeq(addr, sz, self.q[rt as usize])?; }
                } else {
                    let e = if unpriv { 0 } else { el };
                    match opc {
                        0 => { let v = self.r(rt); self.store(addr, size, v, e)? }
                        1 => { let v = self.load(addr, size, e)?; self.w(rt, v, true) }
                        _ => { if size == 3 { return Ok(()) } // prefetch
                            let v = sext(self.load(addr, size, e)?, 8 << size); self.w(rt, v, opc == 2) }
                    }
                }
                if let Some(b) = wb { self.wsp(rn, b, true); }
            }
            0b101 => { // pairs
                let rt2 = bits(i, 14, 10); let load = i >> 22 & 1 == 1; let mode = i >> 23 & 3; if size == 3 || (!vec && size == 1 && (!load || mode == 0)) { return Err(undef()) }
                let sz = if vec { 2 + size } else { 2 + (size >> 1) }; let signed = !vec && size == 1;
                let imm = sext(bits(i, 21, 15) as u64, 7) << sz; let b = self.rsp(rn);
                let addr = if mode == 1 { b } else { b.wrapping_add(imm) }; let second = addr.wrapping_add(1 << sz);
                if vec { self.fp_ok()?;
                    if load { let (p, q) = (self.loadq(addr, sz)?, self.loadq(second, sz)?); self.q[rt as usize] = p; self.q[rt2 as usize] = q; }
                    else { let (p, q) = (self.q[rt as usize], self.q[rt2 as usize]); self.writable(addr, 2 << sz)?; self.storeq(addr, sz, p)?; self.storeq(second, sz, q)?; }
                } else if load { let (mut p, mut q) = (self.load(addr, sz, el)?, self.load(second, sz, el)?); if signed { p = sext(p, 32); q = sext(q, 32); } self.w(rt, p, true); self.w(rt2, q, true); }
                else { let (p, q) = (self.r(rt), self.r(rt2)); self.writable(addr, 2 << sz)?; self.store(addr, sz, p, el)?; self.store(second, sz, q, el)?; }
                if mode & 1 == 1 { self.wsp(rn, b.wrapping_add(imm), true); }
            }
            0b011 if i >> 24 & 1 == 0 && !(vec && size == 3) => { // literal
                let addr = self.pc.wrapping_add(sext((i >> 5 & 0x7ffff) as u64 * 4, 21));
                if vec { self.fp_ok()?; self.q[rt as usize] = self.loadq(addr, 2 + size)?; }
                else { let v = match size { 0 => self.load(addr, 2, el)?, 1 => self.load(addr, 3, el)?, 2 => sext(self.load(addr, 2, el)?, 32), _ => return Ok(()) }; self.w(rt, v, true) }
            }
            0b001 if !vec && i >> 24 & 1 == 0 => { // exclusive and ordered
                let addr = self.rsp(rn); let (o2, l, o1) = (i >> 23 & 1, i >> 22 & 1 == 1, i >> 21 & 1 == 1); let rt2 = bits(i, 14, 10);
                if (o2 == 1 && (o1 || i >> 15 & 1 == 0)) || (o1 && size < 2) { return Err(undef()) }
                if addr & ((1 << (size + (o1 && o2 == 0) as u32)) - 1) != 0 { return Err(Trap { ec: 0x24 + (el == 1) as u32, iss: 0b100001 | ((!l) as u32) << 6, far: Some(addr) }); }
                if o2 == 1 { if l { let v = self.load(addr, size, el)?; self.w(rt, v, true) } else { let v = self.r(rt); self.store(addr, size, v, el)? } }
                else if l { let v = self.load(addr, size, el)?; if o1 { let q = self.load(addr + (1 << size), size, el)?; self.w(rt2, q, true); } self.w(rt, v, true); self.excl = Some((addr, size)); }
                else { let ok = self.excl == Some((addr, size));
                    if ok { let v = self.r(rt); self.store(addr, size, v, el)?; if o1 { let q = self.r(rt2); self.store(addr + (1 << size), size, q, el)?; } }
                    self.excl = None; self.w(rm, !ok as u64, false); }
            }
            0b001 if vec && i >> 31 == 0 => { self.fp_ok()?; return self.ldst_simd(i); }
            _ => return Err(undef()),
        }
        Ok(())
    }
}

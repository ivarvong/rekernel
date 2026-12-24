// SPDX-License-Identifier: MIT
//! The same processor, sooner. Each word of code is decoded once into an `Op`, and the common ones run
//! here. An op that isn't common, or that misses the TLB, or that could fault, goes to `Cpu::exec`
//! untouched, so that what an instruction means stays written in one place. `Cpu::plain` turns this off.
use super::*;

const PAGE: usize = 1024; // instructions in 4 KB
const SLOTS: usize = 1024; // pages of decoded code that are kept: 16 MB
#[derive(Clone, Copy)]
#[repr(C)]
struct Op { k: K, a: u8, b: u8, c: u8, d: u32, imm: u64 }
const NONE: Op = Op { k: K::New, a: 0, b: 0, c: 0, d: 0, imm: 0 };

#[derive(Default)]
pub struct Decoded { ops: Vec<[Op; PAGE]>, of: Vec<u32>, page: Vec<u32>, turn: usize, base: usize } // slot + 1 of a page of ram, page of a slot, the slot in use

#[derive(Clone, Copy, PartialEq)]
#[repr(u8)]
#[allow(clippy::upper_case_acronyms)]
enum K {
    New, Slow, Nop,
    Adr, Adrp, MovI, MovK, MovKw,
    AddI, AddIw, AddISp, AddToSp, AddsI, AddsIw, AddsISp, CmpI, CmpIw,
    AndI, OrrI, EorI, AndIw, OrrIw, EorIw, AndsI, AndsIw, TstI, TstIw,
    Mov, Movw, Add, Sub, Addw, Subw, AddL, SubL, AddS, Adds, Addsw, Cmp, Cmpw, AddX, AddXSp,
    And, Orr, Eor, Bic, Orn, Eon, Ands, Andsw, LogicS, AndsS, AddsS, AddsX,
    Ubfx, Ubfiz, Sbfx, Sbfxw, Sbfiz, Sbfizw, Bfm, Extr,
    Csel, Csinc, Csinv, Csneg, CcmpI, CcmpR, Adc,
    Madd, Msub, Smaddl, Umaddl, Umulh, Udiv, Sdiv, Udivw, Sdivw, Lslv, Lsrv, Lslvw, Lsrvw, Asrv, Asrvw, Clz, Clzw, Rev, Revw, Rbit,
    B, Bl, Br, Blr, Bcond, Cbz, Cbnz, Cbzw, Cbnzw, Tbz, Tbnz,
    // memory: base register, then with sp as the base
    Ldr0, Ldr1, Ldr2, Ldr3, Str0, Str1, Str2, Str3, LdrSb, LdrSh, LdrSw, LdrSbw, LdrShw,
    LdrW, StrW, LdrSwW, Ldtr, Sttr, LdrR0, LdrR1, LdrR2, LdrR3, StrR0, StrR1, StrR2, StrR3, LdrRS,
    Ldp, Stp, Ldpw, Stpw, LdpW, StpW, LdrLit,
    LdrQ, StrQ, LdrD, StrD, LdrS, StrS, LdpQ, StpQ, LdrQW, StrQW,
    MrsSp0, MrsTp1, MrsTp0, MrsDaif, MsrDaif, DaifSet, DaifClr, Ldar, Stlr, Ldxr, Stxr,
}
use K::*;
const ZERO: u8 = 31;

fn decode(i: u32) -> Op {
    let (rd, rn, rm) = ((i & 31) as u8, (i >> 5 & 31) as u8, (i >> 16 & 31) as u8); let sf = i >> 31 == 1;
    let o = |k: K, a: u8, b: u8, c: u8, d: u32, imm: u64| Op { k, a, b, c, d, imm }; let slow = o(Slow, 0, 0, 0, 0, 0);
    let pick = |x: K, w: K| if sf { x } else { w };
    match i >> 25 & 15 {
        0b1000 | 0b1001 => match i >> 23 & 7 {
            4 if rd == ZERO && i >> 29 & 3 == 3 => match bitmask(i >> 22 & 1, bits(i, 15, 10), bits(i, 21, 16), sf) { Some((imm, _)) if imm != u64::MAX => o(pick(TstI, TstIw), 0, rn, 0, 0, imm), _ => slow },
            _ if i >> 23 & 7 != 2 && rd == ZERO => slow,
            0 | 1 => { let imm = sext((i >> 5 & 0x7ffff) as u64 * 4 + (i >> 29 & 3) as u64, 21); if sf { o(Adrp, rd, 0, 0, 0, imm << 12) } else { o(Adr, rd, 0, 0, 0, imm) } }
            2 => { let imm = (bits(i, 21, 10) as u64) << if i >> 22 & 1 == 1 { 12 } else { 0 }; let (sub, s) = (i >> 30 & 1 == 1, i >> 29 & 1 == 1);
                if s { let v = if sub { !imm } else { imm };
                    if rn == ZERO { if rd == ZERO || !sf { slow } else { o(AddsISp, rd, 0, 0, sub as u32, v) } } else if rd == ZERO { o(pick(CmpI, CmpIw), 0, rn, 0, sub as u32, v) } else { o(pick(AddsI, AddsIw), rd, rn, 0, sub as u32, v) } }
                else { let v = if sub { imm.wrapping_neg() } else { imm }; match (rd == ZERO, rn == ZERO) { (false, false) => o(pick(AddI, AddIw), rd, rn, 0, 0, v), _ if !sf => slow, (false, true) => o(AddISp, rd, 0, 0, 0, v), (true, false) => o(AddToSp, 0, rn, 0, 0, v), _ => o(AddToSp, 1, 0, 0, 0, v) } } }
            4 => match bitmask(i >> 22 & 1, bits(i, 15, 10), bits(i, 21, 16), sf) { Some((imm, _)) if imm != u64::MAX => o(match i >> 29 & 3 { 0 => pick(AndI, AndIw), 1 => pick(OrrI, OrrIw), 2 => pick(EorI, EorIw), _ => pick(AndsI, AndsIw) }, rd, rn, 0, 0, imm), _ => slow },
            5 => { let (sh, imm) = (bits(i, 22, 21) * 16, bits(i, 20, 5) as u64); if !sf && sh > 16 { return slow; }
                match i >> 29 & 3 { 0 => { let v = !(imm << sh); o(MovI, rd, 0, 0, 0, if sf { v } else { v as u32 as u64 }) } 2 => o(MovI, rd, 0, 0, 0, imm << sh), 3 => o(pick(MovK, MovKw), rd, 0, 0, sh, imm << sh), _ => slow } }
            6 => { let (r, s) = (bits(i, 21, 16), bits(i, 15, 10)); let w = if sf { 64 } else { 32 }; if (i >> 22 & 1 == 1) != sf || (!sf && (r | s) > 31) { return slow; }
                let ones = |n: u32| if n >= 64 { u64::MAX } else { (1u64 << n) - 1 };
                match i >> 29 & 3 {
                    2 => if s >= r { o(Ubfx, rd, rn, 0, r, ones(s - r + 1)) } else { o(Ubfiz, rd, rn, 0, w - r, ones(s + 1)) },
                    0 => if s >= r { o(pick(Sbfx, Sbfxw), rd, rn, 0, r, 63 - s as u64) } else { o(pick(Sbfiz, Sbfizw), rd, rn, 0, w - r, 63 - s as u64) },
                    1 => if s >= r { o(Bfm, rd, rn, sf as u8, r, ones(s - r + 1)) } else { o(Bfm, rd, rn, 2 + sf as u8, w - r, ones(s + 1)) }, _ => slow } }
            7 if i >> 29 & 3 == 0 && i >> 21 & 1 == 0 && (i >> 22 & 1 == 1) == sf && (sf || bits(i, 15, 10) < 32) => o(Extr, rd, rn, rm, bits(i, 15, 10), sf as u64),
            _ => slow,
        },
        0b1010 | 0b1011 => match i >> 29 {
            0b000 => o(B, 0, 0, 0, 0, sext((i & 0x3ff_ffff) as u64 * 4, 28)), 0b100 => o(Bl, 0, 0, 0, 0, sext((i & 0x3ff_ffff) as u64 * 4, 28)),
            0b001 | 0b101 => if i >> 25 & 1 == 0 { let t = sext((i >> 5 & 0x7ffff) as u64 * 4, 21); o(if i >> 24 & 1 == 0 { pick(Cbz, Cbzw) } else { pick(Cbnz, Cbnzw) }, rd, 0, 0, 0, t) }
                else { let b = (i >> 31 << 5) | bits(i, 23, 19); o(if i >> 24 & 1 == 0 { Tbz } else { Tbnz }, rd, 0, 0, b, sext((i >> 5 & 0x3fff) as u64 * 4, 16)) },
            0b010 if i >> 24 & 1 == 0 && i >> 4 & 1 == 0 => o(Bcond, (i & 15) as u8, 0, 0, 0, sext((i >> 5 & 0x7ffff) as u64 * 4, 21)),
            0b110 if i & 0xff9f_fc1f == 0xd61f_0000 && (i >> 21 & 3) != 3 => if i >> 21 & 3 == 1 { o(Blr, 0, rn, 0, 0, 0) } else { o(Br, 0, rn, 0, 0, 0) },
            0b110 if i & 0xffff_f01f == 0xd503_201f && !matches!(bits(i, 11, 5), 2 | 3) => o(Nop, 0, 0, 0, 0, 0),
            0b110 if i & 0xffff_f01f == 0xd503_301f && matches!(bits(i, 7, 5), 4..=6) => o(Nop, 0, 0, 0, 0, 0), // barriers
            0b110 if i >> 5 == 0xd538_4100 >> 5 && rd != ZERO => o(MrsSp0, rd, 0, 0, 0, 0),
            0b110 if i >> 5 == 0xd538_d080 >> 5 && rd != ZERO => o(MrsTp1, rd, 0, 0, 0, 0),
            0b110 if i >> 5 == 0xd53b_4220 >> 5 && rd != ZERO => o(MrsDaif, rd, 0, 0, 0, 0), 0b110 if i >> 5 == 0xd51b_4220 >> 5 => o(MsrDaif, rd, 0, 0, 0, 0),
            0b110 if i & 0xffff_f0ff == 0xd503_40df => o(DaifSet, 0, 0, 0, bits(i, 11, 8), 0), 0b110 if i & 0xffff_f0ff == 0xd503_40ff => o(DaifClr, 0, 0, 0, bits(i, 11, 8), 0),
            0b110 if i >> 5 == 0xd53b_d040 >> 5 && rd != ZERO => o(MrsTp0, rd, 0, 0, 0, 0),
            _ => slow },
        0b0101 | 0b1101 => dpreg(i, rd, rn, rm, sf),
        0b0100 | 0b0110 | 0b1100 | 0b1110 => memory(i, rd, rn, rm),
        _ => slow,
    }
}
fn dpreg(i: u32, rd: u8, rn: u8, rm: u8, sf: bool) -> Op {
    let o = |k: K, a: u8, b: u8, c: u8, d: u32, imm: u64| Op { k, a, b, c, d, imm }; let slow = o(Slow, 0, 0, 0, 0, 0); let pick = |x: K, w: K| if sf { x } else { w };
    let (op, s) = (i >> 30 & 1 == 1, i >> 29 & 1 == 1); let sh = bits(i, 15, 10); let ra = bits(i, 14, 10) as u8; let x = i >> 21 & 0xff; let kind = i >> 22 & 3;
    if rd == ZERO && !(x & 0b1111_1000 == 0b0101_1000 && s) && !(x & 0b1111_1000 == 0b0101_0000 && i >> 29 & 3 == 3) && x != 0b1101_0010 { return slow; }
    match x {
        x if x & 0b1111_1000 == 0b0101_0000 => { if !sf && sh > 31 { return slow; } let not = i >> 21 & 1 == 1; let opc = i >> 29 & 3;
            // with nothing shifted, a 32 bit result only has to lose its top
            if sh == 0 && opc == 1 && !not && rn == ZERO { o(pick(Mov, Movw), rd, 0, rm, 0, 0) }
            else if sh == 0 && opc == 3 && !not { o(pick(Ands, Andsw), if rd == ZERO { 32 } else { rd }, rn, rm, 0, 0) }
            else if rd == ZERO && opc != 3 { slow }
            else if sh == 0 && opc < 3 { o(match (opc, not) { (0, false) => And, (1, false) => Orr, (2, false) => Eor, (0, _) => Bic, (1, _) => Orn, _ => Eon }, rd, rn, rm, 0, if sf { u64::MAX } else { 0xffff_ffff }) }
            else { o(if opc < 3 { LogicS } else { AndsS }, if rd == ZERO { 32 } else { rd }, rn, rm, sh | kind << 8 | (not as u32) << 10 | opc << 11, sf as u64) } }
        x if x & 0b1111_1001 == 0b0101_1000 => { if (!sf && sh > 31) || kind == 3 { return slow; }
            if s && sh != 0 { o(AddsS, if rd == ZERO { 32 } else { rd }, rn, rm, sh | kind << 8, op as u64 | (sf as u64) << 1) } else if s { if rd == ZERO { o(pick(Cmp, Cmpw), 0, rn, rm, op as u32, if op { u64::MAX } else { 0 }) } else { o(pick(Adds, Addsw), rd, rn, rm, op as u32, if op { u64::MAX } else { 0 }) } }
            else if sh == 0 { o(match (op, sf) { (false, true) => Add, (true, true) => Sub, (false, _) => Addw, _ => Subw }, rd, rn, rm, 0, 0) }
            else if sf && kind == 0 { o(if op { SubL } else { AddL }, rd, rn, rm, sh, 0) } else { o(AddS, rd, rn, rm, sh | kind << 8, op as u64 | (sf as u64) << 1) } }
        x if x & 0b1111_1001 == 0b0101_1001 && kind == 0 && s && bits(i, 12, 10) <= 4 => o(AddsX, if rd == ZERO { 32 } else { rd }, rn, rm, bits(i, 15, 13) | bits(i, 12, 10) << 4, op as u64 | (sf as u64) << 1),
        x if x & 0b1111_1001 == 0b0101_1001 && kind == 0 && !s && bits(i, 12, 10) <= 4 => o(if rn == ZERO { AddXSp } else { AddX }, rd, rn, rm, bits(i, 15, 13) | bits(i, 12, 10) << 4, op as u64 | (sf as u64) << 1),
        0b1101_0000 if bits(i, 15, 10) == 0 && !s => o(Adc, rd, rn, rm, 0, op as u64 | (sf as u64) << 1),
        0b1101_0010 if s && i >> 10 & 1 == 0 && i >> 4 & 1 == 0 => o(if i >> 11 & 1 == 1 { CcmpI } else { CcmpR }, bits(i, 15, 12) as u8, rn, rm, i & 15, op as u64 | (sf as u64) << 1),
        0b1101_0100 if !s && i >> 11 & 1 == 0 => o(match (op, i >> 10 & 1) { (false, 0) => Csel, (false, _) => Csinc, (true, 0) => Csinv, _ => Csneg }, rd, rn, rm, bits(i, 15, 12), if sf { u64::MAX } else { 0xffff_ffff }),
        0b1101_0110 if op && !s && rm == 0 => match (bits(i, 15, 10), sf) { (0, true) => o(Rbit, rd, rn, 0, 0, 0), (4, _) => o(pick(Clz, Clzw), rd, rn, 0, 0, 0), (3, true) => o(Rev, rd, rn, 0, 0, 0), (2, false) => o(Revw, rd, rn, 0, 0, 0), _ => slow },
        0b1101_0110 if !op && !s => o(match bits(i, 15, 10) { 2 => pick(Udiv, Udivw), 3 => pick(Sdiv, Sdivw), 8 => pick(Lslv, Lslvw), 9 => pick(Lsrv, Lsrvw), 10 => pick(Asrv, Asrvw), _ => return slow }, rd, rn, rm, 0, 0),
        x if x & 0b1111_1000 == 0b1101_1000 && !op && !s => { let neg = i >> 15 & 1 == 1; match (x & 7, neg) {
            (0, _) => o(if neg { Msub } else { Madd }, rd, rn, rm, ra as u32, if sf { u64::MAX } else { 0xffff_ffff }),
            (1, false) if sf => o(Smaddl, rd, rn, rm, ra as u32, 0), (5, false) if sf => o(Umaddl, rd, rn, rm, ra as u32, 0), (6, false) if sf => o(Umulh, rd, rn, rm, 0, 0), _ => slow } }
        _ => slow,
    }
}
/// `d` holds the size in its low bits, and 256 if the base is sp.
fn memory(i: u32, rt: u8, rn: u8, rm: u8) -> Op {
    let o = |k: K, a: u8, b: u8, c: u8, d: u32, imm: u64| Op { k, a, b, c, d, imm }; let slow = o(Slow, 0, 0, 0, 0, 0);
    let vec = i >> 26 & 1 == 1; let size = i >> 30; let sp = if rn == ZERO { 256 } else { 0 };
    match i >> 27 & 7 {
        0b111 => { let opc = i >> 22 & 3; let scaled = i >> 24 & 1 == 1; let mode = i >> 10 & 3;
            if vec { let sz = if opc >= 2 { 4 } else { size }; if (opc >= 2 && size != 0) || sz < 2 { return slow; } let load = opc & 1 == 1;
                let k = match (sz, load) { (4, true) => LdrQ, (4, _) => StrQ, (3, true) => LdrD, (3, _) => StrD, (_, true) => LdrS, _ => StrS };
                return if scaled { o(k, rt, rn, 0, sp, (bits(i, 21, 10) as u64) << sz) } else if i >> 21 & 1 == 0 { let imm = sext(bits(i, 20, 12) as u64, 9); match mode { 0 => o(k, rt, rn, 0, sp, imm), 1 | 3 if sz == 4 => o(if load { LdrQW } else { StrQW }, rt, rn, mode as u8, sp, imm), _ => slow } } else { slow }; }
            if size == 3 && opc == 2 { return if scaled || (i >> 21 & 1 == 0 && mode == 0) { o(Nop, 0, 0, 0, 0, 0) } else { slow }; } // prefetch
            if (size == 3 && opc == 3) || (size == 2 && opc == 3) || (rt == ZERO && opc != 0) { return slow; }
            let signed = opc >= 2; let plain = match (opc, size) { (0, 0) => Str0, (0, 1) => Str1, (0, 2) => Str2, (0, _) => Str3, (1, 0) => Ldr0, (1, 1) => Ldr1, (1, 2) => Ldr2, (1, _) => Ldr3, (2, 0) => LdrSb, (2, 1) => LdrSh, (2, _) => LdrSw, (_, 0) => LdrSbw, _ => LdrShw };
            if scaled { return o(plain, rt, rn, 0, sp, (bits(i, 21, 10) as u64) << size); }
            if i >> 21 & 1 == 1 { if mode != 2 || i >> 14 & 1 == 0 { return slow; } let e = bits(i, 15, 13) | if i >> 12 & 1 == 1 { size << 4 } else { 0 };
                return if signed { if opc == 2 { o(LdrRS, rt, rn, rm, sp | e, size as u64) } else { slow } } else { o(match (opc, size) { (0, 0) => StrR0, (0, 1) => StrR1, (0, 2) => StrR2, (0, _) => StrR3, (_, 0) => LdrR0, (_, 1) => LdrR1, (_, 2) => LdrR2, _ => LdrR3 }, rt, rn, rm, sp | e, 0) }; }
            let imm = sext(bits(i, 20, 12) as u64, 9);
            match mode { 0 => o(plain, rt, rn, 0, sp, imm), 1 | 3 if opc != 3 && (!signed || size == 2) => if signed { o(LdrSwW, rt, rn, mode as u8, sp, imm) } else { o(if opc == 1 { LdrW } else { StrW }, rt, rn, mode as u8, sp | size, imm) }, 2 if !signed => o(if opc == 1 { Ldtr } else { Sttr }, rt, rn, 0, sp | size, imm), _ => slow } }
        0b101 => { let rt2 = bits(i, 14, 10) as u8; let load = i >> 22 & 1 == 1; let mode = i >> 23 & 3;
            if vec { return if size == 2 && (mode == 2 || mode == 0) { o(if load { LdpQ } else { StpQ }, rt, rn, rt2, sp, sext(bits(i, 21, 15) as u64, 7) << 4) } else { slow }; }
            if size & 1 == 1 || (load && (rt == ZERO || rt2 == ZERO)) { return slow; } let sz = 2 + (size >> 1); let imm = sext(bits(i, 21, 15) as u64, 7) << sz;
            if mode & 1 == 0 { o(match (load, sz) { (true, 3) => Ldp, (false, 3) => Stp, (true, _) => Ldpw, _ => Stpw }, rt, rn, rt2, sp, imm) } else if sz == 3 { o(if load { LdpW } else { StpW }, rt, rn, rt2, sp | mode, imm) } else { slow } }
        0b011 if i >> 24 & 1 == 0 && !vec && size == 1 && rt != ZERO => o(LdrLit, rt, 0, 0, 0, sext((i >> 5 & 0x7ffff) as u64 * 4, 21)),
        0b001 if !vec && i >> 24 & 1 == 0 && i >> 21 & 1 == 0 => match (i >> 23 & 1, i >> 22 & 1) {
            (1, 1) if i >> 15 & 1 == 1 && rt != ZERO => o(Ldar, rt, rn, 0, sp | size, 0), (1, 0) if i >> 15 & 1 == 1 => o(Stlr, rt, rn, 0, sp | size, 0),
            (0, 1) if rt != ZERO => o(Ldxr, rt, rn, 0, sp | size, 0), (0, 0) if rm != ZERO => o(Stxr, rt, rn, rm, sp | size, 0), _ => slow },
        _ => slow,
    }
}

impl Cpu {
    /// Makes the page that pc is in the one in use.
    #[inline(never)]
    fn turn_to(&mut self, pc: u64) -> R<()> {
        self.pc = pc; if pc & 3 != 0 { return Err(Trap { ec: 0x22, iss: 0, far: Some(pc) }); }
        let o = match self.lookup(pc, Acc::X, self.el)? { Ok(o) => o, Err(_) => return Err(self.fault(Acc::X, self.el, pc, 0b010000)) };
        let page = o >> 12; let d = &mut self.decoded;
        if d.of.is_empty() { d.of = vec![0; self.ram.len() >> 12]; d.ops.reserve_exact(SLOTS); d.page.reserve_exact(SLOTS); }
        if d.of[page] == 0 {
            let slot = if d.ops.len() < SLOTS { d.ops.push([NONE; PAGE]); d.page.push(page as u32); d.ops.len() - 1 } else { d.turn = (d.turn + 1) % SLOTS; let k = d.turn; let old = d.page[k] as usize; if d.of[old] == k as u32 + 1 { d.of[old] = 0; } d.ops[k].fill(NONE); d.page[k] = page as u32; k };
            d.of[page] = slot as u32 + 1;
            // From now on a write to this page has to miss, so that `code_written` sees it.
            let ram = (page as u64) << 12; for el in 0..2 { for e in self.tlb[el * 3 + 1].iter_mut() { if e.tag != u64::MAX && e.off.wrapping_add(e.tag << 12) & 0xffff_ffff == ram { e.tag = u64::MAX; } } }
        }
        self.decoded.base = self.decoded.of[page] as usize - 1; self.code = pc & !4095; self.code_off = (o as u64).wrapping_sub(pc); self.code_len = 4096; Ok(())
    }
    /// A store is about to be let into this page of ram: what was decoded from it is no longer true.
    #[inline(always)]
    pub(super) fn code_written(&mut self, page: usize) { if let Some(s) = self.decoded.of.get_mut(page) { if *s != 0 { *s = 0; self.code_len = 0; } } }
    /// For IC IALLU and IC IVAU, which a guest needs after a device wrote code. Slots are cleared when they are used again.
    pub(super) fn code_forget(&mut self, page: Option<usize>) {
        self.code_len = 0; match page { Some(p) => self.code_written(p), None => for k in 0..self.decoded.page.len() { let p = self.decoded.page[k] as usize; self.decoded.of[p] = 0; } }
    }

    pub(super) fn slice(&mut self) {
        // What the loop needs often lives in locals; `sync!` puts it where the rest of the processor looks.
        let ram = self.ram.as_mut_ptr(); let mut pc = self.pc; let mut n = self.icount; let mut end = self.deadline; let mut path = self.branches;
        let mut spx = self.spi(); let mut el = self.el; let (mut code, mut len, mut ops): (u64, u64, *mut Op) = (0, 0, std::ptr::null_mut());
        macro_rules! sync { () => { self.pc = pc; self.icount = n; self.branches = path; } }
        macro_rules! again { () => { pc = self.pc; end = self.deadline; path = self.branches; spx = self.spi(); el = self.el; if self.code_len == 0 { len = 0; } } }
        macro_rules! x { ($i:expr) => { *unsafe { self.x.get_unchecked($i as usize) } } }
        macro_rules! set { ($i:expr, $v:expr) => {{ let v = $v; unsafe { *self.x.get_unchecked_mut($i as usize) = v; } }} }
        macro_rules! go { ($to:expr) => {{ pc = $to; path = (path ^ pc).wrapping_mul(0x0000_0100_0000_01b3).rotate_left(23); continue; }} }
        while n < end {
            if pc.wrapping_sub(code) >= len || pc & 3 != 0 {
                // Mostly a page that the TLB knows and that is decoded: the short way.
                let e = unsafe { *self.tlb.get_unchecked(el * 3 + 2).get_unchecked((pc >> 12) as usize % TLB) }; let o = pc.wrapping_add(e.off) as usize;
                let slot = if e.tag == self.tag(pc) && pc & 3 == 0 { self.decoded.of.get(o >> 12).copied().unwrap_or(0) } else { 0 };
                if slot != 0 { self.decoded.base = slot as usize - 1; self.code = pc & !4095; self.code_off = e.off; self.code_len = 4096; }
                else if let Err(t) = self.turn_to(pc) { n += 1; sync!(); self.trap(t); again!(); continue; }
                code = self.code; len = 4096; ops = self.decoded.ops[self.decoded.base].as_mut_ptr();
            }
            let at = unsafe { ops.add((pc as usize & 4095) >> 2) }; let mut p = unsafe { *at };
            if p.k == New { let i = unsafe { (ram.add(pc.wrapping_add(self.code_off) as usize) as *const u32).read_unaligned() }; p = decode(i); unsafe { *at = p; } }
            n += 1;
            // Where an address is in ram, if the TLB knows and the access stays in one page.
            macro_rules! find { ($va:expr, $acc:expr, $n:expr) => {{ let va: u64 = $va; let e = unsafe { *self.tlb.get_unchecked(el * 3 + $acc).get_unchecked((va >> 12) as usize % TLB) }; if e.tag == self.tag(va) && (va & 4095) as usize + $n <= 4096 { Some(va.wrapping_add(e.off) as usize) } else { None } }} }
            macro_rules! base { () => { if p.d & 256 != 0 { if self.sp[spx] & 15 != 0 { break_slow!() } self.sp[spx] } else { x!(p.b) } } }
            macro_rules! ld { ($t:ty, $va:expr) => { match find!($va, 0, std::mem::size_of::<$t>()) { Some(o) => unsafe { (ram.add(o) as *const $t).read_unaligned() }, None => break_slow!() } } }
            macro_rules! st { ($t:ty, $va:expr, $v:expr) => { match find!($va, 1, std::mem::size_of::<$t>()) { Some(o) => unsafe { (ram.add(o) as *mut $t).write_unaligned($v) }, None => break_slow!() } } }
            macro_rules! break_slow { () => {{ // everything else: the processor as cpu.rs has it
                sync!(); let i = unsafe { (ram.add(pc.wrapping_add(self.code_off) as usize) as *const u32).read_unaligned() };
                match self.exec(i) { Ok(true) => {} Ok(false) => self.pc = self.pc.wrapping_add(4), Err(t) => self.trap(t) } again!(); continue;
            }} }
            // A comparison is mostly followed by its branch: taken along here, it saves a turn of the loop.
            macro_rules! branch { () => {{ if n < end && pc & 4095 != 4092 { let q = unsafe { *at.add(1) }; if q.k == Bcond { n += 1; pc = pc.wrapping_add(4); if self.cond(q.a as u32) { go!(pc.wrapping_add(q.imm)) } } } }} }
            macro_rules! fp { () => { if self.sys.cpacr >> 20 & 3 != 3 { break_slow!() } } }
            macro_rules! based { ($v:expr) => {{ let v = $v; if p.d & 256 != 0 { self.sp[spx] = v } else { set!(p.b, v) } }} }
            let b = || unsafe { *self.x.get_unchecked(p.b as usize) }; let c = || unsafe { *self.x.get_unchecked(p.c as usize) };
            const W: u64 = 0xffff_ffff;
            match p.k {
                New | Slow => break_slow!(),
                Nop => {}
                Adr => set!(p.a, pc.wrapping_add(p.imm)), Adrp => set!(p.a, (pc & !4095).wrapping_add(p.imm)), MovI => set!(p.a, p.imm),
                MovK => set!(p.a, x!(p.a) & !(0xffff << p.d) | p.imm), MovKw => set!(p.a, (x!(p.a) & !(0xffff << p.d) | p.imm) & W),
                AddI => set!(p.a, b().wrapping_add(p.imm)), AddIw => set!(p.a, b().wrapping_add(p.imm) & W), AddISp => set!(p.a, self.sp[spx].wrapping_add(p.imm)),
                AddToSp => { let v = if p.a == 1 { self.sp[spx] } else { b() }; self.sp[spx] = v.wrapping_add(p.imm); }
                AddsI => { let a = b(); let v = self.addc(a, p.imm, p.d == 1, true, true); set!(p.a, v) } AddsIw => { let a = b(); let v = self.addc(a, p.imm, p.d == 1, false, true); set!(p.a, v) }
                AddsISp => { let a = self.sp[spx]; let v = self.addc(a, p.imm, p.d == 1, true, true); set!(p.a, v) }
                CmpI => { let a = b(); self.addc(a, p.imm, p.d == 1, true, true); branch!() } CmpIw => { let a = b(); self.addc(a, p.imm, p.d == 1, false, true); branch!() }
                AndI => set!(p.a, b() & p.imm), OrrI => set!(p.a, b() | p.imm), EorI => set!(p.a, b() ^ p.imm), AndIw => set!(p.a, b() & p.imm & W), OrrIw => set!(p.a, (b() | p.imm) & W), EorIw => set!(p.a, (b() ^ p.imm) & W),
                AndsI => { let v = b() & p.imm; self.logic_flags(v, true); set!(p.a, v) } AndsIw => { let v = b() & p.imm & W; self.logic_flags(v, false); set!(p.a, v) }
                TstI => { let v = b() & p.imm; self.logic_flags(v, true); branch!() } TstIw => { let v = b() & p.imm & W; self.logic_flags(v, false); branch!() }
                Mov => set!(p.a, c()), Movw => set!(p.a, c() & W),
                Add => set!(p.a, b().wrapping_add(c())), Sub => set!(p.a, b().wrapping_sub(c())), Addw => set!(p.a, b().wrapping_add(c()) & W), Subw => set!(p.a, b().wrapping_sub(c()) & W),
                AddL => set!(p.a, b().wrapping_add(c() << p.d)), SubL => set!(p.a, b().wrapping_sub(c() << p.d)),
                AddS => { let sf = p.imm & 2 != 0; let v = self.shifted(c(), p.d >> 8, p.d & 255, sf); let r = if p.imm & 1 == 1 { b().wrapping_sub(v) } else { b().wrapping_add(v) }; set!(p.a, if sf { r } else { r & W }) }
                Adds => { let (a, v) = (b(), c() ^ p.imm); let r = self.addc(a, v, p.d == 1, true, true); set!(p.a, r) } Addsw => { let (a, v) = (b(), c() ^ p.imm); let r = self.addc(a, v, p.d == 1, false, true); set!(p.a, r) }
                Cmp => { let (a, v) = (b(), c() ^ p.imm); self.addc(a, v, p.d == 1, true, true); branch!() } Cmpw => { let (a, v) = (b(), c() ^ p.imm); self.addc(a, v, p.d == 1, false, true); branch!() }
                AddX | AddXSp => { let a = if p.k == AddXSp { self.sp[spx] } else { b() }; let v = self.extended(p.c as u32, p.d & 7, p.d >> 4); let r = if p.imm & 1 == 1 { a.wrapping_sub(v) } else { a.wrapping_add(v) }; set!(p.a, if p.imm & 2 != 0 { r } else { r & W }) }
                And => set!(p.a, b() & c() & p.imm), Orr => set!(p.a, (b() | c()) & p.imm), Eor => set!(p.a, (b() ^ c()) & p.imm), Bic => set!(p.a, b() & !c() & p.imm), Orn => set!(p.a, (b() | !c()) & p.imm), Eon => set!(p.a, (b() ^ !c()) & p.imm),
                Ands => { let v = b() & c(); self.logic_flags(v, true); if p.a < 32 { set!(p.a, v) } branch!() } Andsw => { let v = b() & c() & W; self.logic_flags(v, false); if p.a < 32 { set!(p.a, v) } }
                LogicS => { let sf = p.imm == 1; let mut v = self.shifted(c(), p.d >> 8 & 3, p.d & 255, sf); if p.d >> 10 & 1 == 1 { v = !v; } let r = match p.d >> 11 { 0 => b() & v, 1 => b() | v, _ => b() ^ v }; set!(p.a, if sf { r } else { r & W }) }
                AndsS => { let sf = p.imm == 1; let mut v = self.shifted(c(), p.d >> 8 & 3, p.d & 255, sf); if p.d >> 10 & 1 == 1 { v = !v; } let r = b() & v; let r = if sf { r } else { r & W }; self.logic_flags(r, sf); if p.a < 32 { set!(p.a, r) } }
                AddsS | AddsX => { let (a, v) = if p.k == AddsS { (b(), self.shifted(c(), p.d >> 8, p.d & 255, p.imm & 2 != 0)) } else { (if p.b == ZERO { self.sp[spx] } else { b() }, self.extended(p.c as u32, p.d & 7, p.d >> 4)) }; let sub = p.imm & 1 == 1; let r = self.addc(a, if sub { !v } else { v }, sub, p.imm & 2 != 0, true); if p.a < 32 { set!(p.a, r) } }
                Ubfx => set!(p.a, b() >> p.d & p.imm), Ubfiz => set!(p.a, (b() & p.imm) << p.d),
                Sbfx => set!(p.a, ((b() << p.imm) as i64 >> (p.imm as u32 + p.d)) as u64), Sbfxw => set!(p.a, ((b() << p.imm) as i64 >> (p.imm as u32 + p.d)) as u64 & W),
                Sbfiz => set!(p.a, ((b() << p.imm) as i64 >> p.imm << p.d) as u64), Sbfizw => set!(p.a, ((b() << p.imm) as i64 >> p.imm << p.d) as u64 & W),
                Bfm => { let r = if p.c & 2 == 0 { x!(p.a) & !p.imm | b() >> p.d & p.imm } else { x!(p.a) & !(p.imm << p.d) | (b() & p.imm) << p.d }; set!(p.a, if p.c & 1 == 1 { r } else { r & W }) }
                Extr => { let (h, l) = (b(), c()); set!(p.a, if p.d == 0 { if p.imm == 1 { l } else { l & W } } else if p.imm == 1 { l >> p.d | h << (64 - p.d) } else { ((l as u32) >> p.d | (h as u32) << (32 - p.d)) as u64 }) }
                Csel => set!(p.a, (if self.cond(p.d) { b() } else { c() }) & p.imm), Csinc => set!(p.a, (if self.cond(p.d) { b() } else { c().wrapping_add(1) }) & p.imm),
                Csinv => set!(p.a, (if self.cond(p.d) { b() } else { !c() }) & p.imm), Csneg => set!(p.a, (if self.cond(p.d) { b() } else { c().wrapping_neg() }) & p.imm),
                CcmpI | CcmpR => if self.cond(p.a as u32) { let v = if p.k == CcmpI { p.c as u64 } else { c() }; let (sub, a) = (p.imm & 1 == 1, b()); self.addc(a, if sub { !v } else { v }, sub, p.imm & 2 != 0, true); } else { self.set_nzcv(p.d << 28); },
                Adc => { let sub = p.imm & 1 == 1; let (a, v, f) = (b(), c(), self.c); let r = self.addc(a, if sub { !v } else { v }, f, p.imm & 2 != 0, false); set!(p.a, r) }
                Madd => set!(p.a, x!(p.d).wrapping_add(b().wrapping_mul(c())) & p.imm), Msub => set!(p.a, x!(p.d).wrapping_sub(b().wrapping_mul(c())) & p.imm),
                Smaddl => set!(p.a, x!(p.d).wrapping_add((b() as i32 as i64).wrapping_mul(c() as i32 as i64) as u64)), Umaddl => set!(p.a, x!(p.d).wrapping_add((b() & W).wrapping_mul(c() & W))), Umulh => set!(p.a, ((b() as u128 * c() as u128) >> 64) as u64),
                Udiv => set!(p.a, b().checked_div(c()).unwrap_or(0)), Udivw => set!(p.a, (b() & W).checked_div(c() & W).unwrap_or(0)),
                Sdiv => set!(p.a, if c() == 0 { 0 } else { (b() as i64).wrapping_div(c() as i64) as u64 }), Sdivw => set!(p.a, if c() as u32 == 0 { 0 } else { (b() as i32).wrapping_div(c() as i32) as u32 as u64 }),
                Lslv => set!(p.a, b() << (c() & 63)), Lsrv => set!(p.a, b() >> (c() & 63)), Lslvw => set!(p.a, ((b() as u32) << (c() & 31)) as u64), Lsrvw => set!(p.a, ((b() as u32) >> (c() & 31)) as u64),
                Asrv => set!(p.a, (b() as i64 >> (c() & 63)) as u64), Asrvw => set!(p.a, (b() as i32 >> (c() & 31)) as u32 as u64),
                Clz => set!(p.a, b().leading_zeros() as u64), Clzw => set!(p.a, (b() as u32).leading_zeros() as u64), Rev => set!(p.a, b().swap_bytes()), Revw => set!(p.a, (b() as u32).swap_bytes() as u64), Rbit => set!(p.a, b().reverse_bits()),

                B => go!(pc.wrapping_add(p.imm)), Bl => { set!(30, pc.wrapping_add(4)); go!(pc.wrapping_add(p.imm)) }
                Br => { let to = b(); if to >> 56 != 0 && to >> 56 != 0xff { break_slow!() } go!(to) } Blr => { let to = b(); if to >> 56 != 0 && to >> 56 != 0xff { break_slow!() } set!(30, pc.wrapping_add(4)); go!(to) }
                Bcond => if self.cond(p.a as u32) { go!(pc.wrapping_add(p.imm)) }, Cbz => if x!(p.a) == 0 { go!(pc.wrapping_add(p.imm)) }, Cbnz => if x!(p.a) != 0 { go!(pc.wrapping_add(p.imm)) },
                Cbzw => if x!(p.a) as u32 == 0 { go!(pc.wrapping_add(p.imm)) }, Cbnzw => if x!(p.a) as u32 != 0 { go!(pc.wrapping_add(p.imm)) },
                Tbz => if x!(p.a) >> p.d & 1 == 0 { go!(pc.wrapping_add(p.imm)) }, Tbnz => if x!(p.a) >> p.d & 1 == 1 { go!(pc.wrapping_add(p.imm)) },

                Ldr0 => { let v = ld!(u8, base!().wrapping_add(p.imm)); set!(p.a, v as u64) } Ldr1 => { let v = ld!(u16, base!().wrapping_add(p.imm)); set!(p.a, v as u64) } Ldr2 => { let v = ld!(u32, base!().wrapping_add(p.imm)); set!(p.a, v as u64) } Ldr3 => { let v = ld!(u64, base!().wrapping_add(p.imm)); set!(p.a, v) }
                Str0 => st!(u8, base!().wrapping_add(p.imm), x!(p.a) as u8), Str1 => st!(u16, base!().wrapping_add(p.imm), x!(p.a) as u16), Str2 => st!(u32, base!().wrapping_add(p.imm), x!(p.a) as u32), Str3 => st!(u64, base!().wrapping_add(p.imm), x!(p.a)),
                LdrSb => { let v = ld!(i8, base!().wrapping_add(p.imm)); set!(p.a, v as u64) } LdrSh => { let v = ld!(i16, base!().wrapping_add(p.imm)); set!(p.a, v as u64) } LdrSw => { let v = ld!(i32, base!().wrapping_add(p.imm)); set!(p.a, v as u64) }
                LdrSbw => { let v = ld!(i8, base!().wrapping_add(p.imm)); set!(p.a, v as u32 as u64) } LdrShw => { let v = ld!(i16, base!().wrapping_add(p.imm)); set!(p.a, v as u32 as u64) }
                LdrW => { let s = base!(); let w = s.wrapping_add(p.imm); let va = if p.c == 1 { s } else { w }; let v = match p.d & 3 { 0 => ld!(u8, va) as u64, 1 => ld!(u16, va) as u64, 2 => ld!(u32, va) as u64, _ => ld!(u64, va) }; set!(p.a, v); based!(w) }
                StrW => { let s = base!(); let w = s.wrapping_add(p.imm); let va = if p.c == 1 { s } else { w }; let v = x!(p.a); match p.d & 3 { 0 => st!(u8, va, v as u8), 1 => st!(u16, va, v as u16), 2 => st!(u32, va, v as u32), _ => st!(u64, va, v) }; based!(w) }
                LdrSwW => { let s = base!(); let w = s.wrapping_add(p.imm); let v = ld!(i32, if p.c == 1 { s } else { w }); set!(p.a, v as u64); based!(w) }
                Ldtr | Sttr => { let va = base!().wrapping_add(p.imm); let was = el; el = 0; let n = 1usize << (p.d & 3); let at = find!(va, (p.k == Sttr) as usize, n); el = was; let Some(at) = at else { break_slow!() }; let q = unsafe { ram.add(at) };
                    if p.k == Ldtr { let v = unsafe { match p.d & 3 { 0 => *q as u64, 1 => (q as *const u16).read_unaligned() as u64, 2 => (q as *const u32).read_unaligned() as u64, _ => (q as *const u64).read_unaligned() } }; set!(p.a, v) } else { let v = x!(p.a); unsafe { match p.d & 3 { 0 => *q = v as u8, 1 => (q as *mut u16).write_unaligned(v as u16), 2 => (q as *mut u32).write_unaligned(v as u32), _ => (q as *mut u64).write_unaligned(v) } } } }
                LdrR0 => { let va = base!().wrapping_add(self.extended(p.c as u32, p.d & 7, p.d >> 4 & 7)); let v = ld!(u8, va); set!(p.a, v as u64) } LdrR1 => { let va = base!().wrapping_add(self.extended(p.c as u32, p.d & 7, p.d >> 4 & 7)); let v = ld!(u16, va); set!(p.a, v as u64) }
                LdrR2 => { let va = base!().wrapping_add(self.extended(p.c as u32, p.d & 7, p.d >> 4 & 7)); let v = ld!(u32, va); set!(p.a, v as u64) } LdrR3 => { let va = base!().wrapping_add(self.extended(p.c as u32, p.d & 7, p.d >> 4 & 7)); let v = ld!(u64, va); set!(p.a, v) }
                StrR0 => { let va = base!().wrapping_add(self.extended(p.c as u32, p.d & 7, p.d >> 4 & 7)); st!(u8, va, x!(p.a) as u8) } StrR1 => { let va = base!().wrapping_add(self.extended(p.c as u32, p.d & 7, p.d >> 4 & 7)); st!(u16, va, x!(p.a) as u16) }
                StrR2 => { let va = base!().wrapping_add(self.extended(p.c as u32, p.d & 7, p.d >> 4 & 7)); st!(u32, va, x!(p.a) as u32) } StrR3 => { let va = base!().wrapping_add(self.extended(p.c as u32, p.d & 7, p.d >> 4 & 7)); st!(u64, va, x!(p.a)) }
                LdrRS => { let va = base!().wrapping_add(self.extended(p.c as u32, p.d & 7, p.d >> 4 & 7)); let v = match p.imm { 0 => ld!(i8, va) as u64, 1 => ld!(i16, va) as u64, _ => ld!(i32, va) as u64 }; set!(p.a, v) }
                Ldp => { let v = ld!([u64; 2], base!().wrapping_add(p.imm)); set!(p.a, v[0]); set!(p.c, v[1]) } Stp => st!([u64; 2], base!().wrapping_add(p.imm), [x!(p.a), x!(p.c)]),
                Ldpw => { let v = ld!([u32; 2], base!().wrapping_add(p.imm)); set!(p.a, v[0] as u64); set!(p.c, v[1] as u64) } Stpw => st!([u32; 2], base!().wrapping_add(p.imm), [x!(p.a) as u32, x!(p.c) as u32]),
                LdpW => { let s = base!(); let w = s.wrapping_add(p.imm); let v = ld!([u64; 2], if p.d & 3 == 1 { s } else { w }); set!(p.a, v[0]); set!(p.c, v[1]); based!(w) }
                StpW => { let s = base!(); let w = s.wrapping_add(p.imm); st!([u64; 2], if p.d & 3 == 1 { s } else { w }, [x!(p.a), x!(p.c)]); based!(w) }
                LdrLit => { let v = ld!(u64, pc.wrapping_add(p.imm)); set!(p.a, v) }
                LdrQ => { fp!(); let v = ld!(u128, base!().wrapping_add(p.imm)); self.q[p.a as usize & 31] = v; } StrQ => { fp!(); st!(u128, base!().wrapping_add(p.imm), self.q[p.a as usize & 31]) }
                LdrD => { fp!(); let v = ld!(u64, base!().wrapping_add(p.imm)); self.q[p.a as usize & 31] = v as u128; } StrD => { fp!(); st!(u64, base!().wrapping_add(p.imm), self.q[p.a as usize & 31] as u64) }
                LdrS => { fp!(); let v = ld!(u32, base!().wrapping_add(p.imm)); self.q[p.a as usize & 31] = v as u128; } StrS => { fp!(); st!(u32, base!().wrapping_add(p.imm), self.q[p.a as usize & 31] as u32) }
                LdpQ => { fp!(); let v = ld!([u128; 2], base!().wrapping_add(p.imm)); self.q[p.a as usize & 31] = v[0]; self.q[p.c as usize & 31] = v[1]; } StpQ => { fp!(); st!([u128; 2], base!().wrapping_add(p.imm), [self.q[p.a as usize & 31], self.q[p.c as usize & 31]]) }
                LdrQW => { fp!(); let s = base!(); let w = s.wrapping_add(p.imm); let v = ld!(u128, if p.c == 1 { s } else { w }); self.q[p.a as usize & 31] = v; based!(w) }
                StrQW => { fp!(); let s = base!(); let w = s.wrapping_add(p.imm); st!(u128, if p.c == 1 { s } else { w }, self.q[p.a as usize & 31]); based!(w) }
                MrsSp0 => { if spx == 0 { break_slow!() } set!(p.a, self.sp[0]) } MrsTp1 => { if el == 0 { break_slow!() } set!(p.a, self.sys.tpidr_el1) } MrsTp0 => set!(p.a, self.sys.tpidr_el0),
                MrsDaif => { if el == 0 { break_slow!() } set!(p.a, (self.daif << 6) as u64) } DaifSet => { if el == 0 { break_slow!() } self.daif |= p.d; }
                DaifClr => { if el == 0 || self.pending { break_slow!() } self.daif &= !p.d; } MsrDaif => { if el == 0 || self.pending { break_slow!() } self.daif = (x!(p.a) >> 6 & 15) as u32; }
                Ldar | Ldxr => { let va = base!(); let sz = p.d & 3; if va & ((1 << sz) - 1) != 0 { break_slow!() } let v = match sz { 0 => ld!(u8, va) as u64, 1 => ld!(u16, va) as u64, 2 => ld!(u32, va) as u64, _ => ld!(u64, va) }; set!(p.a, v); if p.k == Ldxr { self.excl = Some((va, sz)); } }
                Stlr => { let va = base!(); let sz = p.d & 3; if va & ((1 << sz) - 1) != 0 { break_slow!() } let v = x!(p.a); match sz { 0 => st!(u8, va, v as u8), 1 => st!(u16, va, v as u16), 2 => st!(u32, va, v as u32), _ => st!(u64, va, v) } }
                Stxr => { let va = base!(); let sz = p.d & 3; if self.excl != Some((va, sz)) || va & ((1 << sz) - 1) != 0 { break_slow!() } let v = x!(p.a); match sz { 0 => st!(u8, va, v as u8), 1 => st!(u16, va, v as u16), 2 => st!(u32, va, v as u32), _ => st!(u64, va, v) } self.excl = None; set!(p.c, 0) }
            }
            pc = pc.wrapping_add(4);
        }
        sync!();
    }
}

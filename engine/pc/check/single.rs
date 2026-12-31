// SPDX-License-Identifier: MIT
//! Holds the processor against states that were recorded from a real 386: github.com/SingleStepTests/80386 (MIT, Daniel Balsom).
//!   single FILE.MOO [MASK] : reads one unpacked file. MASK: the flags that the 386's manual defines for this instruction.
//! Prints: name, tests, wrong, wrong only in flags that the manual leaves undefined.
use pc::{bus::Bus, cpu::*};
fn u32_at(b: &[u8], p: usize) -> u32 { u32::from_le_bytes(b[p..p + 4].try_into().unwrap()) }
fn chunks(b: &[u8]) -> Vec<(&[u8], &[u8])> { let (mut p, mut v) = (0, vec![]); while p + 8 <= b.len() { let n = u32_at(b, p + 4) as usize; v.push((&b[p..p + 4], &b[p + 8..p + 8 + n])); p += 8 + n; } v }
fn regs(b: &[u8], r: &mut [u32; 20]) { let m = u32_at(b, 0); let mut p = 4; for i in 0..20 { if m >> i & 1 != 0 { r[i] = u32_at(b, p); p += 4; } } }
fn main() {
    let a: Vec<String> = std::env::args().collect(); let d = std::fs::read(&a[1]).unwrap(); let keep = a.get(2).map_or(!0, |m| u32::from_str_radix(m.trim_start_matches("0x"), 16).unwrap() | 0xffff_0000);
    let show: usize = std::env::var("SHOW").ok().and_then(|s| s.parse().ok()).unwrap_or(0);
    let mut c = Cpu::new(Bus::new(), false); c.bus.flat = true; let (mut n, mut bad, mut soft, mut skipped) = (0, 0, 0, 0);
    let bad_hash = std::env::var("REVOKED").unwrap_or_default();
    for (t, b) in chunks(&d) {
        if t != b"TEST" { continue; } let parts = chunks(&b[4..]); let part = |k: &[u8; 4]| parts.iter().find(|x| x.0 == k).map(|x| x.1);
        let hash: String = part(b"HASH").unwrap_or(&[]).iter().map(|b| format!("{b:02x}")).collect(); if !bad_hash.is_empty() && bad_hash.contains(&hash) { skipped += 1; continue; }
        n += 1; let mut r = [0u32; 20]; let mut touched = vec![];
        for (k, v) in chunks(part(b"INIT").unwrap()) { if k == b"RG32" { regs(v, &mut r); } if k == b"RAM " { for e in v[4..].chunks(5) { let p = u32_at(e, 0); c.bus.ram[p as usize] = e[4]; touched.push(p); } } }
        let first = r; // cr0 cr3 eax ebx ecx edx esi edi ebp esp cs ds es fs gs ss eip eflags dr6 dr7
        let order = [(2, AX), (3, BX), (4, CX), (5, DX), (6, SI), (7, DI), (8, BP), (9, SP)]; let segs = [(10, CS), (11, DS), (12, ES), (13, FS), (14, GS), (15, SS)];
        for (i, g) in order { c.r[g] = r[i]; } for (i, s) in segs { c.set_seg(s, r[i] as u16); } c.ip = r[16]; c.set_flags(r[17] & 0x3_ffff); c.halted = false; c.stop = None; c.deadline = u64::MAX; c.cr0 = 0;
        let mut k = 0; while !c.halted && c.stop.is_none() && k < 300 { c.step(); c.deadline = u64::MAX; k += 1; }
        let mut want = first; let mut mem = vec![]; for (k, v) in chunks(part(b"FINA").unwrap()) { if k == b"RG32" { regs(v, &mut want); } if k == b"RAM " { for e in v[4..].chunks(5) { mem.push((u32_at(e, 0), e[4])); } } }
        let fault_flags = part(b"EXCP").map(|e| u32_at(e, 1)); let mut why = String::new(); let mut s = false;
        for (i, g) in order { if c.r[g] != want[i] { why += &format!(" r{g}={:x} not {:x}", c.r[g], want[i]); } } for (i, g) in segs { if c.s[g] as u32 != want[i] & 0xffff { why += &format!(" s{g}={:x} not {:x}", c.s[g], want[i]); } }
        if c.ip != want[16] { why += &format!(" ip={:x} not {:x}", c.ip, want[16]); }
        let (f, w) = (c.flags(), want[17] & 0x3_ffff); if (f ^ w) & keep != 0 { why += &format!(" flags={f:x} not {w:x}, before {:x}", first[17] & 0x3ffff); } else if f != w { s = true; }
        for &(p, v) in &mem { let g = c.bus.ram[p as usize]; if g != v { let soft_byte = fault_flags.is_some_and(|f| { let i = p.wrapping_sub(f); i < 2 && (g ^ v) as u32 & (keep >> (8 * i)) & 0xff == 0 }); if soft_byte { s = true; } else { why += &format!(" [{p:x}]={g:x} not {v:x}"); } } touched.push(p); }
        if !why.is_empty() { bad += 1; if bad <= show { println!("  {} {}:{why}", String::from_utf8_lossy(&part(b"NAME").unwrap()[4..]), part(b"BYTS").unwrap()[4..].iter().map(|b| format!("{b:02x}")).collect::<Vec<_>>().join(" ")); if std::env::var("REGS").is_ok() { println!("    before: ax={:x} cx={:x} sp={:x} ss={:x}  after: sp={:x}", first[2], first[4], first[9], first[15], want[9]); } } } else if s { soft += 1; }
        for p in touched { c.bus.ram[p as usize] = 0; }
    }
    println!("{} {n} {bad} {soft} {skipped}", a[1].rsplit('/').next().unwrap());
}

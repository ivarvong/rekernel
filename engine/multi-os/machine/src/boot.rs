// SPDX-License-Identifier: MIT
//! Puts a kernel into memory. A flat image starts as Linux's boot protocol says, with the device
//! tree in x0. FreeBSD's ELF kernel gets what FreeBSD's own loader hands over: its symbols, its
//! environment and the module list (stand/common/modinfo.c, stand/efi/loader/arch/arm64/exec.c).
use crate::cpu::{Cpu, RAM};

fn u16at(b: &[u8], o: usize) -> usize { u16::from_le_bytes(b[o..o + 2].try_into().unwrap()) as usize }
fn u32at(b: &[u8], o: usize) -> u32 { u32::from_le_bytes(b[o..o + 4].try_into().unwrap()) }
fn u64at(b: &[u8], o: usize) -> u64 { u64::from_le_bytes(b[o..o + 8].try_into().unwrap()) }

pub fn load(c: &mut Cpu, kernel: &[u8], dtb: &[u8], env: &[u8], md: &[u8]) {
    // The device tree says how much memory there is: the size after the address of /memory.
    let mut dtb = dtb.to_vec(); if let Some(k) = dtb.windows(8).position(|w| w == RAM.to_be_bytes()) { let n = c.ram.len() as u64; if k + 16 <= dtb.len() { dtb[k + 8..k + 16].copy_from_slice(&n.to_be_bytes()); } } let dtb = &dtb[..];
    let base = 0x20_0000usize;
    if kernel.len() < 64 || &kernel[..4] != b"\x7fELF" {
        c.ram[base..base + kernel.len()].copy_from_slice(kernel);
        let at = c.ram.len() - 0x20_0000; c.ram[at..at + dtb.len()].copy_from_slice(dtb);
        c.x[0] = RAM + at as u64; c.pc = RAM + base as u64; return;
    }
    let (phoff, shoff) = (u64at(kernel, 32) as usize, u64at(kernel, 40) as usize); let (phn, shn) = (u16at(kernel, 56), u16at(kernel, 60));
    let ph: Vec<usize> = (0..phn).map(|k| phoff + k * 56).filter(|&p| u32at(kernel, p) == 1).collect();
    let start = ph.iter().map(|&p| u64at(kernel, p + 16)).min().unwrap() & !0x1f_ffff; let mut end = 0usize;
    for &p in &ph {
        let (off, va, len, mem) = (u64at(kernel, p + 8) as usize, (u64at(kernel, p + 16) - start) as usize, u64at(kernel, p + 32) as usize, u64at(kernel, p + 40) as usize);
        c.ram[base + va..base + va + len].copy_from_slice(&kernel[off..off + len]); end = end.max(va + mem);
    }
    let size = end; let va = |o: usize| start + o as u64;
    // the symbols: a size and the table, twice
    let ssym = end.next_multiple_of(8); let mut at = ssym;
    if let Some(sym) = (0..shn).map(|k| shoff + k * 64).find(|&s| u32at(kernel, s + 4) == 2) {
        for s in [sym, shoff + u32at(kernel, sym + 40) as usize * 64] {
            let (off, len) = (u64at(kernel, s + 24) as usize, u64at(kernel, s + 32) as usize);
            c.ram[base + at..base + at + 8].copy_from_slice(&(len as u64).to_le_bytes());
            c.ram[base + at + 8..base + at + 8 + len].copy_from_slice(&kernel[off..off + len]); at = (at + 8 + len).next_multiple_of(8);
        }
    }
    let esym = at;
    let envp = at.next_multiple_of(4096); c.ram[base + envp..base + envp + env.len()].copy_from_slice(env); // name=value, each ended by a zero, and one more
    let fdt = (envp + env.len() + 2).next_multiple_of(8); c.ram[base + fdt..base + fdt + dtb.len()].copy_from_slice(dtb);
    let mdat = (fdt + dtb.len()).next_multiple_of(4096); c.ram[base + mdat..base + mdat + md.len()].copy_from_slice(md); // a file system in memory, /dev/md0
    let list = (mdat + md.len()).next_multiple_of(4096); let kernend = (list + 4096).next_multiple_of(4096);
    let mut m: Vec<u8> = vec![];
    let mut put = |t: u32, d: &[u8]| { m.extend(t.to_le_bytes()); m.extend((d.len() as u32).to_le_bytes()); m.extend(d); m.resize(m.len().next_multiple_of(8), 0); };
    put(1, b"/boot/kernel/kernel\0"); put(2, b"elf kernel\0"); put(3, &va(0).to_le_bytes()); put(4, &(size as u64).to_le_bytes());
    const MD: u32 = 0x8000;
    put(MD | 2, &kernel[..64]); if esym > ssym { put(MD | 3, &va(ssym).to_le_bytes()); put(MD | 4, &va(esym).to_le_bytes()); }
    put(MD | 7, &0u32.to_le_bytes()); put(MD | 6, &va(envp).to_le_bytes()); put(MD | 0x1002, &va(fdt).to_le_bytes()); put(MD | 8, &va(kernend).to_le_bytes());
    if !md.is_empty() { put(1, b"root\0"); put(2, b"md_image\0"); put(3, &va(mdat).to_le_bytes()); put(4, &(md.len() as u64).to_le_bytes()); }
    put(0, &[]);
    c.ram[base + list..base + list + m.len()].copy_from_slice(&m);
    c.x[0] = va(list); c.pc = RAM + base as u64 + (u64at(kernel, 24) - start);
}

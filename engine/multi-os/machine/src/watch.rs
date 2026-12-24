// SPDX-License-Identifier: MIT
//! Following a guest from outside: its system calls, at the trap, and its stacks. The guest can't
//! tell, and a run that is watched stays the same run: only reads of its memory happen here.
use crate::cpu::{Acc, Cpu, RAM};
use std::collections::BTreeMap;

/// What a kernel has to say about itself: how to get from TPIDR_EL1 to a number for the thread and one for
/// the process, as offsets to follow, and which arguments of which calls point to text or data.
#[derive(Default)]
pub struct Watch {
    pub on: bool,
    pub thread: Vec<i64>, pub process: Vec<i64>,
    /// call number: for each argument that points to something, its index and what gives the length (8: text, 9: the result, else an argument)
    pub args: BTreeMap<u64, Vec<(u8, u8)>>,
    pub cap: usize,
    /// kind (0 call, 1 return), time, instructions, thread, process, number, seven words, offset and length of what it points to
    pub events: Vec<[u64; 15]>, pub data: Vec<u8>,
    pending: BTreeMap<u64, (u64, [u64; 7], u8)>,
}

impl Cpu {
    /// Reads guest memory by the current tables, without changing anything. None if it isn't there.
    pub fn peek(&self, va: u64, n: usize) -> Option<Vec<u8>> {
        let mut out = Vec::with_capacity(n); let mut a = va;
        while out.len() < n {
            let pa = self.walk(a, Acc::R, 1).ok()?.checked_sub(RAM)? as usize; let k = (4096 - (a & 4095) as usize).min(n - out.len());
            out.extend(self.ram.get(pa..pa + k)?); a += k as u64;
        }
        Some(out)
    }
    fn peek64(&self, va: u64) -> u64 { self.peek(va, 8).map_or(0, |b| u64::from_le_bytes(b.try_into().unwrap())) }
    fn follow(&self, by: &[i64]) -> u64 {
        let mut v = self.sys.tpidr_el1; for (k, o) in by.iter().enumerate() { if v == 0 { return 0; } let a = v.wrapping_add(*o as u64); v = if k + 1 == by.len() && k > 0 { self.peek(a, 4).map_or(0, |b| u32::from_le_bytes(b.try_into().unwrap()) as u64) } else { self.peek64(a) }; } v
    }
    fn text(&self, va: u64, cap: usize) -> Option<Vec<u8>> {
        self.peek(va, 1)?; let mut out = vec![]; let mut a = va;
        while out.len() < cap { let k = 4096 - (a & 4095) as usize; let Some(b) = self.peek(a, k) else { break }; if let Some(z) = b.iter().position(|&c| c == 0) { out.extend(&b[..z]); break; } out.extend(b); a += k as u64; }
        out.truncate(cap); Some(out)
    }
    fn keep(&mut self, b: Vec<u8>) { let n = b.len() as u32; self.watch.data.extend(n.to_le_bytes()); self.watch.data.extend(b); }
    #[cold] #[inline(never)]
    pub(crate) fn saw_call(&mut self) {
        let (nr, who) = (self.x[8], self.follow(&self.watch.thread)); let mut e = [0u64; 15];
        let mut missing = 0; // text in a page that nobody has read yet: looked at again when the call is over
        let mut a = [0u64; 7]; a.copy_from_slice(&self.x[..7]);
        e[0] = 0; e[1] = self.vtime(); e[2] = self.icount; e[3] = who; e[4] = self.follow(&self.watch.process); e[5] = nr; e[6..13].copy_from_slice(&a); e[13] = self.watch.data.len() as u64;
        for (k, l) in self.watch.args.get(&nr).cloned().unwrap_or_default() { let cap = self.watch.cap; let b = match l { 8 => match self.text(a[k as usize & 7], cap) { Some(b) => b, None => { missing |= 1 << (k & 7); vec![] } }, 9 => continue, l => self.peek(a[k as usize & 7], (a[l as usize & 7] as usize).min(cap)).unwrap_or_default() }; self.keep(b); }
        e[14] = self.watch.data.len() as u64 - e[13];
        self.watch.pending.insert(who, (nr, a, missing)); self.watch.events.push(e);
    }
    #[cold] #[inline(never)]
    pub(crate) fn saw_return(&mut self) {
        let who = self.follow(&self.watch.thread); let Some((nr, a, missing)) = self.watch.pending.remove(&who) else { return };
        let mut e = [0u64; 15]; e[0] = 1; e[1] = self.vtime(); e[2] = self.icount; e[3] = who; e[4] = self.follow(&self.watch.process); e[5] = nr; e[6] = self.x[0]; e[7] = self.x[1]; e[8] = (self.nzcv() >> 29 & 1) as u64; e[9] = missing as u64; e[13] = self.watch.data.len() as u64;
        for (k, l) in self.watch.args.get(&nr).cloned().unwrap_or_default() { if missing >> (k & 7) & 1 == 1 && l == 8 { let b = self.text(a[k as usize & 7], self.watch.cap).unwrap_or_default(); self.keep(b); }
            if l == 9 && (self.x[0] as i64) > 0 { let b = self.peek(a[k as usize & 7], (self.x[0] as usize).min(self.watch.cap)).unwrap_or_default(); self.keep(b); } }
        e[14] = self.watch.data.len() as u64 - e[13]; self.watch.events.push(e);
    }
    /// Where the processor is: the thread, the process, the level, the program counter and the callers, by the frame pointers.
    pub fn sample(&self) -> Vec<u64> {
        let mut v = vec![self.follow(&self.watch.thread), self.follow(&self.watch.process), self.el as u64, self.pc]; let mut fp = self.x[29];
        for _ in 0..64 { if fp == 0 || fp & 7 != 0 { break; } let Some(b) = self.peek(fp, 16) else { break }; let next = u64::from_le_bytes(b[..8].try_into().unwrap()); let lr = u64::from_le_bytes(b[8..].try_into().unwrap()); if lr == 0 { break; } v.push(lr); if next <= fp { break; } fp = next; }
        v
    }
}

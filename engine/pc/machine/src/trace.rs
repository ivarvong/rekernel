// SPDX-License-Identifier: MIT
//! Watching from outside: the calls to DOS and the BIOS with their registers, texts and data, interrupts, faults and ports.
//! Nothing here changes anything that the program could see, so a watched run is the same run.
use crate::cpu::*;

/// kind | vector << 8 | depth << 16, time (2), cs << 16 | ip, then ax | bx << 16, cx | dx << 16, si | di << 16, ds | es << 16, flags | bp << 16,
/// the call's number, where its data begins, how long it is.
pub type Event = [u32; 12];
pub const CALL: u32 = 0; pub const BACK: u32 = 1; pub const FAULT: u32 = 2; pub const IRQ: u32 = 3; pub const IN: u32 = 4; pub const OUT: u32 = 5;
struct Open { v: u8, ax: u32, cs: u16, ip: u32, ss: u16, sp: u32, ds: u16, es: u16, dx: u32, di: u32, si: u32, n: u32 }
pub struct Trace {
    pub on: [bool; 256], pub ports: u8, // 1 reads, 2 writes, 4 interrupts of devices, 8 faults
    pub cap: usize, pub events: Vec<Event>, pub data: Vec<u8>, open: Vec<Open>, count: u32, pub dta: (u16, u32),
}
impl Default for Trace { fn default() -> Trace { Trace { on: [false; 256], ports: 0, cap: 256, events: vec![], data: vec![], open: vec![], count: 0, dta: (0, 0x80) } } }
impl Trace {
    pub fn fault(&mut self, v: u8, t: u64, cs: u16, ip: u16) { if self.ports & 8 != 0 { self.small(FAULT | (v as u32) << 8, t, cs, ip, 0, 0); } }
    pub fn irq(&mut self, v: u8, t: u64, cs: u16, ip: u16) { if self.ports & 4 != 0 { self.small(IRQ | (v as u32) << 8, t, cs, ip, 0, 0); } }
    pub fn port(&mut self, w: bool, p: u16, b: u32, v: u32, t: u64, cs: u16, ip: u16) { self.small(if w { OUT } else { IN }, t, cs, ip, p as u32 | b << 16, v); }
    fn small(&mut self, k: u32, t: u64, cs: u16, ip: u16, a: u32, b: u32) { self.events.push([k | (self.open.len() as u32) << 16, t as u32, (t >> 32) as u32, (cs as u32) << 16 | ip as u32, a, b, 0, 0, 0, 0, 0, 0]); }
    #[inline(always)] pub fn open(&self) -> bool { !self.open.is_empty() }
    pub fn clear(&mut self) { self.events.clear(); self.data.clear(); }
}

impl Cpu {
    /// Up to `n` bytes at seg:off, or to a byte `end`. Reads memory only, never the adapter's, whose latches would notice.
    fn bytes(&self, seg: u16, off: u32, n: usize, end: Option<u8>) -> Vec<u8> {
        let mut v = vec![]; for i in 0..n.min(self.trace.cap.max(80)) as u32 { let a = ((seg as usize) << 4) + (off + i & 0xffff) as usize; if (0xa0000..0xc0000).contains(&a) { break; } let b = self.bus.ram[a & 0xf_ffff]; if Some(b) == end { break; } v.push(b); } v
    }
    fn note(&mut self, kind: u32, v: u8, depth: usize, n: u32, parts: Vec<Vec<u8>>) {
        let lo = |i: usize| self.r[i] & 0xffff; let two = |a: u32, b: u32| a | b << 16; let t = self.time(); let at = self.trace.data.len() as u32;
        let e = [kind | (v as u32) << 8 | (depth as u32) << 16, t as u32, (t >> 32) as u32, (self.s[CS] as u32) << 16 | self.ip & 0xffff, two(lo(AX), lo(BX)), two(lo(CX), lo(DX)), two(lo(SI), lo(DI)), two(self.s[DS] as u32, self.s[ES] as u32), two(self.flags() & 0xffff, lo(BP)), n, at, 0];
        for p in parts { self.trace.data.extend((p.len() as u16).to_le_bytes()); self.trace.data.extend(p); } let mut e = e; e[11] = self.trace.data.len() as u32 - at; self.trace.events.push(e);
    }
    /// An INT instruction whose vector is watched, before it is done.
    pub fn trace_call(&mut self, v: u8) {
        let (ds, es, dx, si, di) = (self.s[DS], self.s[ES], self.r[DX] & 0xffff, self.r[SI] & 0xffff, self.r[DI] & 0xffff); let ah = self.ah() as u8; let name = |c: &Cpu, s: u16, o: u32| c.bytes(s, o, 128, Some(0));
        let parts = match (v, ah) {
            (0x21, 0x39 | 0x3a | 0x3b | 0x3c | 0x3d | 0x41 | 0x43 | 0x4e | 0x5a | 0x5b) => vec![name(self, ds, dx)], (0x21, 0x56) => vec![name(self, ds, dx), name(self, es, di)], (0x21, 0x6c) => vec![name(self, ds, si)],
            (0x21, 0x4b) => { let b = self.r[BX] & 0xffff; let p = self.bytes(es, b, 6, None); let tail = if p.len() == 6 { let (o, s) = (u16::from_le_bytes([p[2], p[3]]), u16::from_le_bytes([p[4], p[5]])); let n = self.bytes(s, o as u32, 1, None).first().copied().unwrap_or(0) as usize; self.bytes(s, o as u32 + 1, n, None) } else { vec![] }; vec![name(self, ds, dx), if self.al() < 2 { tail } else { vec![] }] }
            (0x21, 0x09) => vec![self.bytes(ds, dx, 4096, Some(b'$'))], (0x21, 0x40) => { let n = self.r[CX] as usize & 0xffff; vec![self.bytes(ds, dx, n, None)] }
            (0x21, 0x0f | 0x10 | 0x11..=0x17 | 0x21..=0x24 | 0x27 | 0x28) => vec![self.bytes(ds, dx, 37, None)], (0x21, 0x29) => vec![name(self, ds, si)], (0x21, 0x1a) => { self.trace.dta = (ds, dx); vec![] }
            (0x10, 0x13) => { let n = (self.r[CX] as usize & 0xffff) * if self.al() & 2 != 0 { 2 } else { 1 }; vec![self.bytes(es, self.r[BP] & 0xffff, n, None)] } _ => vec![],
        };
        self.trace.count += 1; let n = self.trace.count; if self.trace.open.len() >= 64 { self.trace.open.remove(0); } let depth = self.trace.open.len(); self.note(CALL, v, depth, n, parts);
        let (cs, ip, ss, sp, ax) = (self.s[CS], self.ip, self.s[SS], self.r[SP] & 0xffff, self.ax()); self.trace.open.push(Open { v, ax, cs, ip, ss, sp, ds, es, dx, di, si, n });
    }
    /// After an IRET or a far return: is this the way back from a call?
    #[cold] #[inline(never)] pub fn trace_return(&mut self) {
        let (cs, ip, ss, sp) = (self.s[CS], self.ip, self.s[SS], self.r[SP] & 0xffff);
        let Some(k) = self.trace.open.iter().rposition(|o| o.cs == cs && o.ip == ip && o.ss == ss && (o.sp == sp || matches!(o.v, 0x25 | 0x26) && o.sp == sp.wrapping_add(2) & 0xffff)) else { return };
        let o = self.trace.open.split_off(k).swap_remove(0); let ok = self.flags() & CF == 0; let n = self.ax() as usize;
        let parts = match (o.v, (o.ax >> 8) as u8) {
            (0x21, 0x3f) if ok => vec![self.bytes(o.ds, o.dx, n, None)], (0x21, 0x47) if ok => vec![self.bytes(o.ds, o.si, 64, Some(0))], (0x21, 0x4e | 0x4f) if ok => { let (s, d) = self.trace.dta; vec![self.bytes(s, d, 43, None)] }
            (0x21, 0x0a) => { let c = self.bytes(o.ds, o.dx + 1, 1, None).first().copied().unwrap_or(0) as usize; vec![self.bytes(o.ds, o.dx + 2, c, None)] } (0x21, 0x5a) if ok => vec![self.bytes(o.ds, o.dx, 128, Some(0))], (0x21, 0x11 | 0x12) if n & 0xff == 0 => { let (s, d) = self.trace.dta; vec![self.bytes(s, d, 40, None)] } _ => vec![],
        }; let _ = (o.es, o.di);
        self.note(BACK, o.v, k, o.n, parts);
    }
}

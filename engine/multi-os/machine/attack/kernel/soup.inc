// SPDX-License-Identifier: MIT
// ---- 6. random programs of floating point and SIMD instructions on NaNs with payloads, at EL0, under a fast timer.
// The seed of the machine picks them (RNDR). Everything that comes out goes into LOG, so that two runs can be compared by memory.
static u64 LOG[4096] PG; static u32 CODE[1024] PG; static u64 qr[64] __attribute__((aligned(16)));
static u64 rnd(void) { u64 v; asm volatile("mrs %0, S3_3_C2_C4_0" : "=r"(v)::"cc"); return v; }
static u64 val(void) { u64 r = rnd(), s = rnd(); static const u64 d[] = { 0x7ff8000000000000ul, 0x7ff0000000000001ul, 0xfff8dead0000beeful, 0xfff4000000000123ul, 0x7ff0000000000000ul, 0, 0x8000000000000000ul, 1, 0x3ff0000000000000ul, 0x0010000000000000ul, 0x7fefffffffffffff }; static const u32 f[] = { 0x7fc00000, 0x7f800001, 0xffc0dead, 0xffa00123, 0x7f800000, 0, 0x80000000, 1, 0x3f800000, 0x00800000, 0x7f7fffff };
    switch (r & 7) { case 0: case 1: return d[s % 11] ^ (s >> 60 == 0 ? s >> 20 & 0xffffffff : 0); case 2: case 3: return (u64)f[s % 11] | (u64)f[(s >> 32) % 11] << 32; case 4: return s; case 5: return (s & 0x800ffffffffffffful) | (0x3f0ul + (r >> 8 & 31)) << 52; case 6: return (s & 0x807fffff807ffffful) | (0x70ul + (r >> 8 & 31)) << 23 | (0x70ul + (r >> 16 & 31)) << 55; default: return (s & 0x7ffffffffffful) | 0x7ff8000000000000ul; } }
void t_soup(u64 rounds) {
    gic_reset(); GD(0x100) = 1u << 27; u64 ticks = 0, undefs = 0, ran = 0, h = 1469598103934665603ul; map(U0 + 0x600000, (u64)CODE, 3, CODE0); map(U0, DATA + 0x8000, 3, RWU); tlbi();
    for (u64 r = 0; r < rounds; r++) {
        for (int i = 0; i < 64; i++) { u64 w = rnd(); u32 op = (u32)w; int pick = w >> 32 & 7;
            CODE[i] = pick < 3 ? (0x1e200000 | (op & 0x00dffc00) | (op & 0x3ff)) : pick < 4 ? (0x1f000000 | (op & 0x00ffffff)) : pick < 6 ? (0x0e200400 | (op & 0x705ffbff)) : (0x0e000000 | (op & 0x71ffffff)); if (pick == 2) CODE[i] = 0x1e200800 | (op & 0x0040f3ff) | (op & 0x1f0000); }
        CODE[64] = 0xd4200000 | 0x77 << 5; clean((u64)CODE); for (int i = 0; i < 64; i++) qr[i] = val(); u64 fc = rnd(), cr = (fc & 3 ? 0 : (fc >> 8 & 31) << 22), sr = fc >> 16 & 1 ? 16 : 0;
        #define P(a, b, o) asm volatile(#a " q" #b ", q" #o ", [%0]" :: "r"(p) : "memory"); p += 4;
        #define ALLQ(a) { u64 *p = qr; P(a,0,1) P(a,2,3) P(a,4,5) P(a,6,7) P(a,8,9) P(a,10,11) P(a,12,13) P(a,14,15) P(a,16,17) P(a,18,19) P(a,20,21) P(a,22,23) P(a,24,25) P(a,26,27) P(a,28,29) P(a,30,31) }
        ALLQ(ldp) msr(fpcr, cr); msr(fpsr, sr); for (int i = 0; i < 31; i++) C.x[i] = val(); C.sp = U0 + 0x100; C.pc = U0 + 0x600000; C.ps = 0x340; msr(cntv_cval_el0, mrs(cntvct_el0) + 20 + (fc >> 32 & 255)); msr(cntv_ctl_el0, 1);
        for (;;) { enter(&C); if (C.vec == 9) { ticks++; u32 a = GC(0xc) & 1023; msr(cntv_cval_el0, mrs(cntvct_el0) + 60 + (fc >> 40 & 127)); if (a < 1020) GC(0x10) = a; C.pc = C.elr; C.ps = C.spsr; continue; } if (C.esr == DONE) break; if (EC(C.esr) == 0) { undefs++; C.pc = C.elr + 4; C.ps = C.spsr; continue; } puts_("soup: unexpected "); hex(C.esr); putc_('\n'); return; }
        msr(cntv_ctl_el0, 0); u64 fs = mrs(fpsr); msr(fpcr, 0); ran += 64; ALLQ(stp) for (int i = 0; i < 64; i++) { h = (h ^ qr[i]) * 0x100000001b3ul; h ^= h >> 29; LOG[(r * 64 + i) & 4095] ^= qr[i] + r; } for (int i = 0; i < 31; i++) h = (h ^ C.x[i]) * 0x100000001b3ul; h = (h ^ fs) * 0x100000001b3ul; }
    puts_("soup: "); dec(ran); puts_(" instructions, "); dec(undefs); puts_(" of them undefined, "); dec(ticks); puts_(" interrupts, hash "); hex(h); putc_('\n');
}

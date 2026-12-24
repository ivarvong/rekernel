// SPDX-License-Identifier: MIT
// What a kernel sees of an arm64 processor: expected answers derived from the Arm architecture (ARMv8.0-A, DDI 0487), not from an emulator.
typedef unsigned long u64; typedef unsigned int u32; typedef unsigned short u16; typedef unsigned char u8; typedef long i64;
#define UART (*(volatile u32*)0x09000000)
#define mrs(r) ({ u64 _v; asm volatile("mrs %0, " #r : "=r"(_v)); _v; })
#define msr(r, v) asm volatile("msr " #r ", %0; isb" :: "r"((u64)(v)))
#define barrier() asm volatile("dsb sy; isb" ::: "memory")
extern volatile u64 select; extern u8 snip_page[], snip_end[];
static void putc_(char c) { UART = c; }
static void puts_(const char *s) { while (*s) putc_(*s++); }
static void hex(u64 v) { puts_("0x"); int s = 60; while (s > 0 && !(v >> s & 15)) s -= 4; for (; s >= 0; s -= 4) putc_("0123456789abcdef"[v >> s & 15]); }
static void dec(u64 v) { char b[24]; int i = 0; do b[i++] = '0' + v % 10; while (v /= 10); while (i) putc_(b[--i]); }
static u32 passed, failed, shown; static const char *sect = ""; static u32 sp0, sf0;
static struct { const char *what; u64 got, want; u32 n; } seen[64]; static u32 nseen;
static void fresh(void);
static void section(const char *s) { for (u32 i = 0; i < nseen; i++) { puts_("WRONG ["); puts_(sect); puts_("] "); puts_(seen[i].what); puts_(": got "); hex(seen[i].got); puts_(", architecture says "); hex(seen[i].want); if (seen[i].n > 1) { puts_(" (first of "); dec(seen[i].n); puts_(")"); } putc_('\n'); } nseen = 0; fresh(); if (*sect) { puts_("== "); puts_(sect); puts_(": "); dec(passed - sp0); puts_(" held, "); dec(failed - sf0); puts_(" wrong\n"); } sect = s; sp0 = passed; sf0 = failed; shown = 0; }
static int is(const char *what, u64 got, u64 want) {
    if (got == want) { passed++; return 1; }
    failed++; for (u32 i = 0; i < nseen; i++) if (seen[i].what == what) { seen[i].n++; return 0; }
    if (nseen < 64) { seen[nseen].what = what; seen[nseen].got = got; seen[nseen].want = want; seen[nseen++].n = 1; } shown++; return 0;
}
static void note(const char *what, u64 v) { puts_("note  ["); puts_(sect); puts_("] "); puts_(what); puts_(" = "); hex(v); putc_('\n'); }

struct ctx { u64 x[31], sp, pc, ps, vec, esr, far, elr, spsr, spin, daif, ksp, el, spsel; } C;
void enter(struct ctx *); extern u8 enter_eret[];
void *memset(void *d, int c, u64 n) { u8 *p = d; while (n--) *p++ = c; return d; }
void *memcpy(void *d, const void *s, u64 n) { u8 *p = d; const u8 *q = s; while (n--) *p++ = *q++; return d; }

// ---- page tables. TTBR0: identity (1 GB blocks) at level 0 entry 0; tests use other entries.
#define PG __attribute__((aligned(4096)))
static u64 pool[160][512] PG; static u32 used; static u64 *root0, *root1;
static u64 *page(void) { if (used >= 160) { puts_("out of tables\n"); for (;;); } u64 *p = pool[used++]; memset(p, 0, 4096); return p; }
#define V 1ul
#define TBL 3ul
#define AF (1ul << 10)
#define SH (3ul << 8)
#define NG (1ul << 11)
#define AP(x) ((u64)(x) << 6)
#define ATTR(x) ((u64)(x) << 2)
#define PXN (1ul << 53)
#define UXN (1ul << 54)
#define CONTIG (1ul << 52)
#define RWK (AF | SH | PXN | UXN)
#define RWU (AF | SH | AP(1) | PXN | UXN)
#define CODE0 (AF | SH | AP(3) | PXN)
static u64 *slot(u64 *root, u64 va, int from, int to) { // the descriptor of `va` at level `to`, making tables
    u64 *t = root; for (int l = from; l < to; l++) { u64 *d = &t[va >> (39 - 9 * l) & 511]; if (!(*d & 1)) *d = (u64)page() | TBL; t = (u64 *)(*d & 0xfffffffff000ul); } return &t[va >> (39 - 9 * to) & 511]; }
static void map(u64 va, u64 pa, int level, u64 at) { *slot(va >> 63 ? root1 : root0, va, 0, level) = pa | at | (level == 3 ? 3 : 1); }
static u32 kept; static void fresh(void) { if (!kept) return; for (int i = 1; i < 512; i++) if (i != 2) root0[i] = 0; memset(root1, 0, 4096); used = kept; asm volatile("dsb ishst; tlbi vmalle1; dsb ish; isb" ::: "memory"); }
static void tlbi(void) { asm volatile("dsb ishst; tlbi vmalle1; dsb ish; isb" ::: "memory"); }
#define U0 0x8000000000ul               // the user half's test area: level 0 entry 1
#define CODEVA 0x10000000000ul          // the snippets for EL0: level 0 entry 2
#define K1 0xffff000000000000ul
#define DATA 0x42000000ul               // physical, 2 MB aligned
#define TCR (16ul | 16ul << 16 | 1ul << 8 | 1ul << 10 | 3ul << 12 | 1ul << 24 | 1ul << 26 | 3ul << 28 | 2ul << 30 | 2ul << 32 | 1ul << 36)
static u64 SCT;
static void mmu(void) {
    root0 = page(); root1 = page(); u64 *l1 = page(); root0[0] = (u64)l1 | TBL;
    l1[0] = 0 | 1 | AF | ATTR(1) | PXN | UXN; u64 *l2 = page(), *l3 = page(); l1[1] = (u64)l2 | TBL; // memory: the program itself read-only, so that WXN leaves it running
    for (u64 i = 0; i < 512; i++) l2[i] = 0x40000000 + (i << 21) | 1 | AF | SH | UXN; l2[1] = (u64)l3 | TBL; for (u64 i = 0; i < 512; i++) { u64 a = 0x40200000 + (i << 12); l3[i] = a | 3 | AF | SH | UXN | (a < (u64)snip_end ? AP(2) : 0); }
    for (u64 a = 0; a < (u64)(snip_end - snip_page); a += 4096) map(CODEVA + a, (u64)snip_page + a, 3, CODE0);
    msr(mair_el1, 0xffull | 0x00ull << 8 | 0x44ull << 16 | 0x04ull << 24); msr(tcr_el1, TCR); msr(ttbr0_el1, root0); msr(ttbr1_el1, root1); tlbi();
    SCT = 0x30d00800ul | 1 | 1 << 2 | 1 << 12 | 1 << 14 | 1 << 15 | 1 << 16 | 1 << 18 | 1 << 26; // M C I DZE UCT nTWI nTWE UCI, no SA, no A
    msr(sctlr_el1, SCT); kept = used;
}

// ---- running a snippet
static u64 ustack[64] __attribute__((aligned(16)));
static void set(u64 x0, u64 x1) { for (int i = 0; i < 31; i++) C.x[i] = 0xa5a50000 + i; C.x[0] = x0; C.x[1] = x1; }
static void go(u8 *sn, int el) { // el 1 runs on SP_EL0 (EL1t), so that the vectors keep their own stack
    C.sp = el ? (u64)(ustack + 32) : U0 + 0x100; C.pc = el ? (u64)sn : CODEVA + (sn - snip_page); C.ps = el ? 0x3c4 : 0x3c0; enter(&C); }
#define X(n) ({ extern u8 sn_##n[]; sn_##n; })
#define EC(e) ((e) >> 26)
#define DONE 0xf2000077ul
#define ESR(ec, iss) ((u64)(ec) << 26 | 1ul << 25 | (iss))
static int ok_(void) { return C.esr == DONE; }

// ---- 1. translation
static void t_blocks(void) {
    section("translation: pages, blocks, sizes");
    for (int half = 0; half < 2; half++) {
        u64 b = half ? K1 : U0; u64 *p = (u64 *)DATA; for (int i = 0; i < 0x400000 / 8; i += 512 / 8) p[i] = 0x1111000000000000ul + i;
        map(b + 0x40000000, 0x40000000, 1, RWK); map(b + 0x80000000, DATA, 2, RWK); map(b + 0x80200000, DATA + 0x200000, 2, RWK);
        for (int i = 0; i < 32; i++) map(b + 0x80400000 + i * 4096, DATA + (31 - i) * 4096, 3, RWK);
        for (int i = 0; i < 16; i++) map(b + 0x80420000 + i * 4096, DATA + 0x10000 + i * 4096, 3, RWK | CONTIG);
        for (int i = 0; i < 16; i++) map(b + 0xc0000000 + i * 0x200000ul, DATA + (i & 1) * 0x200000ul, 2, RWK); tlbi();
        for (u64 o = 0; o < 0x400000; o += 0x11200) { is("2 MB block", *(volatile u64 *)(b + 0x80000000 + o), *(u64 *)(DATA + o)); is("1 GB block", *(volatile u64 *)(b + 0x40000000 + DATA - 0x40000000 + o), *(u64 *)(DATA + o)); is("2 MB blocks in a row", *(volatile u64 *)(b + 0xc0800000 + o), *(u64 *)(DATA + o)); }
        for (int i = 0; i < 32; i++) for (int o = 0; o < 4096; o += 512) is("4 KB page", *(volatile u64 *)(b + 0x80400000 + i * 4096 + o), *(u64 *)(DATA + (31 - i) * 4096 + o));
        for (int i = 0; i < 16; i++) is("contiguous page", *(volatile u64 *)(b + 0x80420000 + i * 4096 + 512), *(u64 *)(DATA + 0x10000 + i * 4096 + 512));
        *(volatile u64 *)(b + 0x80400ff8) = 77; is("write by a page, read by the block", *(volatile u64 *)(b + 0x80000000 + 31 * 4096 + 0xff8), 77);
        *(volatile u64 *)(b + 0x80401ffc) = 0x1122334455667788ul; is("write across two pages, low half", *(volatile u32 *)(DATA + 30 * 4096 + 0xffc), 0x55667788); is("and the high half", *(volatile u32 *)(DATA + 29 * 4096), 0x11223344);
    }
    // sizes of the address space, in the upper half
    static u64 small[1024] PG;
    for (int tsz = 16; tsz <= 39; tsz++) {
        int vb = 64 - tsz, start = 4 - (vb - 4) / 9; int top = 39 - 9 * start; u64 entries = 1ul << (vb - top); u64 size = entries * 8 < 64 ? 64 : entries * 8;
        for (int at = 0; at < 2; at++) { // the first table at the start of a page, and where a table smaller than a page may lie
            if (at && size >= 4096) continue;
            memset(small, 0, 8192); used = kept + 40; u64 *t = small + (at ? size / 8 : 0); u64 lim = -(1ul << vb);
            for (int w = 0; w < 2; w++) { u64 va = w ? -4096ul : lim; u64 *q = t; for (int l = start; l < 3; l++) { u64 *d = &q[va >> (39 - 9 * l) & (l == start ? entries - 1 : 511)]; if (!*d) *d = (u64)page() | TBL; q = (u64 *)(*d & ~4095ul); } q[va >> 12 & (start == 3 ? entries - 1 : 511)] = (DATA + w * 4096) | 3 | RWK; }
            *(u64 *)DATA = 0xd0; *(u64 *)(DATA + 4096) = 0xd1;
            msr(tcr_el1, (TCR & ~(63ul << 16)) | (u64)tsz << 16); msr(ttbr1_el1, t); tlbi();
            set(lim, 0); go(X(ldrx), 1); if (!is(at ? "T1SZ, lowest page, table inside a page" : "T1SZ, lowest page", ok_() ? C.x[1] : C.esr, 0xd0)) note("T1SZ", tsz);
            set(-4096ul, 0); go(X(ldrx), 1); if (!is(at ? "T1SZ, highest page, table inside a page" : "T1SZ, highest page", ok_() ? C.x[1] : C.esr, 0xd1)) note("T1SZ", tsz);
            set(lim - 8, 0); go(X(ldrx), 1); if (tsz > 16) is("just below the space: translation fault, level 0", C.esr, ESR(0x25, 4));
        }
    }
    msr(tcr_el1, TCR | 1ul << 23); msr(ttbr1_el1, root1); tlbi(); set(K1 + 0x80000000, 0); go(X(ldrx), 1); is("EPD1: translation fault, level 0", C.esr, ESR(0x25, 4));
    msr(tcr_el1, TCR); tlbi();
    set(0x0100000000000000ul | U0, 0); go(X(ldrx), 1); is("address between the halves", C.esr, ESR(0x25, 4)); is("its FAR", C.far, 0x0100000000000000ul | U0);
}
static void t_tbi(void) {
    section("translation: tagged addresses");
    map(U0, DATA, 3, RWU); map(K1, DATA + 4096, 3, RWK); *(u64 *)DATA = 0x70; *(u64 *)(DATA + 4096) = 0x71; msr(tcr_el1, TCR | 3ul << 37); tlbi();
    set(U0 | 0xab00000000000000ul, 0); go(X(ldrx), 0); is("TBI0 load at EL0", ok_() ? C.x[1] : C.esr, 0x70);
    set(U0 | 0x7f00000000000000ul, 5); go(X(strx), 0); is("TBI0 store at EL0", *(volatile u64 *)DATA, 5);
    set((K1 & ~(255ul << 56)) | 0x1200000000000000ul, 0); go(X(ldrx), 1); is("TBI1 load", ok_() ? C.x[1] : C.esr, 0x71);
    set((CODEVA + (X(adr2) - snip_page)) | 0x5500000000000000ul, 0); go(X(br), 0); is("BR to a tagged address: the PC has no tag", C.x[1], CODEVA + (X(adr2) - snip_page)); is("ELR has no tag either", C.elr >> 56, 0);
    map(U0, DATA + 0x2000, 3, RWU); *(u64 *)(DATA + 0x2000) = 0x72; asm volatile("dsb ish; tlbi vae1, %0; dsb ish; isb" :: "r"(U0 >> 12));
    set(U0 | 0xab00000000000000ul, 0); go(X(ldrx), 0); is("TLBI by address, then the tagged address", C.x[1], 0x72);
    { static u64 other[512] PG; u64 va = 3ul << 39, *mine = root0; memcpy(other, root0, 4096); other[3] = 0; map(va, DATA, 3, RWK | NG); root0 = other; map(va, DATA + 0x2000, 3, RWK | NG); root0 = mine; *(u64 *)DATA = 0xa; *(u64 *)(DATA + 0x2000) = 0xb; tlbi(); // two processes, one address
      for (int t = 0; t < 2; t++) { u64 g = va | (t ? 0x80ul : 0x40ul) << 56; msr(ttbr0_el1, (u64)root0 | 7ul << 48); is("process 7 by a tagged pointer", *(volatile u64 *)g, 0xa); msr(ttbr0_el1, (u64)other | 8ul << 48); is(t ? "process 8 at the same address, top byte 0x80" : "process 8 at the same address, top byte 0x40", *(volatile u64 *)g, 0xb); } msr(ttbr0_el1, root0); }
    msr(tcr_el1, TCR); tlbi(); set(U0 | 0xab00000000000000ul, 0); go(X(ldrx), 0); is("no TBI: fault", C.esr, ESR(0x24, 4));
}
static void t_faultlevels(void) {
    section("translation: fault levels and codes");
    u64 b = U0 + 0x4000000000ul; u64 *l0 = slot(root0, b, 0, 0); // entry 1 of level 0 shared; own level 1 entry
    (void)l0; u64 va = U0 + 0x5000000000ul; u64 *d[4]; d[0] = &root0[5]; u64 v0 = 5ul << 39; d[1] = slot(root0, v0, 0, 1); d[2] = slot(root0, v0, 0, 2); d[3] = slot(root0, v0, 0, 3); (void)va;
    u64 good[4] = { *d[0], *d[1], *d[2], DATA | 3 | RWU };
    #define PUT for (int k = 0; k < 4; k++) *d[k] = good[k];
    #define TRY(what, e, want) { tlbi(); set(v0, 0); go(X(ldrx), e); is(what, C.esr, ESR(0x24 + (e), want)); is("FAR", C.far, v0); is("x1 is untouched", C.x[1], 0); }
    for (int e = 0; e < 2; e++) {
        PUT; tlbi(); set(v0, 0); go(X(ldrx), e); is("all levels good", ok_(), 1);
        for (int l = 0; l < 4; l++) { PUT; *d[l] = 0; TRY("translation fault", e, 4 + l); PUT; *d[l] &= ~1ul; TRY("descriptor with bit 0 clear", e, 4 + l); }
        PUT; *d[0] = DATA | 1 | RWU; TRY("a block at level 0", e, 4); PUT; *d[3] = DATA | 1 | RWU; TRY("a block at level 3", e, 7);
        PUT; *d[1] = 0x40000000 | 1 | (RWU & ~AF); TRY("access flag, level 1", e, 9); PUT; *d[2] = DATA | 1 | (RWU & ~AF); TRY("access flag, level 2", e, 10); PUT; *d[3] &= ~AF; TRY("access flag, level 3", e, 11);
        PUT; if (e == 0) { *d[1] = 0x40000000 | 1 | RWK; TRY("permission, level 1", e, 13); PUT; *d[2] = DATA | 1 | RWK; TRY("permission, level 2", e, 14); PUT; *d[3] = DATA | 3 | RWK; TRY("permission, level 3", e, 15); }
        PUT; *d[3] = DATA | 3 | (RWK & ~AF); TRY("access flag before permission", e, 11);
        PUT; *d[3] = (1ul << 44) | DATA | 3 | RWU; TRY("output address beyond TCR.IPS (40 bits): address size fault", e, 3);
        PUT; *d[2] = (1ul << 44) | 0x42000000 | 3; TRY("table address beyond TCR.IPS: address size fault", e, 2);
        // stores and fetches
        PUT; *d[3] = DATA | 3 | RWU | AP(2); tlbi(); set(v0, 9); go(X(strx), e); is("write to a read-only page", C.esr, ESR(0x24 + e, 0x40 | 15)); is("FAR", C.far, v0);
        PUT; *d[3] = 0; tlbi(); set(v0, 9); go(X(strx), e); is("write to nothing", C.esr, ESR(0x24 + e, 0x40 | 7));
        set(v0 + 8, 9); go(X(br), e); is("fetch from nothing", C.esr, ESR(0x20 + e, 7)); is("FAR of a fetch", C.far, v0 + 8); is("ELR of a fetch", C.elr, v0 + 8);
        PUT; tlbi(); set(v0 + 8, 9); go(X(br), e); is("fetch from a page that never executes", C.esr, ESR(0x20 + e, 15));
        set(v0 + 2, 9); go(X(br), e); is("fetch from an odd address", C.esr, ESR(0x22, 0)); is("FAR", C.far, v0 + 2); is("ELR", C.elr, v0 + 2);
    }
    PUT; tlbi();
}
static int canr, canw, canx;
static void perms(int ap, int uxn, int pxn, int apt, int uxnt, int pxnt, int wxn, int el) { // the architecture's rule
    int ro = ap >> 1 | apt >> 1, e0 = (ap & 1) & !(apt & 1); uxn |= uxnt; pxn |= pxnt; int r0 = e0, w0 = e0 && !ro, w1 = !ro;
    if (el == 0) { canr = r0; canw = w0; canx = !uxn && !(wxn && w0); } // no read permission doesn't take execution away: execute-only
    else { canr = 1; canw = w1; canx = !pxn && !w0 && !(wxn && w1); }
}
static void t_perms(void) {
    section("permissions: AP, UXN, PXN, table bits, WXN"); u64 va = 6ul << 39; u64 *d[4]; for (int l = 0; l < 4; l++) d[l] = slot(root0, va, 0, l);
    u64 base[3] = { *d[0], *d[1], *d[2] }; *(u32 *)DATA = 0xd4200000 | 0x77 << 5; // brk #0x77
    u32 wrong_x0 = 0, wrong_wxn = 0, other = 0;
    for (int wxn = 0; wxn < 2; wxn++) { msr(sctlr_el1, SCT | (u64)wxn << 19);
        for (int lvl = 0; lvl < 3; lvl++) for (int tb = 0; tb < 16; tb++) for (int leaf = 0; leaf < 16; leaf++) {
            for (int l = 0; l < 3; l++) *d[l] = base[l]; *d[lvl] |= (u64)tb << 59; *d[3] = DATA | 3 | AF | SH | AP(leaf & 3) | (leaf & 4 ? PXN : 0) | (leaf & 8 ? UXN : 0); tlbi();
            for (int el = 0; el < 2; el++) {
                perms(leaf & 3, leaf >> 3, leaf >> 2 & 1, tb >> 2, tb >> 1 & 1, tb & 1, wxn, el); int r = canr, w = canw, x = canx, e0r, e0w; perms(leaf & 3, leaf >> 3, leaf >> 2 & 1, tb >> 2, tb >> 1 & 1, tb & 1, wxn, 0); e0r = canr; e0w = canw;
                set(va + 8, 0); go(X(ldrx), el); is("read", C.esr, r ? DONE : ESR(0x24 + el, 15)); set(va + 8, 0); go(X(strx), el); is("write", C.esr, w ? DONE : ESR(0x24 + el, 0x4f));
                set(va, 0); go(X(br), el); u64 want = x ? DONE : ESR(0x20 + el, 15);
                if (C.esr == want) passed++; else { failed++; if (wxn && C.esr == DONE) wrong_wxn++; else if (!el && x && !e0r) wrong_x0++; else other++; }
                if (el) { set(va + 8, 0); go(X(ldtr), 1); is("LDTR", C.esr, e0r ? DONE : ESR(0x25, 15)); set(va + 8, 0); go(X(sttr), 1); is("STTR", C.esr, e0w ? DONE : ESR(0x25, 0x4f)); }
            } } }
    if (wrong_x0) { puts_("WRONG [permissions] EL0 may not execute a page that it may not read (execute-only, AP[1]=0 UXN=0), in "); dec(wrong_x0); puts_(" combinations\n"); }
    if (wrong_wxn) { puts_("WRONG [permissions] SCTLR_EL1.WXN has no effect: writable pages execute, in "); dec(wrong_wxn); puts_(" combinations\n"); }
    if (other) { puts_("WRONG [permissions] other execute permissions, "); dec(other); puts_("\n"); }
    msr(sctlr_el1, SCT); tlbi();
}
static void t_tlbi(void) {
    section("TLB maintenance"); *(u64 *)DATA = 0xa; *(u64 *)(DATA + 4096) = 0xb; for (u64 o = 0; o < 0x200000; o += 4096) { *(u64 *)(DATA + 0x200000 + o + 8) = 0xa; *(u64 *)(DATA + 0x400000 + o + 8) = 0xb; }
    #define OP(name, what, arg) if (k == n++) { nm = name; asm volatile("dsb ish; tlbi " what "; dsb ish; isb" :: "r"(arg) : "memory"); }
    #define OPA(name, what) if (k == n++) { nm = name; asm volatile("dsb ish; tlbi " what "; dsb ish; isb" ::: "memory"); }
    #define ALL(va) const char *nm = 0; int n = 0; u64 pn = (va) >> 12 & 0xffffffffffful; u64 as = 5ul << 48; \
        OPA("VMALLE1", "vmalle1") OPA("VMALLE1IS", "vmalle1is") OP("VAE1", "vae1, %0", pn | as) OP("VAE1IS", "vae1is, %0", pn | as) OP("ASIDE1", "aside1, %0", as) OP("ASIDE1IS", "aside1is, %0", as) \
        OP("VAAE1", "vaae1, %0", pn) OP("VAAE1IS", "vaae1is, %0", pn) OP("VALE1", "vale1, %0", pn | as) OP("VALE1IS", "vale1is, %0", pn | as) OP("VAALE1", "vaale1, %0", pn) OP("VAALE1IS", "vaale1is, %0", pn)
    msr(ttbr0_el1, (u64)root0 | 5ul << 48);
    for (int half = 0; half < 2; half++) for (int ng = 0; ng < 2; ng++) for (int k = 0; k < 12; k++) {
        u64 at = RWK | (ng ? NG : 0), b = half ? K1 : U0; if (!ng && (k == 4 || k == 5)) continue; // ASIDE1 needn't touch global entries
        { u64 va = b + 0x100000000ul + 0x3000; map(va, DATA, 3, at); tlbi(); volatile u64 *p = (u64 *)va; u64 a = *p; *p = a; map(va, DATA + 4096, 3, at); ALL(va) if (!is(nm, *p, 0xb)) puts_("   ^ a page\n"); *p = 0xc; is("a store goes there too", *(volatile u64 *)(DATA + 4096), 0xc); *(volatile u64 *)(DATA + 4096) = 0xb; }
        { u64 va = b + 0x140000000ul; map(va, DATA + 0x200000, 2, at); tlbi(); for (u64 o = 8; o < 0x200000; o += 4096) (void)*(volatile u64 *)(va + o);
          map(va, 0, 2, 0); *slot(half ? root1 : root0, va, 0, 2) = 0; asm volatile("dsb ish"); // break
          u64 at2 = va + 0x5000; { ALL(at2) (void)nm; } map(va, DATA + 0x400000, 2, at); barrier(); u32 stale = 0; for (u64 o = 8; o < 0x200000; o += 4096) stale += *(volatile u64 *)(va + o) != 0xb;
          { ALL(at2) if (!is("4 KB pieces of a 2 MB block that still show the old memory after TLBI by one address in the block", stale, 0)) { puts_("   ^ TLBI "); puts_(nm); puts_(half ? ", upper half" : ", lower half"); puts_(ng ? ", nG\n" : "\n"); } } tlbi(); }
        { u64 va = b + 0x180000000ul; u64 *d = slot(half ? root1 : root0, va, 0, 1); *d = 0x40000000 | 1 | at; tlbi(); u64 w = va + DATA - 0x40000000; (void)*(volatile u64 *)w; (void)*(volatile u64 *)(w + 0x200008); *d = 0; asm volatile("dsb ish"); { ALL(w) (void)nm; }
          set(w + 0x200008, 0); go(X(ldrx), 1); is("1 GB block gone after TLBI by another address in it", C.esr, ESR(0x25, 5)); tlbi(); }
    }
    // two address spaces with the same address
    static u64 other[512] PG; memcpy(other, root0, 4096); other[3] = 0; u64 va = 3ul << 39; map(va, DATA, 3, RWK | NG); u64 *save = root0; root0 = other; map(va, DATA + 4096, 3, RWK | NG); root0 = save; tlbi();
    for (int i = 0; i < 6; i++) { msr(ttbr0_el1, (u64)root0 | 7ul << 48); is("ASID 7", *(volatile u64 *)va, 0xa); msr(ttbr0_el1, (u64)other | 8ul << 48); is("ASID 8", *(volatile u64 *)va, 0xb); }
    msr(ttbr0_el1, root0); tlbi();
}
static void t_at(void) {
    section("AT and PAR_EL1"); u64 va = U0 + 0x200000; map(va, DATA + 0x3000, 3, RWU | AP(2)); map(va + 4096, DATA + 0x4000, 3, RWK); map(va + 8192, 0, 3, 0); *slot(root0, va + 8192, 0, 3) = 0; map(U0 + 0x7000000000, DATA, 2, RWU | ATTR(1)); tlbi();
    #define ATT(op, v) ({ asm volatile("at " op ", %0; isb" :: "r"(v)); mrs(par_el1); })
    #define PA(p) ((p) & 0xfffffffff001ul)
    is("S1E1R", PA(ATT("s1e1r", va + 0x123)), DATA + 0x3000); is("S1E0R", PA(ATT("s1e0r", va + 0x123)), DATA + 0x3000); is("S1E1W on read-only", ATT("s1e1w", va) & 0x7f, 1 | 15 << 1); is("S1E0W on read-only", ATT("s1e0w", va) & 0x7f, 1 | 15 << 1);
    is("S1E0R on the kernel's page", ATT("s1e0r", va + 4096) & 0x7f, 1 | 15 << 1); is("S1E1W on the kernel's page", PA(ATT("s1e1w", va + 4096)), DATA + 0x4000); is("S1E1R on nothing", ATT("s1e1r", va + 8192) & 0x7f, 1 | 7 << 1);
    is("a block", PA(ATT("s1e1r", U0 + 0x7000000000 + 0x12345)), DATA + 0x12000); is("PAR.ATTR of write-back memory", ATT("s1e1r", va) >> 56, 0xff); is("PAR.SH of inner shareable memory", ATT("s1e1r", va) >> 7 & 3, 3);
    is("PAR.ATTR of device memory", ATT("s1e1r", U0 + 0x7000000000) >> 56, 0); is("PAR bit 11 is one", ATT("s1e1r", va) >> 11 & 1, 1);
}
static void t_claims(void) {
    section("what the ID registers claim"); u64 m = mrs(id_aa64mmfr0_el1), d = mrs(id_aa64dfr0_el1); note("ID_AA64MMFR0_EL1", m); note("ID_AA64DFR0_EL1", d); note("ID_AA64PFR0_EL1", mrs(id_aa64pfr0_el1)); note("ID_AA64ISAR0_EL1", mrs(id_aa64isar0_el1)); note("MIDR_EL1", mrs(midr_el1)); note("CTR_EL0", mrs(ctr_el0));
    if ((m >> 24 & 15) == 0) { // 64 KB granule: 42 bits, level 2 has 8192 entries, level 3 too
        static u64 l2[8192] __attribute__((aligned(65536))), l3[8192] __attribute__((aligned(65536))); memset(l2, 0, 65536); memset(l3, 0, 65536); u64 va = -(1ul << 42);
        l2[0] = (u64)l3 | 3; l3[1] = DATA | 3 | RWK; l2[1] = 0x40000000 | 1 | RWK; *(u64 *)(DATA + 0xf008) = 0x64; *(u64 *)(DATA + 0x20) = 0x65; msr(tcr_el1, (TCR & ~(63ul << 16 | 3ul << 30)) | 22ul << 16 | 3ul << 30); msr(ttbr1_el1, l2); tlbi();
        set(va + 0x1f008, 0); go(X(ldrx), 1); is("64 KB granule (TGran64 = 0 says it is there): a page", ok_() ? C.x[1] : C.esr, 0x64); set(va + 0x20000000 + DATA - 0x40000000 + 0x20, 0); go(X(ldrx), 1); is("64 KB granule: a 512 MB block", ok_() ? C.x[1] : C.esr, 0x65);
        msr(tcr_el1, TCR); msr(ttbr1_el1, root1); tlbi();
    } else note("no 64 KB granule claimed", 0);
    if ((m >> 20 & 15) != 0) note("a 16 KB granule is claimed: not tested", m >> 20 & 15);
    if ((m >> 8 & 15) == 1) { map(U0, DATA, 3, RWU); tlbi(); *(u64 *)DATA = 0x0102030405060708ul; msr(sctlr_el1, SCT | 1 << 24); set(U0, 0); go(X(ldrx), 0); msr(sctlr_el1, SCT); is("BigEnd = 1 says that SCTLR.E0E works: a big-endian load at EL0", C.x[1], 0x0807060504030201ul); }
}

// ---- 2. faults
static void t_mid(void) {
    section("faults in the middle of an access"); u64 va = U0 + 0x400000; map(va, DATA, 3, RWU); map(va + 4096, DATA + 4096, 3, RWU); u64 *d = slot(root0, va + 4096, 0, 3); *d = 0; tlbi(); u64 end = va + 4096;
    struct { const char *n; u8 *s; int size, w; } t[] = { { "ldr x", X(ldrx_post), 8, 0 }, { "str x", X(strx_post), 8, 1 }, { "ldp x", X(ldpx), 16, 0 }, { "ldp w", X(ldpw), 8, 0 }, { "ldpsw", X(ldpsw), 8, 0 }, { "stp x", X(stpx), 16, 1 }, { "ldp q", X(ldpq), 32, 0 }, { "stp q", X(stpq), 32, 1 }, { "ldr q", X(ldrq), 16, 0 }, { "str q", X(strq), 16, 1 }, { "ld1 x4", X(ld1x4), 64, 0 }, { "st1 x4", X(st1x4), 64, 1 }, { "ld4", X(ld4), 64, 0 }, { "st4", X(st4), 64, 1 }, { "ld1 lane", X(ld1lane), 8, 0 } };
    u32 vecs = 0; static u64 q[8] __attribute__((aligned(16))), q2[8] __attribute__((aligned(16)));
    for (u32 k = 0; k < sizeof t / sizeof *t; k++) for (int e = 0; e < 2; e++) for (int ro = 0; ro < 2; ro++) for (int o = 1; o < t[k].size; o++) {
        if (ro && !t[k].w) continue; *d = ro ? (DATA + 4096) | 3 | RWU | AP(2) : 0; tlbi(); if (ro) *(u64 *)(DATA + 4096) = 0x5555;
        for (int i = 0; i < 8; i++) q[i] = 0x7777000000000000ul + i; asm volatile("ldp q1, q2, [%0]; ldp q3, q4, [%0, #32]" :: "r"(q)); u64 a = end - o; set(a, 0x11); u64 x2 = C.x[2]; go(t[k].s, e);
        asm volatile("stp q1, q2, [%0]; stp q3, q4, [%0, #32]" :: "r"(q2) : "memory"); int same = 1; for (int i = 0; i < 8; i++) same &= q[i] == q2[i];
        u32 b = shown; is("ESR", C.esr, ESR(0x24 + e, (t[k].w << 6) | (ro ? 15 : 7))); is("base register unchanged", C.x[0], a); is("x1 unchanged", C.x[1], 0x11); is("x2 unchanged", C.x[2], x2); vecs += !same; is("ELR is the instruction", C.elr, C.pc);
        is("FAR is in the page that faults", C.far >> 12, end >> 12); is("FAR is its first byte that is touched", C.far, end); if (shown != b) { puts_("   next: "); puts_(t[k].n); puts_(", bytes in the good page: "); dec(o); puts_(e ? ", EL1\n" : ", EL0\n"); }
        if (ro) is("nothing written to the read-only page", *(volatile u64 *)(DATA + 4096), 0x5555); }
    note("times that a faulting load left part of it in a vector register (allowed)", vecs);
    // both pages bad: the first one is reported
    *slot(root0, va, 0, 3) = 0; *d = 0; tlbi(); set(end - 4, 1); go(X(strx), 1); is("both pages bad, store: FAR", C.far, end - 4); set(end - 8, 1); go(X(stpx), 1); is("both pages bad, stp: FAR", C.far, end - 8); set(end - 8, 1); go(X(strq), 1); is("both pages bad, str q: FAR", C.far, end - 8); set(end - 4, 1); go(X(ldrx), 1); is("both pages bad, load: FAR", C.far, end - 4);
    map(va, DATA, 3, RWU); map(va + 4096, DATA + 4096, 3, RWU); tlbi();
}
#define SYS(op0, op1, crn, crm, op2, rt, rd) ((u64)(op0) << 20 | (op2) << 17 | (op1) << 14 | (crn) << 10 | (rt) << 5 | (crm) << 1 | (rd))
static void t_traps(void) {
    section("alignment, undefined, traps from EL0"); u64 va = U0 + 0x400000; map(U0, DATA + 0x8000, 3, RWU); map(va, DATA, 3, RWU); map(va + 4096, DATA + 4096, 3, RWU); map(va + 8192, DATA, 3, RWU | ATTR(1)); map(va + 12288, DATA, 3, RWU | AP(2)); map(va + 16384, DATA, 3, RWK); *slot(root0, va + 20480, 0, 3) = 0; tlbi(); u64 none = va + 20480;
    for (int e = 0; e < 2; e++) {
        int D = 0x24 + e;
        set(va, 0); go(X(udf), e); is("udf", C.esr, ESR(0, 0)); is("ELR", C.elr, C.pc); go(X(svc), e); is("svc", C.esr, ESR(0x15, 0x1234)); is("ELR after svc", C.elr, C.pc + 4); go(X(brk), e); is("brk", C.esr, ESR(0x3c, 0x4321)); is("ELR at brk", C.elr, C.pc);
        set(va + 4, 0); go(X(ldxr), e); is("LDXR unaligned", C.esr, ESR(D, 0x21)); is("FAR", C.far, va + 4); go(X(ldar), e); is("LDAR unaligned", C.esr, ESR(D, 0x21)); go(X(stlr), e); is("STLR unaligned: WnR is 1", C.esr, ESR(D, 0x61));
        set(va + 8192 + 1, 0); go(X(ldrx), e); is("unaligned load from device memory", C.esr, ESR(D, 0x21)); go(X(strx), e); is("unaligned store to device memory", C.esr, ESR(D, 0x61)); set(va + 8192, 0); go(X(zva), e); is("DC ZVA to device memory", C.esr, ESR(D, 0x61));
        set(va + 1, 0); go(X(ldrx), e); is("unaligned load from normal memory is fine", C.esr, DONE); msr(sctlr_el1, SCT | 2); go(X(ldrx), e); is("SCTLR.A: unaligned load", C.esr, ESR(D, 0x21)); go(X(strx), e); is("SCTLR.A: unaligned store", C.esr, ESR(D, 0x61)); msr(sctlr_el1, SCT);
        msr(sctlr_el1, SCT | (e ? 1 << 3 : 1 << 4)); go(X(ldrsp_misal), e); is("SCTLR.SA/SA0: load by an SP that isn't a multiple of 16", C.esr, ESR(0x26, 0)); msr(sctlr_el1, SCT);
        set(va + 4096 + 0x43, 0); memset((void *)(DATA + 4096), 0xee, 256); go(X(zva), e); is("DC ZVA", C.esr, DONE); is("before", *(volatile u64 *)(DATA + 4096 + 0x38), 0xeeeeeeeeeeeeeeeeul); is("inside", *(volatile u64 *)(DATA + 4096 + 0x40) | *(volatile u64 *)(DATA + 4096 + 0x78), 0); is("after", *(volatile u64 *)(DATA + 4096 + 0x80), 0xeeeeeeeeeeeeeeeeul);
        set(va + 12288 + 0x43, 0); go(X(zva), e); is("DC ZVA to a read-only page", C.esr, ESR(D, 0x4f)); is("its FAR is the operand", C.far, va + 12288 + 0x43);
        set(none, 0); go(X(cvau), e); is("DC CVAU on nothing: a fault with CM and WnR", C.esr, ESR(D, 0x147)); set(none, 0); go(X(civac), e); is("DC CIVAC on nothing: a fault with CM and WnR", C.esr, ESR(D, 0x147)); set(va, 0); go(X(cvau), e); is("DC CVAU on a page", C.esr, DONE); go(X(ivau), e); is("IC IVAU on a page", C.esr, DONE);
        set(va, 0); go(X(dcgva), e); is("an unallocated DC (DC GVA)", C.esr, ESR(0, 0)); go(X(sysl), e); if (e == 0) is("SYSL is undefined here", EC(C.esr) == 0 || EC(C.esr) == 0x18, 1);
        set(va, 0); go(X(ldrsp), e); is("ldr by sp", C.esr, DONE);
    }
    set(va, 0); go(X(spsel_undef), 1); is("MRS SP_EL0 with SPSel = 0", C.esr, ESR(0, 0)); go(X(tpidrro_w), 0); is("MSR TPIDRRO_EL0 at EL0", C.esr, ESR(0, 0));
    go(X(hvc), 0); is("hvc at EL0", C.esr, ESR(0, 0)); go(X(smc), 0); is("smc at EL0", C.esr, ESR(0, 0)); go(X(eret), 0); is("eret at EL0", C.esr, ESR(0, 0)); go(X(midr), 0); is("MIDR_EL1 at EL0", C.esr, ESR(0, 0));
    go(X(ctr), 0); is("CTR_EL0 with UCT", C.esr, DONE); msr(sctlr_el1, SCT & ~(1ul << 15)); go(X(ctr), 0); is("CTR_EL0 with UCT = 0", C.esr, ESR(0x18, SYS(3, 3, 0, 0, 1, 1, 1))); msr(sctlr_el1, SCT);
    set(va, 0); msr(sctlr_el1, SCT & ~(1ul << 26)); go(X(cvau), 0); is("DC CVAU with UCI = 0", C.esr, ESR(0x18, SYS(1, 3, 7, 11, 1, 0, 0))); go(X(ivau), 0); is("IC IVAU with UCI = 0", C.esr, ESR(0x18, SYS(1, 3, 7, 5, 1, 0, 0)));
    msr(sctlr_el1, SCT & ~(1ul << 14)); go(X(zva), 0); is("DC ZVA with DZE = 0", C.esr, ESR(0x18, SYS(1, 3, 7, 4, 1, 0, 0))); go(X(dczid), 0); is("DCZID.DZP with DZE = 0", C.x[1] >> 4 & 1, 1); msr(sctlr_el1, SCT); go(X(dczid), 0); is("DCZID", C.x[1], 4);
    msr(sctlr_el1, SCT & ~(1ul << 16)); go(X(wfi), 0); is("WFI with nTWI = 0", C.esr, ESR(0x01, 1 << 24 | 0xe << 20)); msr(sctlr_el1, SCT);
    go(X(daif), 0); is("MRS DAIF at EL0", C.esr, ESR(0x18, SYS(3, 3, 4, 2, 1, 1, 1))); go(X(daifset), 0); is("MSR DAIFSet at EL0", C.esr, ESR(0x18, SYS(0, 3, 4, 2, 6, 31, 0))); msr(sctlr_el1, SCT | 1 << 9); go(X(daif), 0); is("MRS DAIF with UMA", ok_() ? C.x[1] : C.esr, 0x3c0); msr(sctlr_el1, SCT);
    msr(cntkctl_el1, 0); go(X(cntvct), 0); is("CNTVCT with EL0VCTEN = 0", C.esr, ESR(0x18, SYS(3, 3, 14, 0, 2, 1, 1))); go(X(cntpct), 0); is("CNTPCT with EL0PCTEN = 0", C.esr, ESR(0x18, SYS(3, 3, 14, 0, 1, 1, 1))); go(X(cntfrq), 0); is("CNTFRQ with both 0", C.esr, ESR(0x18, SYS(3, 3, 14, 0, 0, 1, 1))); go(X(cntvctl), 0); is("CNTV_CTL with EL0VTEN = 0", C.esr, ESR(0x18, SYS(3, 3, 14, 3, 1, 1, 1)));
    msr(cntkctl_el1, 0x303); go(X(cntvct), 0); is("CNTVCT allowed", C.esr, DONE); go(X(cntpct), 0); is("CNTPCT allowed", C.esr, DONE); go(X(cntfrq), 0); is("CNTFRQ allowed", C.esr, DONE); go(X(cntvctl), 0); is("CNTV_CTL allowed", C.esr, DONE); go(X(cntpctl), 0); is("CNTP_CTL allowed", C.esr, DONE);
    for (int f = 0; f < 4; f++) for (int e = 0; e < 2; e++) { u64 want = f == 3 || (f == 1 && e) ? DONE : ESR(7, 1 << 24 | 0xe << 20); u8 *s[5] = { X(fadd), X(mrsfpcr), X(msrfpcr), X(mrsfpsr), X(ldpq) }; const char *n[5] = { "FPEN and fadd", "FPEN and MRS FPCR", "FPEN and MSR FPCR", "FPEN and MRS FPSR", "FPEN and ldp q" };
        for (int k = 0; k < 5; k++) { set(va, 0); msr(cpacr_el1, (u64)f << 20); go(s[k], e); msr(cpacr_el1, 3 << 20); is(n[k], C.esr, want); } }
    set(0, -1ul); go(X(msrfpcr), 0); is("FPCR keeps only the bits it has", mrs(fpcr) & ~0x370000ul, 0x07c00000); msr(fpcr, 0); set(0, 0);
}

// ---- 3. exceptions
static void t_exc(void) {
    section("exceptions: vectors, state, illegal return"); extern u8 sn_mrsnzcv[]; set(0, 0);
    for (int ps = 0; ps < 256; ps++) for (int m = 0; m < 3; m++) { // NZCV and DAIF, from EL0t, EL1t, EL1h; IRQ masked or nothing pending
        u64 sp = (u64)ps >> 4 << 28 | (u64)(ps & 15) << 6 | (m == 0 ? 0 : m == 1 ? 4 : 5); C.sp = m ? (u64)(ustack + 32) : U0 + 0x100; C.pc = m ? (u64)(sn_mrsnzcv + 16) : CODEVA + (X(nop) - snip_page); C.ps = sp; enter(&C);
        is("SPSR is the state before", C.spsr, sp); is("vector", C.vec, m == 0 ? 8 : m == 1 ? 0 : 4); is("DAIF after entry", C.daif, 0x3c0); is("EL after entry", C.el, 4); is("SPSel after entry", C.spsel, 1); is("SP_EL1 after entry", C.spin, C.ksp); if (m == 1) is("SP_EL0 after entry", C.sp, (u64)(ustack + 32)); }
    C.pc = (u64)sn_mrsnzcv; C.ps = 0xa00002c4ul; C.sp = (u64)(ustack + 32); enter(&C); is("NZCV read", C.x[1], 0xa0000000); is("DAIF read", C.x[2], 0x2c0); is("SPSel read", C.x[3], 0); is("CurrentEL", C.x[4], 4);
    struct { u32 m; const char *n; } bad[] = { { 0x3c1, "ERET to EL0 with SPSel = 1" }, { 0x3c2, "ERET to mode 2" }, { 0x3d0, "ERET to AArch32 user" }, { 0x3c6, "ERET to mode 6" } };
    for (int k = 0; k < 4; k++) { if (k == 2 && (mrs(id_aa64pfr0_el1) & 15) == 2) continue; C.pc = (u64)X(nop); C.ps = bad[k].m | 0x90000000; C.sp = U0; enter(&C); is(bad[k].n, C.esr, ESR(0x0e, 0)); is("comes from EL1h", C.vec, 4); is("ELR is the target", C.elr, (u64)X(nop)); is("SPSR.IL, flags from the bad SPSR, mode as before", C.spsr & 0xf01003ff, 0x901003c5); }
    C.pc = (u64)X(nop); C.ps = 0x3c4 | 1 << 20; enter(&C); is("ERET with SPSR.IL = 1", C.esr, ESR(0x0e, 0)); is("SPSR.IL", C.spsr >> 20 & 1, 1); C.pc = CODEVA + (X(svc) - snip_page); C.ps = 0x3c0 | 1 << 20; C.sp = U0; enter(&C); is("ERET to EL0 with IL = 1: not the svc", C.esr, ESR(0x0e, 0)); is("from EL0", C.vec, 8);
}
static void t_step(void) {
    section("software step"); asm volatile("msr oslar_el1, xzr; isb"); map(U0, DATA + 0x8000, 3, RWU); tlbi();
    for (int e = 0; e < 2; e++) {
        msr(mdscr_el1, 1 | 1 << 13); extern u8 sn_add3[], sn_svc_ss[]; set(0, 10); u8 *s = sn_add3; C.sp = e ? (u64)(ustack + 32) : U0 + 0x100; u64 pc = e ? (u64)s : CODEVA + (s - snip_page);
        C.pc = pc; C.ps = (e ? 0x1c4 : 0x1c0) | 1 << 21; enter(&C); is("one instruction, then a step exception", C.esr, ESR(0x32 + e, 1 << 24 | 0x22)); is("ELR is the next one", C.elr, pc + 4); is("only one ran", C.x[1], 11); is("SPSR.SS is 0", C.spsr >> 21 & 1, 0);
        C.pc = pc; set(0, 10); C.ps = (e ? 0x1c4 : 0x1c0); enter(&C); is("with SPSR.SS = 0: the exception before any", C.esr, ESR(0x32 + e, 0x22)); is("none ran", C.x[1], 10); is("ELR", C.elr, pc);
        s = sn_svc_ss; C.pc = e ? (u64)s : CODEVA + (s - snip_page); set(0, 10); C.ps = (e ? 0x1c4 : 0x1c0) | 1 << 21; enter(&C); is("a step over svc: the svc comes first", C.esr, ESR(0x15, 1)); is("and has SPSR.SS = 0", C.spsr >> 21 & 1, 0);
        if (e) { C.pc = pc; set(0, 10); C.ps = 0x3c4 | 1 << 21; enter(&C); is("PSTATE.D masks it at EL1", C.esr, DONE); } msr(mdscr_el1, 0);
        C.pc = pc; set(0, 10); C.ps = (e ? 0x1c4 : 0x1c0) | 1 << 21; enter(&C); is("MDSCR.SS = 0: no step", C.esr, DONE); is("all ran", C.x[1], 13);
    }
}
static void t_debug(void) {
    section("breakpoints and watchpoints"); u64 d = mrs(id_aa64dfr0_el1); note("breakpoints claimed, less one", d >> 12 & 15); note("watchpoints claimed, less one", d >> 20 & 15); extern u8 sn_add3[]; msr(mdscr_el1, 1 << 15 | 1 << 13); u64 pc = CODEVA + (sn_add3 - snip_page);
    msr(dbgbvr0_el1, pc + 4); msr(dbgbcr0_el1, 0xf << 5 | 2 << 1 | 1); is("DBGBVR0 reads back", mrs(dbgbvr0_el1), pc + 4); set(0, 10); C.sp = U0 + 0x100; C.pc = pc; C.ps = 0; C.ps = 0x1c0; enter(&C); is("a breakpoint at EL0", C.esr, ESR(0x30, 0x22)); is("before the instruction", C.x[1], 11); is("ELR", C.elr, pc + 4); msr(dbgbcr0_el1, 0);
    map(U0, DATA + 0x8000, 3, RWU); tlbi(); msr(dbgwvr0_el1, U0 + 0x40); msr(dbgwcr0_el1, 0xff << 5 | 2 << 3 | 2 << 1 | 1); *(volatile u64 *)(DATA + 0x8040) = 1; set(U0 + 0x40, 99); C.sp = U0 + 0x100; C.pc = CODEVA + (X(strx) - snip_page); C.ps = 0x1c0; enter(&C); is("a watchpoint on a store at EL0", C.esr, ESR(0x34, 0x62)); is("FAR", C.far, U0 + 0x40); is("before the store", *(volatile u64 *)(DATA + 0x8040), 1); msr(dbgwcr0_el1, 0); msr(mdscr_el1, 0);
}

// ---- 4. timer, interrupt controller, waiting
#define GD(o) (*(volatile u32 *)(0x08000000ul + (o)))
#define GC(o) (*(volatile u32 *)(0x08010000ul + (o)))
static void gic_reset(void) { msr(cntv_ctl_el0, 0); msr(cntp_ctl_el0, 0); GC(0) = 0; GD(0) = 0; for (int i = 0; i < 3; i++) { GD(0x180 + 4 * i) = ~0u; GD(0x280 + 4 * i) = ~0u; GD(0x380 + 4 * i) = ~0u; } for (int i = 0; i < 24; i++) GD(0x400 + 4 * i) = 0xa0a0a0a0; for (int i = 8; i < 24; i++) GD(0x800 + 4 * i) = 0x01010101; GD(0x100) = 0xffff; GC(4) = 0xff; GC(8) = 0; GC(0) = 1; GD(0) = 1; barrier(); }
static void spin(u64 n) { for (u64 i = 0; i < n; i++) asm volatile("nop"); }
static void sgi(int n) { GD(0xf00) = 2u << 24 | n; barrier(); spin(50); }
static int took(void) { extern u8 sn_irqwin[]; set(0, 0); C.sp = (u64)(ustack + 32); C.pc = (u64)sn_irqwin; C.ps = 0x3c4; enter(&C); return C.vec == 1; }
static void t_gic(void) {
    section("interrupt controller"); gic_reset(); is("nothing pending", GC(0xc) & 1023, 1023); is("no interrupt taken", took(), 0); is("GICC_RPR idle", GC(0x14), 0xff); u64 pri = 0; GD(0x400) = 0xff; pri = GD(0x400) & 0xff; note("priority bits implemented", pri); GD(0x400) = 0xa0a0a0a0;
    sgi(1); is("SGI to itself is pending", GD(0x200) >> 1 & 1, 1); is("HPPIR", GC(0x18) & 1023, 1); is("taken", took(), 1); is("DAIF masks it", (C.pc = (u64)X(nop), C.ps = 0x3c4, enter(&C), C.esr), DONE); is("IAR", GC(0xc) & 1023, 1); is("active", GD(0x300) >> 1 & 1, 1); is("no longer pending", GD(0x200) >> 1 & 1, 0); is("RPR", GC(0x14), 0xa0); is("not taken again", took(), 0);
    sgi(1); is("active and pending", GD(0x200) >> 1 & 1, 1); is("not signalled while active", took(), 0); GC(0x10) = 1; barrier(); is("signalled after EOI", took(), 1); is("IAR again", GC(0xc) & 1023, 1); GC(0x10) = 1; is("RPR idle", GC(0x14), 0xff); is("inactive", GD(0x300) >> 1 & 1, 0);
    // priorities
    ((volatile u8 *)0x08000400)[1] = 0x80; ((volatile u8 *)0x08000400)[2] = 0x40; ((volatile u8 *)0x08000400)[3] = 0x80; is("priority bytes", GD(0x400), 0x804080a0);
    sgi(3); sgi(1); is("same priority: the lowest number first", GC(0xc) & 1023, 1); is("RPR 0x80", GC(0x14), 0x80); is("same priority doesn't preempt", took(), 0); sgi(2); is("a higher one does", took(), 1); is("IAR", GC(0xc) & 1023, 2); is("RPR 0x40", GC(0x14), 0x40); is("nothing below it", GC(0xc) & 1023, 1023); GC(0x10) = 2; is("RPR back", GC(0x14), 0x80); GC(0x10) = 1; is("then 3", GC(0xc) & 1023, 3); GC(0x10) = 3;
    GC(4) = 0x80; sgi(1); is("PMR 0x80 masks priority 0x80", took(), 0); is("and IAR says so", GC(0xc) & 1023, 1023); GC(4) = 0x90; is("PMR 0x90 lets it in", took(), 1); is("IAR", GC(0xc) & 1023, 1); GC(0x10) = 1; GC(4) = 0xff;
    // group priority: with BPR = 7 (group 0) or BPR 3 for the one here, bits below don't preempt
    GC(8) = 5; ((volatile u8 *)0x08000400)[4] = 0x90; ((volatile u8 *)0x08000400)[5] = 0x80; sgi(4); is("IAR 4", GC(0xc) & 1023, 4); sgi(5); is("BPR = 5: 0x80 doesn't preempt 0x90", took(), 0); GC(0x10) = 4; is("then 5", GC(0xc) & 1023, 5); GC(0x10) = 5; GC(8) = 0;
    // targets of SGIs
    GD(0xf00) = 1u << 24 | 6; barrier(); is("SGI to all others: not to itself", GD(0x200) >> 6 & 1, 0); GD(0x280) = 1 << 6; GD(0xf00) = 0u << 24 | 0u << 16 | 7; barrier(); is("SGI to an empty list", GD(0x200) >> 7 & 1, 0); GD(0x280) = 1 << 7; GD(0xf00) = 1u << 16 | 8; barrier(); is("SGI to CPU 0 by list", GD(0x200) >> 8 & 1, 1); is("IAR 8", GC(0xc) & 1023, 8); GC(0x10) = 8;
    GD(0xf20) = 1u << 8; barrier(); is("GICD_SPENDSGIR", GD(0x200) >> 1 & 1, 1); GD(0xf10) = 1u << 8; barrier(); is("GICD_CPENDSGIR", GD(0x200) >> 1 & 1, 0); GD(0x280) = 0xffff; while ((GC(0xc) & 1023) < 1020) GC(0x10) = 1;
    // split EOI and deactivate
    gic_reset(); GC(0) = 1 | 1 << 9; sgi(1); is("IAR", GC(0xc) & 1023, 1); GC(0x10) = 1; barrier(); is("EOImode = 1: EOIR only drops the priority", GC(0x14), 0xff); is("still active", GD(0x300) >> 1 & 1, 1); sgi(1); is("so not taken", took(), 0); GC(0x1000) = 1; barrier(); is("DIR deactivates", GD(0x300) >> 1 & 1, 0); is("taken now", took(), 1); (void)GC(0xc); GC(0x10) = 1; GC(0x1000) = 1;
    // shared interrupts, pended by software
    gic_reset(); GD(0x100 + 4) = 1 << 8; GD(0xc00 + 8) = 2u << 16; GD(0x200 + 4) = 1 << 8; barrier(); is("SPI 40 pended", took(), 1); is("IAR 40", GC(0xc) & 1023, 40); GC(0x10) = 40; is("once only", GC(0xc) & 1023, 1023); GD(0x180 + 4) = 1 << 8; GD(0x200 + 4) = 1 << 8; barrier(); is("disabled: not taken", took(), 0); is("but pending", GD(0x204) >> 8 & 1, 1); GD(0x284) = 1 << 8; is("cleared", GD(0x204) >> 8 & 1, 0);
    GD(0x300) = 1 << 3; is("ISACTIVER", GD(0x300) >> 3 & 1, 1); GD(0x380) = 1 << 3; is("ICACTIVER", GD(0x300) >> 3 & 1, 0); note("ITARGETSR0 (0 or 1 with one CPU)", GD(0x800) & 0xff);
    GD(0x100) = 1 << 9; GD(0) = 0; sgi(9); is("distributor off", took(), 0); GD(0) = 1; barrier(); is("distributor on", took(), 1); GC(0) = 0; barrier(); is("CPU interface off", took(), 0); GC(0) = 1; barrier(); is("on", took(), 1); is("IAR 9", GC(0xc) & 1023, 9); GC(0x10) = 9;
}
static void t_timer(void) {
    section("timers"); gic_reset(); u64 f = mrs(cntfrq_el0), last = mrs(cntvct_el0); note("CNTFRQ", f); int mono = 1; for (int i = 0; i < 20000; i++) { u64 n = mrs(cntvct_el0); if (n < last) mono = 0; last = n; } is("CNTVCT never goes back", mono, 1);
    for (int k = 0; k < 2; k++) {
        #define W(r, v) { if (k) msr(cntv_##r##_el0, v); else msr(cntp_##r##_el0, v); }
        #define RD(r) (k ? mrs(cntv_##r##_el0) : mrs(cntp_##r##_el0))
        int irq = k ? 27 : 30; gic_reset(); GD(0x100) = 1u << irq; u64 now = mrs(cntvct_el0); W(tval, 1000000000); W(ctl, 1); u64 c = RD(cval); is("CVAL = count + TVAL", c - now - 1000000000 < f / 1000, 1); is("CTL: on, not reached", RD(ctl), 1); is("not pending", GD(0x200) >> irq & 1, 0); is("TVAL counts down", RD(tval) <= 1000000000 && RD(tval) > 990000000, 1);
        W(tval, 0xffffffff); is("TVAL is signed: -1", RD(cval) < mrs(cntvct_el0), 1); is("reached", RD(ctl), 5); spin(100); is("line in GICD_ISPENDR", GD(0x200) >> irq & 1, 1); is("taken", took(), 1); is("IAR", GC(0xc) & 1023, irq); is("active", GD(0x300) >> irq & 1, 1); is("not again while active", took(), 0); GC(0x10) = irq; barrier(); is("level: again, since the line is still up", took(), 1); (void)GC(0xc); W(ctl, 3); spin(100); GC(0x10) = irq; barrier(); is("IMASK: ISTATUS stays, no interrupt", RD(ctl) << 4 | took(), 0x70); is("not pending", GD(0x200) >> irq & 1, 0); W(ctl, 0); is("off", RD(ctl) & 3, 0);
        W(cval, 0); W(ctl, 1); is("CVAL 0 is reached", RD(ctl), 5); W(cval, ~0ul); is("CVAL of all ones is not", RD(ctl), 1); W(ctl, 0);
        // it comes neither early nor late
        u64 worst = 0; for (int i = 0; i < 50; i++) { u64 at = mrs(cntvct_el0) + f / 100000 + i * 7; W(cval, at); W(ctl, 1); set(0, 0); C.sp = (u64)(ustack + 32); C.pc = (u64)X(wfi1); C.ps = 0x344; enter(&C); u64 t = mrs(cntvct_el0); is("wakes by interrupt", C.vec, 1); is("not early", t >= at, 1); if (t - at > worst) worst = t - at; W(ctl, 0); u32 a = GC(0xc) & 1023; if (a < 1020) GC(0x10) = a; } note("latest wake-up, in ticks", worst);
    }
    section("waiting"); 
    // a guard at 50 ms ends every wait that should have ended by itself
    #define GUARD { gic_reset(); GD(0x100) = 1 << 30; msr(cntp_cval_el0, mrs(cntvct_el0) + f / 20); msr(cntp_ctl_el0, 1); }
    #define TOOK(code) ({ GUARD u64 a = mrs(cntvct_el0); asm volatile(code ::: "memory"); u64 b = mrs(cntvct_el0); (b - a) * 1000000 / f; })
    u64 us; us = TOOK("wfi"); is("WFI with interrupts masked wakes at the timer (50 ms)", us > 40000 && us < 80000, 1);
    GUARD sgi(1); GD(0x100) = 2; { u64 a = mrs(cntvct_el0); asm volatile("wfi"); is("WFI with something pending returns at once", (mrs(cntvct_el0) - a) * 1000000 / f < 10000, 1); }
    us = TOOK("sev; wfe"); if (!is("SEV then WFE returns at once", us < 10000, 1)) note("microseconds", us);
    us = TOOK("wfe; sevl; wfe"); us = TOOK("sevl; wfe"); if (!is("SEVL then WFE returns at once", us < 10000, 1)) note("microseconds", us);
    msr(cntkctl_el1, 1 << 2 | 3 << 4 | 3); us = TOOK("wfe; wfe; wfe"); if (!is("the event stream (CNTKCTL.EVNTEN, every 16 ticks) ends WFE", us < 10000, 1)) note("microseconds", us); msr(cntkctl_el1, 3);
    { u64 w = 1; GUARD u64 a = mrs(cntvct_el0); asm volatile("ldaxr x9, [%0]; stlxr w10, x9, [%0]; ldaxr x9, [%0]; str x9, [%0]; clrex; sevl; 1: wfe; ldaxr x9, [%0]; cbz x9, 1b" :: "r"(&w) : "x9", "x10", "memory"); us = (mrs(cntvct_el0) - a) * 1000000 / f; if (!is("the usual lock loop, sevl; wfe; ldaxr, on a free lock", us < 10000, 1)) note("microseconds", us); }
    gic_reset();
}

// ---- 5. code that changes
static void clean(u64 va) { asm volatile("dc cvau, %0; dsb ish; ic ivau, %0; dsb ish; isb" :: "r"(va) : "memory"); }
static u32 movz(int rd, u32 v) { return 0xd2800000 | v << 5 | rd; }
static void t_smc(void) {
    section("code that changes"); u64 va = U0 + 0x600000; u32 *pa = (u32 *)(DATA + 0x100000), *pb = pa + 1024; u32 brk = 0xd4200000 | 0x77 << 5;
    map(va, (u64)pa, 3, CODE0); map(va + 4096, (u64)pb + 4096, 3, CODE0); tlbi(); // not neighbours in memory
    #define RUN(at) { set(at, 0); go(X(br), 0); }
    for (int i = 0; i < 300; i++) { pa[0] = movz(1, i); pa[1] = brk; clean((u64)pa); RUN(va); is("same page rewritten by its other address", C.x[1], i); }
    for (int i = 0; i < 100; i++) { pa[0] = movz(1, 0xaa); pa[1] = brk; pb[0] = movz(1, 0xbb); pb[1] = brk; clean((u64)pa); clean((u64)pb); map(va, (u64)(i & 1 ? pa : pb), 3, CODE0); asm volatile("dsb ish; tlbi vae1, %0; dsb ish; isb" :: "r"(va >> 12)); RUN(va); is("another page under the same address", C.x[1], i & 1 ? 0xaa : 0xbb); }
    map(va, (u64)pa, 3, CODE0); tlbi(); u32 *next = pb + 1024; for (int i = 0; i < 100; i++) { pa[1022] = movz(1, i); pa[1023] = 0x91000400 | 1 << 5 | 1; next[0] = 0x91000800 | 1 << 5 | 1; next[1] = i & 1 ? brk : 0x91000400 | 1 << 5 | 1; next[2] = brk; clean((u64)&pa[1022]); clean((u64)next); RUN(va + 4096 - 8); is("code across a page edge", C.x[1], i + 3 + (i & 1 ? 0 : 1)); }
    // code that rewrites the instruction after itself, at EL1, by the same address
    static u32 self[64] PG; extern u8 enter_eret[]; for (int i = 0; i < 100; i++) { u32 *s = self; *s++ = 0xb9000001; *s++ = 0xd50b7b20; *s++ = 0xd5033b9f; *s++ = 0xd50b7520; *s++ = 0xd5033b9f; *s++ = 0xd5033fdf; u32 *slot_ = s; *s++ = movz(2, 0); *s++ = brk; clean((u64)self); set((u64)slot_, movz(2, i)); C.sp = (u64)(ustack + 32); C.pc = (u64)self; C.ps = 0x3c4; enter(&C); is("code that rewrites itself", C.x[2], i); }
}

#include "soup.inc"
#include "mix.inc"
static void danger(u64 k) { // each may stop or crash the machine: one boot for each
    extern u8 sn_isr[]; puts_("trying part "); dec(k); putc_('\n');
    if (k == 1) { section("ISR_EL1"); set(0, 0); go(sn_isr, 1); is("MRS ISR_EL1 works", C.esr, DONE); is("nothing pending", C.x[1], 0); gic_reset(); sgi(1); go(sn_isr, 1); is("ISR_EL1.I", C.x[1], 0x80); }
    if (k == 2) { section("CSSELR_EL1"); set(0, 0); go(X(csselr), 1); is("MRS CSSELR_EL1 works", C.esr, DONE); }
    if (k == 3) { section("unallocated register"); set(0, 0); go(X(unalloc), 1); is("undefined", C.esr, ESR(0, 0)); }
    if (k == 4) { section("ERET to EL2"); C.pc = (u64)X(nop); C.ps = 0x3c9; C.sp = U0; enter(&C); is("illegal state", C.esr, ESR(0x0e, 0)); is("still EL1", C.vec, 4); }
    if (k == 5) { section("ERET to EL3"); C.pc = (u64)X(nop); C.ps = 0x3cd; C.sp = U0; enter(&C); is("illegal state", C.esr, ESR(0x0e, 0)); is("still EL1", C.vec, 4); }
    if (k == 6) { section("the page below memory"); map(U0, 0x3ffff000, 3, RWK); tlbi(); set(U0 + 0xff8, 0x4141414141414141ul); go(X(ldrx), 1); is("read: an external abort", C.esr & ~0x200ul, ESR(0x25, 0x10)); note("x1", C.x[1]); go(X(strx), 1); is("write: an external abort", C.esr & ~0x200ul, ESR(0x25, 0x50)); }
    if (k == 7) { section("the page below memory, as a table"); u64 v0 = 5ul << 39; *slot(root0, v0, 0, 2) = 0x3ffff000 | 3; tlbi(); set(v0 + 0x1ff000, 0); go(X(ldrx), 1); is("external abort on the walk, level 3", C.esr & ~0x200ul, ESR(0x25, 0x17)); }
    if (k == 8) { section("no memory there"); map(U0, 0x90000000, 3, RWK); map(U0 + 4096, 0x0b000000, 3, RWK); tlbi(); for (int i = 0; i < 2; i++) { set(U0 + i * 4096, 0); go(X(ldrx), 1); is("read: an external abort", C.esr & ~0x200ul, ESR(0x25, 0x10)); is("FAR", C.far, U0 + i * 4096); go(X(strx), 1); is("write: an external abort", C.esr & ~0x200ul, ESR(0x25, 0x50)); } }
    if (k == 9) { section("no timer, WFE after SEVL"); gic_reset(); asm volatile("sevl; wfe"); is("came back", 1, 1); }
    if (k == 10) { section("implementation defined register"); set(0, 0); go(X(impldef), 1); note("ESR", C.esr); }
    if (k == 11) { section("the MMU switched off"); set(0, 0); barrier(); msr(sctlr_el1, SCT & ~5ul); go(X(nop), 1); u64 e = C.esr; set(0x0100000040000000ul, 0); go(X(ldrx), 1); u64 f = C.esr; msr(sctlr_el1, SCT); is("code runs", e, DONE); is("an address of more than 48 bits: address size fault, level 0", f, ESR(0x25, 0)); }
    if (k == 12) { section("a vector table with SPSel and VBAR"); is("VBAR reads back", mrs(vbar_el1) & 0x7ff, 0); }
}
#ifdef DISK
#include "disk.inc"
#endif
static void t_none(void) { // 55000000, B.cond with bit 4, RETAA, BRAAZ, BLRAAZ, SB, SVC and BRK with bits 4 to 2, DC CVAP, ERET with another register, D5A, a hint and one with L that write a register
    section("words that ARMv8.0 doesn't have"); extern u8 sn_none[], sn_none_end[];
    for (int e = 0; e < 2; e++) for (u8 *s = sn_none; s < sn_none_end; s += 8) { set(U0, 0); go(s, e); if (!is("undefined", C.esr, ESR(0, 0))) note("the word", *(u32 *)s); }
}
int main(void) {
    mmu(); u64 k = select; puts_("kernel test\n");
#ifdef DISK
    if (k >= 100) { t_disk(k); section(""); goto out; }
#endif
    if (k == 50 || k == 51) t_caches(k); else if (k == 60) t_soup(20000); else if (k == 61) t_soup(1500); else if (k) danger(k); else { t_blocks(); t_tbi(); t_faultlevels(); t_perms(); t_tlbi(); t_at(); t_claims(); t_mid(); t_traps(); t_exc(); t_step(); t_debug(); t_gic(); t_timer(); t_smc(); t_none(); }
    section("");
#ifdef DISK
out:
#endif
    puts_("total: "); dec(passed); puts_(" held, "); dec(failed); puts_(" wrong\n"); return 0;
}

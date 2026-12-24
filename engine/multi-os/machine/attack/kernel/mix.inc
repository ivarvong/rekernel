// SPDX-License-Identifier: MIT
// ---- 5b. a random mixture of what a cache of translations or of decoded code gets wrong, against a model in C:
// three address spaces with ASIDs, 16 frames of code under changing addresses, writes by any alias with any store,
// tagged pointers, 2 MB blocks, every TLBI. All maintenance that the architecture asks for is done.
static u64 seedm; static u64 rn(u64 n) { seedm ^= seedm << 13; seedm ^= seedm >> 7; seedm ^= seedm << 17; return (seedm >> 11) % n; }
#define FR(f) (DATA + 0x800000 + (u64)(f) * 4096)
#define BF(f) (DATA + 0x1000000 + (u64)(f) * 0x200000)
static u64 sroot[3][512] PG; static u64 *spt[3], *sbig[3]; static u16 model[16][16]; static u8 vmap[3][16], bmap[3][2];
#define MV (6ul << 39)
#define MD_ (MV + 0x40000000ul)
#define MB_ (MV + 0x80000000ul)
static u64 tagof(int on) { static const u8 t[] = { 0, 0, 0x01, 0x7f, 0x80, 0xab, 0xff, 0x55 }; return on ? (u64)t[rn(8)] << 56 : 0; }
static void t_mix(u64 seed, int tags, u32 steps) {
    seedm = seed * 0x9e3779b97f4a7c15ul | 1; u32 bad[6] = { 0 }, n[6] = { 0 }; static const char *nm[] = { "code run at EL0", "code run at EL1 by its own address", "data read by an alias", "data in a 2 MB block", "code run by a tagged address" }; u64 atag[6] = { 0 };
    for (int s = 0; s < 3; s++) { memcpy(sroot[s], root0, 4096); u64 *l1 = page(), *l2 = page(), *l2d = page(), *l2b = page(), *l3 = page(), *l3d = page(); sroot[s][6] = (u64)l1 | 3; l1[0] = (u64)l2 | 3; l1[1] = (u64)l2d | 3; l1[2] = (u64)l2b | 3; l2[0] = (u64)l3 | 3; l2d[0] = (u64)l3d | 3; spt[s] = l3; sbig[s] = l2b;
        for (int v = 0; v < 16; v++) { vmap[s][v] = rn(16); l3[v] = FR(vmap[s][v]) | 3 | CODE0 & ~PXN | NG; l3d[v] = FR(v) | 3 | RWU | NG; } for (int b = 0; b < 2; b++) { bmap[s][b] = rn(4); l2b[b] = BF(bmap[s][b]) | 1 | RWU | NG; } }
    for (int f = 0; f < 4; f++) for (int o = 0; o < 0x200000; o += 4096) *(u64 *)(BF(f) + o) = f << 24 | o;
    for (int f = 0; f < 16; f++) for (int k = 0; k < 16; k++) { u32 *c = (u32 *)FR(f) + k * 64; c[0] = movz(1, model[f][k] = f * 16 + k); c[1] = 0xd4200000 | 0x77 << 5; clean((u64)c); } msr(tcr_el1, TCR | (tags ? 1ul << 37 : 0)); int cur = 0; msr(ttbr0_el1, (u64)sroot[0] | 1ul << 48); tlbi();
    for (u32 i = 0; i < steps; i++) switch (rn(8)) {
        case 0: case 1: { int f = rn(16), k = rn(16); u16 v = rn(65536); model[f][k] = v; u64 w = (u64)(0xd4200000 | 0x77 << 5) << 32 | movz(1, v); u64 id = FR(f) + k * 256, al = MD_ + f * 4096 + k * 256; // write new code
            switch (rn(7)) { case 0: *(volatile u64 *)id = w; break; case 1: *(volatile u64 *)al = w; break; case 2: set(al, w); go(X(strx), 0); break; case 3: asm volatile("stp %w0, %w1, [%2]" :: "r"((u32)w), "r"((u32)(w >> 32)), "r"(al)); break; case 4: { u8 *b = (u8 *)(rn(2) ? id : al); for (int q = 0; q < 8; q++) ((volatile u8 *)b)[q] = w >> 8 * q; break; }
                case 5: { u64 t; u32 ok; asm volatile("1: ldxr %0, [%2]; stxr %w1, %3, [%2]; cbnz %w1, 1b" : "=&r"(t), "=&r"(ok) : "r"(al), "r"(w)); break; } default: set(al | tagof(tags), w); go(X(sttr), 1); } clean(id); break; }
        case 2: case 3: { int v = rn(16), k = rn(16), el = rn(4) == 0; u64 tg = el ? 0 : tagof(tags); set((MV + v * 4096 + k * 256) | tg, 0); go(X(br), el); int c = tg ? 4 : el; n[c]++; if (C.esr != DONE || C.x[1] != model[vmap[cur][v]][k]) { bad[c]++; atag[c] = tg >> 56; } break; }
        case 4: { int f = rn(16), k = rn(16); u64 tg = tagof(tags); n[2]++; u32 g = *(volatile u32 *)((MD_ + f * 4096 + k * 256) | tg); if (g != movz(1, model[f][k])) { bad[2]++; atag[2] = tg >> 56; } break; }
        case 5: { int b = rn(2); u64 o = rn(512) * 4096, tg = tagof(tags); n[3]++; u64 g = *(volatile u64 *)((MB_ + b * 0x200000ul + o) | tg); if (g != ((u64)bmap[cur][b] << 24 | o)) { bad[3]++; atag[3] = tg >> 56; } break; }
        case 6: { int s = rn(3); u64 *d, va, nv; if (rn(3)) { int v = rn(16); vmap[s][v] = rn(16); d = &spt[s][v]; va = MV + v * 4096; nv = FR(vmap[s][v]) | 3 | CODE0 & ~PXN | NG; } else { int b = rn(2); bmap[s][b] = rn(4); d = &sbig[s][b]; va = MB_ + b * 0x200000ul + rn(512) * 4096; nv = BF(bmap[s][b]) | 1 | RWU | NG; } // change a mapping of any space, by the rules
            *d = 0; asm volatile("dsb ish"); u64 pn = va >> 12, as = (u64)(s + 1) << 48; switch (rn(6)) { case 0: asm volatile("tlbi vae1, %0" :: "r"(pn | as)); break; case 1: asm volatile("tlbi vale1is, %0" :: "r"(pn | as)); break; case 2: asm volatile("tlbi vaae1is, %0" :: "r"(pn)); break; case 3: asm volatile("tlbi aside1, %0" :: "r"(as)); break; case 4: asm volatile("tlbi vmalle1"); break; default: asm volatile("tlbi vaale1, %0" :: "r"(pn)); } asm volatile("dsb ish; isb"); *d = nv; barrier(); break; }
        default: cur = rn(3); msr(ttbr0_el1, (u64)sroot[cur] | (u64)(cur + 1) << 48); }
    msr(tcr_el1, TCR); msr(ttbr0_el1, root0); tlbi(); for (int c = 0; c < 5; c++) if (n[c]) { is(nm[c], bad[c], 0); passed += n[c] - bad[c]; if (bad[c]) { note("top byte of the last wrong one", atag[c]); } }
}
// more pages of code than a cache may keep, twice over, with changes in between
static void t_many(void) { section("3,000 pages of code"); u32 bad = 0; u64 base = DATA + 0x2000000; for (u32 i = 0; i < 3000; i++) { u32 *c = (u32 *)(base + i * 4096 + (i % 61) * 64); c[0] = movz(1, i); c[1] = 0xd4200000 | 0x77 << 5; clean((u64)c); map(U0 + i * 4096ul, base + i * 4096, 3, CODE0); } tlbi();
    for (int r = 0; r < 4; r++) for (u32 i = 0; i < 3000; i++) { u32 j = r & 1 ? i * 1009 % 3000 : i; u64 off = (j % 61) * 64; if (r == 2 && j % 3 == 0) { *(volatile u32 *)(base + j * 4096 + off) = movz(1, j + 7); clean(base + j * 4096 + off); } set(U0 + j * 4096ul + off, 0); go(X(br), 0); if (C.x[1] != j + (r >= 2 && j % 3 == 0 ? 7 : 0)) bad++; } is("wrong answers", bad, 0); passed += 12000 - bad; }
void t_caches(u64 k) { u64 lo = k == 50 ? 1 : 100, hi = k == 50 ? 20 : 400; section("random maps, writes and runs, no tags"); for (u64 s = lo; s <= hi; s++) { fresh(); t_mix(s, 0, 4000); } section("random maps, writes and runs, tagged pointers"); for (u64 s = lo; s <= hi; s++) { fresh(); t_mix(s, 1, 4000); } t_many(); }

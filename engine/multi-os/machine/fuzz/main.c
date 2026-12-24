// SPDX-License-Identifier: MIT
// One hash for each instruction of the list, over all registers, flags and the memory that it may touch.
typedef unsigned long u64; typedef unsigned u32; typedef unsigned char u8;
struct ctx { u64 x[31], sp, q[64], nzcv, fpcr, fpsr, esr, pc, pad[27], own[16]; };
extern u32 slot[]; void once(struct ctx *);
#define IN ((u64 *)0x50000000)   /* seed, first, count, dump, then the instructions */
#define OUT ((u64 *)0x58000000)
#define MEM ((u64 *)0x48010000)  /* 8 KB, pointers aim at its middle */
static struct ctx c __attribute__((aligned(64)));
static u64 s;
static u64 rnd(void) { s ^= s >> 12; s ^= s << 25; s ^= s >> 27; return s * 0x2545f4914f6cdd1dul; }
static u64 f64v(void) {
	u64 r = rnd(), sign = r << 63; r >>= 1;
	if (r % 19 == 0) { u64 k = r >> 20 & 0xff, e = 63 - __builtin_clzl(2 * k + 1); return sign | (0x3ff - 1 + e) << 52 | ((2 * k + 1) << (52 - e) & 0xfffffffffffff); } /* halves: 0.5, 1.5, 2.5 ... */
	switch (r % 16) {
	case 0: return sign; case 1: return sign | 0x3ff0000000000000; case 2: return sign | 0x7ff0000000000000; case 3: return sign | 0x7ff8000000000000 | (r >> 40);
	case 4: return sign | 0x7ff0000000000000 | (r >> 20 | 1) >> 12; case 5: return sign | rnd() >> (12 + (r >> 8) % 52); case 6: return sign | 0x7fe0000000000000 | rnd() >> 12;
	case 7: return sign | (u64)(1 + (r >> 8) % 3) << 52 | rnd() >> 12; case 8: return sign | (0x3ffl - 70 + (r >> 8) % 140) << 52; case 9: return sign | (0x3fful + (r >> 8) % 66) << 52 | rnd() >> 12;
	case 10: return sign | (0x3f0ul + (r >> 8) % 32) << 52 | (rnd() >> 12 & rnd() & rnd()); case 11: return sign | (0x380ul - (r >> 8) % 30) << 52 | rnd() >> 12; case 12: return sign | (0x3ff - 1 + (r >> 8) % 3) << 52 | (r >> 20) % 3;
	default: return sign | (0x3fful - 40 + (r >> 8) % 80) << 52 | rnd() >> 12; } }
static u64 f32v(void) {
	u64 r = rnd(), sign = (r & 1) << 31, m = rnd() >> 41; r >>= 1;
	if (r % 19 == 0) { u64 k = r >> 20 & 0xff, e = 63 - __builtin_clzl(2 * k + 1); return sign | (127 - 1 + e) << 23 | ((2 * k + 1) << (23 - e) & 0x7fffff); }
	switch (r % 14) {
	case 0: return sign; case 1: return sign | 0x3f800000; case 2: return sign | 0x7f800000; case 3: return sign | 0x7fc00000 | m; case 4: return sign | 0x7f800000 | (m >> 1 | 1);
	case 5: return sign | m >> (r >> 8) % 23; case 6: return sign | 0x7f000000 | m; case 7: return sign | (1 + (r >> 8) % 3) << 23 | m; case 8: return sign | (127ul - 40 + (r >> 8) % 80) << 23;
	case 9: return sign | (127ul + (r >> 8) % 66) << 23 | m; case 10: return sign | (127ul - 1 + (r >> 8) % 3) << 23 | (r >> 20) % 3; default: return sign | (127ul - 30 + (r >> 8) % 60) << 23 | m; } }
static u64 f16v(void) { u64 r = rnd(); return r & 7 ? r >> 16 & 0xffff : (r >> 16 & 0x8000) | (r & 8 ? 0x7c00 : 0) | (r >> 20 & 0x3ff) >> (r >> 40) % 11; }
static u64 lanes(void) {
	u64 r = rnd();
	switch (r % 10) {
	case 0: return rnd(); case 1: return (rnd() & 0x0101010101010101) * 0xff ^ (r & 32 ? 0 : 0x8000000080000000); case 2: return f16v() | f16v() << 16 | f16v() << 32 | f16v() << 48;
	case 3: case 4: case 5: return f32v() | f32v() << 32; case 6: { u64 a = rnd(), b = rnd(); return (a & 0x8080808080808080) | (b & 0x0707070707070707) | (r & 32 ? 0 : 0x7878787878787878 & rnd()); }
	default: return f64v(); } }
static u64 word(void) { u64 r = rnd(); switch (r % 8) { case 0: return r >> 58; case 1: return -(r >> 58); case 2: return 0x7fffffffffffffff + (r >> 62); case 3: return 0x7ffffffful + (r >> 62); case 4: return rnd() >> (r >> 58); case 5: return (long)rnd() >> (r >> 58); default: return rnd(); } }

int main(void) {
	u64 seed = IN[0], first = IN[1], count = IN[2], dump = IN[3]; u32 *ins = (u32 *)(IN + 4); u64 *mem = MEM;
	for (u64 k = first; k < first + count; k++) {
		u32 i = ins[k]; s = (k + 1) * 0x9e3779b97f4a7c15ul ^ seed; rnd(); rnd();
		for (int r = 0; r < 31; r++) c.x[r] = word();
		for (int r = 0; r < 64; r++) c.q[r] = lanes();
		c.sp = rnd() & ~15ul; c.nzcv = rnd() >> 60 << 28; u64 f = rnd(); c.fpcr = f & 1 ? 0 : f & 0x07c00000; c.fpsr = f >> 60 & 1 ? 0 : f >> 32 & 0x0800009f; c.esr = 0;
		int memory = (i >> 25 & 5) == 4;
		if (memory) { // the base points into the memory, an offset is small
			for (int r = 0; r < 512; r++) mem[r] = rnd();
			u64 b = (u64)mem + 2048 + (rnd() & (rnd() & 1 ? 31 : 0)); u32 rn = i >> 5 & 31, rm = i >> 16 & 31;
			if ((i >> 24 & 0x3f) == 8) b &= ~15ul; /* or a store that has lost its turn may fault or not */
			if (rm != 31) c.x[rm] = (long)(rnd() % 129) - 64;
			if (rn == 31) c.sp = b & ~15ul; else c.x[rn] = b; }
		slot[0] = i; __asm__ volatile("dc cvau, %0\n dsb ish\n ic ivau, %0\n dsb ish\n isb" :: "r"(slot));
		once(&c);
		u64 *p = (u64 *)&c, h = 0;
		for (int r = 0; r < 100; r++) { h = (h ^ p[r]) * 0x9e3779b97f4a7c15ul; h ^= h >> 29; }
		if (memory) for (int r = 0; r < 512; r++) { h = (h ^ mem[r]) * 0x9e3779b97f4a7c15ul; h ^= h >> 29; }
		if (dump == 2) OUT[k - first] = c.esr; else if (dump) { for (int r = 0; r < 100; r++) OUT[(k - first) * 128 + r] = p[r]; } else OUT[k - first] = h;
	}
	return 0;
}

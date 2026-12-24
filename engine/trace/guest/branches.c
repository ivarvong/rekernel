// SPDX-License-Identifier: MIT
// One of each way a compiler or a library compares, with constants no library uses, and a known count of each.
// Prints what it did, so a run can be checked against another CPU (QEMU).
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
typedef uint64_t u64; typedef uint32_t u32;
#define NI __attribute__((noinline))
static u64 rnd(u64 *s) { *s ^= *s << 13; *s ^= *s >> 7; *s ^= *s << 17; return *s; }

NI int plain(u32 x) { if (x == 48611) return 1; if (x < 777) return 2; if ((int)x > 1999993) return 3; return 0; }
NI u32 cmov(u32 x) { return x == 31337 ? 5 : x + 1; }
NI int both(u32 a, u32 b) { return a == 9241 && b > 5113; }
NI int modulo(u32 x) { return x % 6421 == 77; }
NI int bits(u32 x) { if (x & 0x4000) return 1; return !(x & 0x30080) ? 2 : 0; }
NI int fpt(double x) { return x < 0.8203125 ? 1 : x == 3.0625 ? 2 : 0; }
NI int fps(float x, float y) { return x > y; }
NI int table(u32 i) { static const unsigned char t[64] = { [7] = 3, [21] = 9, [40] = 1 }; return t[i & 63] == 9; }
NI int sw(u32 x) { switch (x & 15) { case 0: return 11; case 1: return 25; case 2: return 7; case 3: return 90; case 4: return 13; case 5: return 2; case 6: return 71; case 7: return 5; case 9: return 44; default: return 1; } }
NI int word(const char *s) { return strcmp(s, "ZIRUZU") == 0 || memcmp(s, "REDOLExy", 8) == 0; }
NI int cas(u32 *p) { u32 e = 4242; return __atomic_compare_exchange_n(p, &e, 9, 0, __ATOMIC_SEQ_CST, __ATOMIC_SEQ_CST); }
NI int hash(u32 x) { return x * 2654435761u >> 12 == 0x5a5a5; }

// Forms a compiler seldom picks, on random registers. Each condition decides something, so that each comparison is seen.
#define USE "cset x9, eq\n cset x10, lo\n cset x11, lt\n cset x12, ls\n cset x13, vs\n cset x14, gt\n cset x15, mi\n eor x8, x8, x8, ror #9\n add x8, x8, x9\n add x8, x8, x10, lsl #1\n add x8, x8, x11, lsl #2\n add x8, x8, x12, lsl #3\n add x8, x8, x13, lsl #4\n add x8, x8, x14, lsl #5\n add x8, x8, x15, lsl #6\n"
NI u64 odd(u64 a, u64 b, u64 *m) {
	register u64 x0 __asm__("x0") = a, x1 __asm__("x1") = b, x8 __asm__("x8") = 1; register u64 *x2 __asm__("x2") = m;
	__asm__ volatile(
		"cmp x0, x1, asr #7\n" USE "cmp w0, w1, asr #3\n" USE "cmp x0, x1, lsr #60\n" USE "cmn x0, x1, lsl #4\n" USE "cmp x0, w1, sxtb #2\n" USE "cmp x0, w1, uxth #1\n" USE "cmn w0, w1, sxth\n" USE "cmp x0, w1, sxtw #3\n" USE
		"tst x0, #0xff00ff00ff00ff00\n" USE "tst w0, #0x7ffe\n" USE "tst x0, #0x3\n" USE "bics xzr, x0, x1, ror #13\n" USE "tst w0, w1, lsr #9\n" USE "cmp x0, #0xabc, lsl #12\n" USE "cmn w0, #7\n" USE
		"cmp w0, w1\n ccmp x0, #31, #5, lt\n" USE "ccmn w0, w1, #2, hi\n" USE "ccmp x1, x0, #9, ne\n" USE "adcs x9, x0, x1\n" USE "sbcs w9, w0, w1\n" USE
		"csinv x9, x0, x1, ge\n csneg w9, w0, w1, pl\n cinc x9, x1, vc\n add x8, x8, x9\n"
		"tbz x0, #47, 1f\n add x8, x8, #1\n1: tbnz w1, #3, 2f\n add x8, x8, #2\n2: tbnz x1, #63, 3f\n add x8, x8, #4\n3: and x9, x0, #0xffffffff00000003\n cbz w9, 4f\n add x8, x8, #8\n4: cbnz x9, 5f\n add x8, x8, #16\n5:\n"
		"fmov d0, x0\n fmov d1, x1\n scvtf d2, x0\n scvtf d3, x1\n scvtf s4, w0\n fcmp d0, d1\n" USE "fcmp s4, #0.0\n" USE "fcmpe d2, d3\n" USE "fccmp d3, d2, #3, gt\n" USE "fcsel d5, d2, d3, mi\n fmov x9, d5\n add x8, x8, x9\n"
		"dup v6.2d, x0\n mov v6.d[1], x1\n dup v7.2d, x1\n mov v7.d[1], x0\n cmeq v16.16b, v6.16b, v7.16b\n cmhi v17.4s, v6.4s, v7.4s\n cmtst v18.8h, v6.8h, v7.8h\n cmlt v19.2d, v6.2d, #0\n cmge v20.8b, v6.8b, v7.8b\n cmgt d21, d6, d7\n fcmge v22.4s, v6.4s, v7.4s\n facgt d23, d2, d3\n cmle v24.4h, v6.4h, #0\n fcmeq v25.2d, v2.2d, #0.0\n"
		"eor v16.16b, v16.16b, v17.16b\n eor v18.16b, v18.16b, v19.16b\n eor v16.16b, v16.16b, v18.16b\n eor v16.16b, v16.16b, v21.16b\n fmov x9, d16\n add x8, x8, x9\n"
		"and x9, x0, #7\n neg w10, w9\n add x11, x2, #64\n ldr w12, [x11, w10, sxtw #2]\n ldrsw x13, [x2, x9, lsl #2]\n ldrsb w14, [x11, w10, sxtw]\n ldrh w15, [x2, w9, uxtw #1]\n add x8, x8, x12\n add x8, x8, x13\n add x8, x8, x14\n add x8, x8, x15\n"
		"ldp x12, x13, [x2, #16]\n ldpsw x14, x15, [x2, #8]\n ldr q26, [x2, #32]\n ldp d27, d28, [x2]\n ldur x9, [x2, #3]\n add x8, x8, x12\n eor x8, x8, x13\n add x8, x8, x14\n eor x8, x8, x15\n add x8, x8, x9\n mov x11, x2\n ldrb w12, [x11], #5\n ldr x13, [x11, #11]!\n add x8, x8, x12\n add x8, x8, x13\n"
		"madd x9, x0, x1, x8\n smulh x10, x0, x1\n umsubl x11, w0, w1, x8\n sdiv x12, x0, x1\n smull x13, w0, w1\n eon x14, x0, x1, asr #5\n sub x15, x0, x1, lsl #3\n eor x8, x9, x10\n eor x8, x8, x11\n eor x8, x8, x12\n eor x8, x8, x13\n eor x8, x8, x14\n eor x8, x8, x15\n"
		: "+r"(x8) : "r"(x0), "r"(x1), "r"(x2) : "x9", "x10", "x11", "x12", "x13", "x14", "x15", "cc", "memory", "v0", "v1", "v2", "v3", "v4", "v5", "v6", "v7", "v16", "v17", "v18", "v19", "v20", "v21", "v22", "v23", "v24", "v25", "v26", "v27", "v28");
	return x8;
}

int main(int argc, char **argv) {
	u64 s = argc > 1 ? strtoull(argv[1], 0, 0) : 88172645463325252ull; int n = argc > 2 ? atoi(argv[2]) : 200; u32 h = 0, cell = 0; char w[16];
	for (int i = 0; i < n; i++) {
		u32 x = (u32)(rnd(&s) % 100000), y = (u32)(rnd(&s) % 10000);
		h = h * 31 + plain(x) + cmov(x) + both(y, x) * 3 + modulo(x) * 7 + bits(x) * 11;
		h = h * 31 + fpt(x / 25000.0) + fps((float)x, (float)y * 10) * 5 + table(x) * 3 + sw(y) + hash(x);
		for (int k = 0; k < 8; k++) w[k] = "ZIREDOLU"[rnd(&s) % 8]; w[8] = 0;
		h = h * 31 + word(w);
		cell = i % 5 ? cell : 4242; h += cas(&cell);
	}
	u64 m[16], o = 0; for (int i = 0; i < 16; i++) m[i] = rnd(&s);
	for (int i = 0; i < n; i++) { u64 a = rnd(&s), b = i % 3 ? rnd(&s) : a; if (i % 4 == 1) a &= 0xffffffff00000000; if (i % 5 == 2) b = (u64)-(b & 255); o = o * 31 + odd(a, b, m); m[i & 15] ^= o; }
	printf("branches: %u %llx\n", h, (unsigned long long)o);
	return 0;
}

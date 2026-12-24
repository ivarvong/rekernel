// SPDX-License-Identifier: MIT
// The Armv8.1 atomic operations in every size, and values loaded into the zero register: compared with QEMU like branches.c.
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
typedef uint64_t u64;
static u64 rnd(u64 *s) { *s ^= *s << 13; *s ^= *s >> 7; *s ^= *s << 17; return *s; }
#define FOLD "eor x8, x9, x8, ror #7\n"
__attribute__((noinline)) static u64 atoms(u64 a, u64 b, u64 *m) {
	register u64 x0 __asm__("x0") = a, x1 __asm__("x1") = b, x8 __asm__("x8") = 1; register u64 *x2 __asm__("x2") = m;
	__asm__ volatile(".arch armv8.1-a\n"
		"ldadd x0, x9, [x2]\n" FOLD "ldaddal w1, w9, [x2]\n" FOLD "ldclrb w0, w9, [x2]\n" FOLD "ldeorah w1, w9, [x2]\n" FOLD "ldsetl x0, x9, [x2]\n" FOLD
		"ldsmax x1, x9, [x2]\n" FOLD "ldsminal w0, w9, [x2]\n" FOLD "ldumaxb w1, w9, [x2]\n" FOLD "ldumin x0, x9, [x2]\n" FOLD "swp x1, x9, [x2]\n" FOLD "swpalh w0, w9, [x2]\n" FOLD
		"stadd x0, [x2]\n stseth w1, [x2]\n swp x0, xzr, [x2]\n ldr xzr, [x2]\n ldp x9, xzr, [x2]\n" FOLD "ldp xzr, x9, [x2]\n" FOLD "ldrb wzr, [x2, #3]\n"
		"mov x9, x0\n cas x9, x1, [x2]\n" FOLD "mov w9, w1\n casalb w9, w0, [x2]\n" FOLD "cas xzr, x1, [x2]\n str xzr, [x2]\n cas wzr, w0, [x2]\n"
		: "+r"(x8) : "r"(x0), "r"(x1), "r"(x2) : "x9", "cc", "memory");
	return x8;
}
int main(int argc, char **argv) {
	u64 s = argc > 1 ? strtoull(argv[1], 0, 0) * 88172645463325253ull + 1 : 1, h = 0; int n = argc > 2 ? atoi(argv[2]) : 200;
	for (int i = 0; i < n; i++) { u64 m[2] __attribute__((aligned(16))) = { rnd(&s), rnd(&s) }, a = rnd(&s); h = h * 31 + atoms(a, i & 1 ? m[0] : rnd(&s), m); h ^= m[0] + m[1]; }
	printf("branches: %d %016llx\n", n, (unsigned long long)h); return 0;
}

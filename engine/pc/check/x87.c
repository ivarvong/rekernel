// SPDX-License-Identifier: MIT
// Runs x87 instructions on the processor of this computer. Records come on stdin and go to stdout:
// 108 bytes as FSAVE writes them, 2 bytes of instruction, 2 of AX, 16 of memory that the instruction may use at [RAX].
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/mman.h>
struct rec { uint8_t state[108], op[2], ax[2], mem[16]; };
int main(void) {
	static struct rec r[4096]; static uint8_t image[128] __attribute__((aligned(16))), mem[64] __attribute__((aligned(16))); size_t n;
	uint8_t *code = mmap(0, 4096, PROT_READ | PROT_WRITE | PROT_EXEC, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
	// frstor [rdi]; op; fnsave [rdi]; ret
	static const uint8_t frame[] = {0xdd, 0x27, 0x90, 0x90, 0xdd, 0x37, 0xc3}; memcpy(code, frame, sizeof frame);
	while ((n = fread(r, sizeof *r, 4096, stdin)) > 0) {
		for (size_t i = 0; i < n; i++) {
			memcpy(image, r[i].state, 108); memcpy(mem, r[i].mem, 16); code[2] = r[i].op[0]; code[3] = r[i].op[1]; __builtin___clear_cache((char *)code, (char *)code + 8);
			uint64_t a = r[i].op[1] >= 0xc0 ? 0 : (uint64_t)mem; __asm__ volatile("call *%1" : "+a"(a) : "r"(code), "D"(image) : "memory", "cc");
			memcpy(r[i].state, image, 108); memcpy(r[i].mem, mem, 16); if (r[i].op[1] >= 0xc0) memcpy(r[i].ax, &a, 2);
		}
		fwrite(r, sizeof *r, n, stdout);
	}
}

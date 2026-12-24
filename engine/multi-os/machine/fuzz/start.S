// SPDX-License-Identifier: MIT
// Runs one instruction on a prepared state, in the processor under test, and keeps what came out.
// Context: x0..x30 at 0, sp 248, q at 256, nzcv 768, fpcr 776, fpsr 784, esr 792, pc 800, C's own at 1024.
	.arch armv8-a+fp+simd+crc
	.globl _start, once, slot
	.section .text.start,"ax"
	.org 0
	b 1f
	.org 0x800
1:	mov x0, #(3 << 20)
	msr cpacr_el1, x0
	adr x0, vectors
	msr vbar_el1, x0
	isb
	ldr x0, =0x48000000
	mov sp, x0
	bl main
	ldr x0, =0x84000008
	hvc #0
2:	b 2b
	.balign 2048
vectors:
	.balign 128
	.rept 4
	b caught
	.balign 128
	.endr
	b caught
	.org vectors + 2048
once:	// x0: context
	mrs x9, tpidr_el1
	msr tpidr_el1, x0
	add x9, x0, #1024
	stp x19, x20, [x9]
	stp x21, x22, [x9, #16]
	stp x23, x24, [x9, #32]
	stp x25, x26, [x9, #48]
	stp x27, x28, [x9, #64]
	stp x29, x30, [x9, #80]
	mov x10, sp
	str x10, [x9, #96]
	ldp q0, q1, [x0, #256]
	ldp q2, q3, [x0, #288]
	ldp q4, q5, [x0, #320]
	ldp q6, q7, [x0, #352]
	ldp q8, q9, [x0, #384]
	ldp q10, q11, [x0, #416]
	ldp q12, q13, [x0, #448]
	ldp q14, q15, [x0, #480]
	ldp q16, q17, [x0, #512]
	ldp q18, q19, [x0, #544]
	ldp q20, q21, [x0, #576]
	ldp q22, q23, [x0, #608]
	ldp q24, q25, [x0, #640]
	ldp q26, q27, [x0, #672]
	ldp q28, q29, [x0, #704]
	ldp q30, q31, [x0, #736]
	ldr x9, [x0, #768]
	msr nzcv, x9
	ldr x9, [x0, #776]
	msr fpcr, x9
	ldr x9, [x0, #784]
	msr fpsr, x9
	str xzr, [x0, #792]
	ldr x9, [x0, #248]
	mov sp, x9
	ldp x2, x3, [x0, #16]
	ldp x4, x5, [x0, #32]
	ldp x6, x7, [x0, #48]
	ldp x8, x9, [x0, #64]
	ldp x10, x11, [x0, #80]
	ldp x12, x13, [x0, #96]
	ldp x14, x15, [x0, #112]
	ldp x16, x17, [x0, #128]
	ldp x18, x19, [x0, #144]
	ldp x20, x21, [x0, #160]
	ldp x22, x23, [x0, #176]
	ldp x24, x25, [x0, #192]
	ldp x26, x27, [x0, #208]
	ldp x28, x29, [x0, #224]
	ldr x30, [x0, #240]
	ldp x0, x1, [x0]
	b slot
	.balign 4096
slot:	nop
	nop
	b save
	.balign 4096
caught:	msr tpidr_el0, x0
	mrs x0, tpidr_el1
	stp x1, x2, [x0, #8]
	mrs x1, esr_el1
	add x1, x1, #1
	str x1, [x0, #792]
	b rest
save:	msr tpidr_el0, x0
	mrs x0, tpidr_el1
	stp x1, x2, [x0, #8]
rest:	mrs x1, tpidr_el0
	str x1, [x0]
	str x3, [x0, #24]
	stp x4, x5, [x0, #32]
	stp x6, x7, [x0, #48]
	stp x8, x9, [x0, #64]
	stp x10, x11, [x0, #80]
	stp x12, x13, [x0, #96]
	stp x14, x15, [x0, #112]
	stp x16, x17, [x0, #128]
	stp x18, x19, [x0, #144]
	stp x20, x21, [x0, #160]
	stp x22, x23, [x0, #176]
	stp x24, x25, [x0, #192]
	stp x26, x27, [x0, #208]
	stp x28, x29, [x0, #224]
	str x30, [x0, #240]
	mov x1, sp
	str x1, [x0, #248]
	mrs x1, nzcv
	ldr x2, [x0, #792]
	cbz x2, 1f
	mrs x1, spsr_el1
	and x1, x1, #0xf0000000
1:	str x1, [x0, #768]
	mrs x1, fpcr
	str x1, [x0, #776]
	mrs x1, fpsr
	str x1, [x0, #784]
	stp q0, q1, [x0, #256]
	stp q2, q3, [x0, #288]
	stp q4, q5, [x0, #320]
	stp q6, q7, [x0, #352]
	stp q8, q9, [x0, #384]
	stp q10, q11, [x0, #416]
	stp q12, q13, [x0, #448]
	stp q14, q15, [x0, #480]
	stp q16, q17, [x0, #512]
	stp q18, q19, [x0, #544]
	stp q20, q21, [x0, #576]
	stp q22, q23, [x0, #608]
	stp q24, q25, [x0, #640]
	stp q26, q27, [x0, #672]
	stp q28, q29, [x0, #704]
	stp q30, q31, [x0, #736]
	msr fpcr, xzr
	add x9, x0, #1024
	ldp x19, x20, [x9]
	ldp x21, x22, [x9, #16]
	ldp x23, x24, [x9, #32]
	ldp x25, x26, [x9, #48]
	ldp x27, x28, [x9, #64]
	ldp x29, x30, [x9, #80]
	ldr x10, [x9, #96]
	mov sp, x10
	ret

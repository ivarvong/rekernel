// SPDX-License-Identifier: MIT
// Bare-metal arm64 test program: entry, vectors, context switch, snippets.
// Every test snippet runs from a ctx until its first exception; the vectors put the whole state back into the ctx.
.arch armv8-a+crc+fp+simd
.section .text.start,"ax"
.global _start
_start: b 1f
.word 0
.global select
select: .quad 0          // patched by run.sh: which optional part to run
1:  mrs x1, mpidr_el1
    mov x1, #(3<<20)
    msr cpacr_el1, x1
    isb
    msr spsel, #1
    adrp x1, stack_top
    add x1, x1, :lo12:stack_top
    mov sp, x1
    adrp x1, __bss_start
    add x1, x1, :lo12:__bss_start
    adrp x2, __bss_end
    add x2, x2, :lo12:__bss_end
2:  cmp x1, x2
    b.hs 3f
    str xzr, [x1], #8
    b 2b
3:  adrp x1, vectors
    add x1, x1, :lo12:vectors
    msr vbar_el1, x1
    isb
    bl main
4:  mov x0, #8
    movk x0, #0x8400, lsl #16
    hvc #0
    b 4b

// ctx: 0..30 x, 31 sp_el0, 32 pc, 33 pstate, 34 vector, 35 esr, 36 far, 37 elr, 38 spsr, 39 sp_el1 at entry, 40 daif at entry | 41 kernel sp, 42 currentel, 43 spsel
.balign 2048
.global vectors
vectors:
.macro V n
.balign 128
    msr tpidrro_el0, x0
    mrs x0, tpidr_el1
    stp x1, x2, [x0, #8]
    mov x1, #\n
    b common
.endm
V 0
V 1
V 2
V 3
V 4
V 5
V 6
V 7
V 8
V 9
V 10
V 11
V 12
V 13
V 14
V 15
common:
    mrs x2, spsel
    str x2, [x0, #43*8]
    mrs x2, daif
    str x2, [x0, #40*8]
    mrs x2, currentel
    str x2, [x0, #42*8]
    str x1, [x0, #34*8]
    mov x1, sp
    str x1, [x0, #39*8]
    mrs x1, tpidrro_el0
    str x1, [x0]
    stp x3, x4, [x0, #3*8]
    stp x5, x6, [x0, #5*8]
    stp x7, x8, [x0, #7*8]
    stp x9, x10, [x0, #9*8]
    stp x11, x12, [x0, #11*8]
    stp x13, x14, [x0, #13*8]
    stp x15, x16, [x0, #15*8]
    stp x17, x18, [x0, #17*8]
    stp x19, x20, [x0, #19*8]
    stp x21, x22, [x0, #21*8]
    stp x23, x24, [x0, #23*8]
    stp x25, x26, [x0, #25*8]
    stp x27, x28, [x0, #27*8]
    stp x29, x30, [x0, #29*8]
    mrs x1, sp_el0
    mrs x2, esr_el1
    str x1, [x0, #31*8]
    str x2, [x0, #35*8]
    mrs x1, far_el1
    mrs x2, elr_el1
    stp x1, x2, [x0, #36*8]
    mrs x1, spsr_el1
    str x1, [x0, #38*8]
    ldr x1, [x0, #41*8]
    mov sp, x1
    ldp x19, x20, [sp], #16
    ldp x21, x22, [sp], #16
    ldp x23, x24, [sp], #16
    ldp x25, x26, [sp], #16
    ldp x27, x28, [sp], #16
    ldp x29, x30, [sp], #16
    ret

.global enter      // enter(ctx)
enter:
    stp x29, x30, [sp, #-16]!
    stp x27, x28, [sp, #-16]!
    stp x25, x26, [sp, #-16]!
    stp x23, x24, [sp, #-16]!
    stp x21, x22, [sp, #-16]!
    stp x19, x20, [sp, #-16]!
    mov x1, sp
    str x1, [x0, #41*8]
    msr tpidr_el1, x0
    ldr x1, [x0, #31*8]
    msr sp_el0, x1
    ldr x1, [x0, #32*8]
    msr elr_el1, x1
    ldr x1, [x0, #33*8]
    msr spsr_el1, x1
    ldp x1, x2, [x0, #1*8]
    ldp x3, x4, [x0, #3*8]
    ldp x5, x6, [x0, #5*8]
    ldp x7, x8, [x0, #7*8]
    ldp x9, x10, [x0, #9*8]
    ldp x11, x12, [x0, #11*8]
    ldp x13, x14, [x0, #13*8]
    ldp x15, x16, [x0, #15*8]
    ldp x17, x18, [x0, #17*8]
    ldp x19, x20, [x0, #19*8]
    ldp x21, x22, [x0, #21*8]
    ldp x23, x24, [x0, #23*8]
    ldp x25, x26, [x0, #25*8]
    ldp x27, x28, [x0, #27*8]
    ldp x29, x30, [x0, #29*8]
    ldr x0, [x0]
.global enter_eret
enter_eret:
    eret

.section .snip,"ax"
.balign 4096
.global snip_page
snip_page:
#define S(n, ...) .global sn_##n; sn_##n: __VA_ARGS__; brk #0x77
S(nop, nop)
S(ldrx, ldr x1, [x0])
S(ldrw, ldr w1, [x0])
S(ldrh, ldrh w1, [x0])
S(ldrb, ldrb w1, [x0])
S(ldrx_post, ldr x1, [x0], #16)
S(ldrx_pre, ldr x1, [x0, #16]!)
S(strx, str x1, [x0])
S(strb, strb w1, [x0])
S(strx_post, str x1, [x0], #16)
S(ldtr, ldtr x1, [x0])
S(sttr, sttr x1, [x0])
S(ldpx, ldp x1, x2, [x0], #16)
S(ldpw, ldp w1, w2, [x0], #8)
S(ldpsw, ldpsw x1, x2, [x0], #8)
S(ldpq, ldp q1, q2, [x0], #32)
S(stpx, stp x1, x2, [x0], #16)
S(stpq, stp q1, q2, [x0], #32)
S(ldrq, ldr q1, [x0], #16)
S(strq, str q1, [x0], #16)
S(ld1x4, ld1 {v1.16b-v4.16b}, [x0], #64)
S(ld4, ld4 {v1.16b-v4.16b}, [x0], #64)
S(st1x4, st1 {v1.16b-v4.16b}, [x0], #64)
S(st4, st4 {v1.16b-v4.16b}, [x0], #64)
S(ld1lane, ld1 {v1.d}[1], [x0], #8)
S(ldxr, ldxr x1, [x0])
S(ldar, ldar x1, [x0])
S(stlr, stlr x1, [x0])
S(stxr, ldxr x2, [x3]; stxr w4, x1, [x0])
S(zva, dc zva, x0)
S(cvau, dc cvau, x0)
S(civac, dc civac, x0)
S(ivau, ic ivau, x0)
S(udf, .word 0)
S(svc, svc #0x1234)
S(brk, brk #0x4321)
S(hvc, hvc #1)
S(smc, smc #1)
S(eret, eret)
S(ctr, mrs x1, ctr_el0)
S(dczid, mrs x1, dczid_el0)
S(wfi, wfi)
S(wfe, wfe; wfe)
S(daif, mrs x1, daif)
S(daifset, msr daifset, #2)
S(cntvct, mrs x1, cntvct_el0)
S(cntpct, mrs x1, cntpct_el0)
S(cntfrq, mrs x1, cntfrq_el0)
S(cntvctl, mrs x1, cntv_ctl_el0)
S(cntpctl, mrs x1, cntp_ctl_el0)
S(midr, mrs x1, midr_el1)
S(tpidrro_w, msr tpidrro_el0, x1)
S(fadd, fadd d0, d0, d0)
S(mrsfpcr, mrs x1, fpcr)
S(msrfpcr, msr fpcr, x1)
S(mrsfpsr, mrs x1, fpsr)
S(ldrsp, ldr x1, [sp])
S(ldrsp_misal, sub sp, sp, #8; ldr x1, [sp])
S(br, br x0)
S(adr, adr x1, .)
S(add3, add x1, x1, #1; add x1, x1, #1; add x1, x1, #1)
S(svc_ss, svc #1; add x1, x1, #1)
S(bl_adr, blr x0)
.global sn_adr2
sn_adr2: adr x1, .; mov x2, x30; brk #0x77
S(isr, mrs x1, isr_el1)
S(csselr, mrs x1, csselr_el1)
S(unalloc, mrs x1, S3_0_C1_C1_3)
S(impldef, mrs x1, S3_1_C15_C2_1)
S(irqwin, msr daifclr, #2; isb; nop; nop; msr daifset, #2)
S(wfi1, wfi)
S(mrsnzcv, mrs x1, nzcv; mrs x2, daif; mrs x3, spsel; mrs x4, currentel)
S(spsel_undef, mrs x1, sp_el0)
S(dcgva, .word 0xd50b7460)   // SYS #3, C7, C4, #3, x0 (DC GVA, MTE only)
S(sysl, .word 0xd52b7420)
// words that ARMv8.0 doesn't have, 8 bytes each
.global sn_none
sn_none: .word 0x55000000; brk #0x77; .word 0x54000010; brk #0x77; .word 0xd65f0bff; brk #0x77; .word 0xd61f081f; brk #0x77; .word 0xd63f081f; brk #0x77; .word 0xd50330ff; brk #0x77; .word 0xd4000005; brk #0x77; .word 0xd4200004; brk #0x77; .word 0xd50b7c20; brk #0x77; .word 0xd69f03c0; brk #0x77; .word 0xd5a00000; brk #0x77; .word 0xd503203e; brk #0x77; .word 0xd523201f; brk #0x77
.global sn_none_end
sn_none_end:
.balign 4096
.global snip_end
snip_end:

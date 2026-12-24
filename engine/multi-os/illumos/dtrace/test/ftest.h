/*
 * This file and its contents are supplied under the terms of the
 * Common Development and Distribution License ("CDDL"), version 1.0.
 * You may only use this file in accordance with the terms of version
 * 1.0 of the CDDL.
 *
 * A full copy of the text of the CDDL should have accompanied this
 * source.  A copy of the CDDL is also available via the Internet at
 * http://www.illumos.org/license/CDDL.
 */

/*
 * Test of fasttrap: this program traces itself.  Every function below is run
 * before and after its instructions are replaced by probes, and has to give the
 * same results.  Used for tests whose name starts with "pid".
 */

__asm__(
"	.text\n"
"	.macro	OUT reg; str \\reg, [x19], #8; .endm\n"
"	.macro	FN name; .globl \\name; .type \\name, @function; .balign 8\n\\name:\n .endm\n"
"	.macro	EN name; .size \\name, . - \\name; .globl \\name\\()_end\n\\name\\()_end:\n .endm\n"
	/* nine arguments, one of them on the stack, and a frame */
"FN ft_add9\n"
"	stp	x29, x30, [sp, #-32]!\n"
"	mov	x29, sp\n"
"	add	x0, x0, x7\n"
"	ldr	x9, [sp, #32]\n"
"	add	x0, x0, x9\n"
"	ldp	x29, x30, [sp], #32\n"
"	ret\n"
"EN ft_add9\n"
"FN ft_call9\n"
"	stp	x29, x30, [sp, #-32]!\n"
"	mov	x29, sp\n"
"	mov	x9, #109\n"
"	str	x9, [sp, #-16]!\n"
"	mov	x0, #101\n	mov x1, #102\n	mov x2, #103\n	mov x3, #104\n"
"	mov	x4, #105\n	mov x5, #106\n	mov x6, #107\n	mov x7, #108\n"
"	bl	ft_add9\n"
"	mov	sp, x29\n"
"	ldp	x29, x30, [sp], #32\n"
"	ret\n"
"EN ft_call9\n"
	/* returns through a ret, or by a tail call */
"FN ft_tail\n"
"	cbz	x0, 1f\n"
"	b	2f\n"
"2:	b	ft_leaf\n"
"1:	ret\n"
"EN ft_tail\n"
"FN ft_leaf\n"
"	add	x0, x0, #7\n"
"	ret\n"
"EN ft_leaf\n"
	/* everything that depends on its address, and some that doesn't */
"FN ft_insns\n"
"	stp	x29, x30, [sp, #-48]!\n"
"	mov	x29, sp\n"
"	stp	x19, x20, [sp, #16]\n"
"	str	x21, [sp, #32]\n"
"	mov	x19, x0\n"
"	adr	x1, .\n	OUT x1\n"
"	adr	x1, ft_leaf + 1\n	OUT x1\n"
"	adrp	x1, ft_insns\n	OUT x1\n"
"	adrp	x1, buf + 0x100000\n	OUT x1\n"
"	ldr	x1, ft_lit\n	OUT x1\n"
"	mov	x1, #-1\n"
"	ldr	w1, ft_lit\n	OUT x1\n"
"	ldrsw	x1, ft_lit\n	OUT x1\n"
"	ldr	xzr, ft_lit\n"
"	movi	v0.16b, #0xff\n"
"	movi	v31.16b, #0x5a\n"
"	ldr	s0, ft_lit\n	str q0, [x19], #16\n"
"	ldr	d0, ft_lit\n	str q0, [x19], #16\n"
"	ldr	q17, ft_lit\n	str q17, [x19], #16\n"
"	str	q31, [x19], #16\n"
"	prfm	pldl1keep, ft_lit\n"
	/* all conditions with all flags */
"	mov	x20, #0\n"
"1:	lsl	x1, x20, #28\n"
"	mov	x2, #0\n"
"	.irp	c, eq, ne, cs, cc, mi, pl, vs, vc, hi, ls, ge, lt, gt, le, al, nv\n"
"	msr	nzcv, x1\n"
"	b.\\c	11f\n"
"	orr	x2, x2, #1\n"
"11:	lsl	x2, x2, #1\n"
"	.endr\n"
"	mrs	x3, nzcv\n"
"	add	x2, x2, x3\n"
"	OUT	x2\n"
"	add	x20, x20, #1\n"
"	cmp	x20, #16\n"
"	b.ne	1b\n"
"	mov	x2, #0\n"
"	.irp	v, 0, 1, 0x100000000, 0x8\n"
"	mov	x1, #\\v\n"
"	.irp	i, cbz, cbnz\n"
"	\\i	x1, 11f\n	orr x2, x2, #1\n11: lsl x2, x2, #1\n"
"	\\i	w1, 11f\n	orr x2, x2, #1\n11: lsl x2, x2, #1\n"
"	.endr\n"
"	.irp	i, tbz, tbnz\n"
"	\\i	x1, #32, 11f\n	orr x2, x2, #1\n11: lsl x2, x2, #1\n"
"	\\i	x1, #3, 11f\n	orr x2, x2, #1\n11: lsl x2, x2, #1\n"
"	.endr\n"
"	.endr\n"
"	cbz	xzr, 11f\n	orr x2, x2, #1\n11:\n"
"	OUT	x2\n"
	/* calls and jumps */
"	mov	x0, #1\n"
"	bl	ft_leaf\n"
"	adrp	x30, ft_leaf\n	add x30, x30, :lo12:ft_leaf\n"
"	blr	x30\n"
"	adr	x21, ft_leaf\n"
"	blr	x21\n"
"	OUT	x0\n	OUT x30\n"
"	adr	x1, 2f\n	br x1\n"
"	OUT	x1\n"
"2:	adr	x1, 3f\n	ret x1\n"
"	OUT	x1\n"
"3:	mov	x1, #3\n"
"4:	sub	x1, x1, #1\n"
"	cbnz	x1, 4b\n"
	/* others */
"	mov	x1, #0x1234\n	mov x2, #0x77\n	madd x3, x1, x2, x1\n	OUT x3\n"
"	adds	x3, x1, x2, lsl #50\n	mrs x3, nzcv\n	OUT x3\n"
"	ldp	x1, x2, [x19, #-16]\n	eor x1, x1, x2, ror #3\n	OUT x1\n"
"	mov	x3, sp\n	sub sp, sp, #32\n	str x3, [sp, #8]\n	ldr x4, [sp, #8]\n	add sp, sp, #32\n	sub x4, x4, x3\n	OUT x4\n"
"	scvtf	d1, x1\n	fmul d1, d1, d0\n	fsqrt d1, d1\n	str q1, [x19], #16\n"
"	mrs	x1, tpidr_el0\n	OUT x1\n"
"	nop\n	hint #34\n	dmb ish\n	isb\n	paciasp\n	autiasp\n"
"	sub	x0, x19, x0\n"
"	mov	x0, x19\n"
"	ldr	x21, [sp, #32]\n"
"	ldp	x19, x20, [sp, #16]\n"
"	ldp	x29, x30, [sp], #48\n"
"	ret\n"
"EN ft_insns\n"
"	.balign	16\n"
"ft_lit:	.quad	0x0123456789abcdef, 0xfedcba9876543210\n"
	/* a loop to be interrupted by signals */
"FN ft_loop\n"
"	mov	x1, #0\n"
"1:	add	x1, x1, x0\n"
"	eor	x1, x1, x1, ror #7\n"
"	stp	x1, x0, [sp, #-16]!\n"
"	ldp	x1, x0, [sp], #16\n"
"	subs	x0, x0, #1\n"
"	b.ne	1b\n"
"	mov	x0, x1\n"
"	ret\n"
"EN ft_loop\n"
	/* faults: a load from x0, and a literal below the program */
"FN ft_segv\n"
"	mov	x1, x0\n"
"	ldr	x0, [x1]\n"
"	ldr	x0, . - 0x90000\n"
"	mov	x0, #5\n"
"	ret\n"
"EN ft_segv\n"
	/* what ld and dtrace -G make of the USDT probes "hit" and "plain" */
"FN ft_usdt\n"
"	stp	x29, x30, [sp, #-32]!\n"
"	mov	x29, sp\n"
"	mov	x9, #209\n	stp x9, x9, [sp, #-32]!\n	mov x9, #210\n	str x9, [sp, #8]\n"
"	mov	x0, #200\n	mov x1, #201\n	mov x2, #202\n	mov x3, #203\n"
"	mov	x4, #204\n	mov x5, #205\n	mov x6, #206\n	mov x7, #207\n"
".globl ft_hit\nft_hit:	nop\n"
"	mov	x0, #300\n	mov x1, #301\n"
".globl ft_plain\nft_plain:	nop\n"
"	mov	x0, #0\n"
".globl ft_isen\nft_isen:	nop\n"
"	mov	x9, x0\n	mov x0, #0\n	str x9, [x29, #16]\n"
"	bl	ft_usdt2\n"
"	ldr	x9, [x29, #16]\n"
"	add	x0, x0, x9, lsl #1\n"
"	mov	sp, x29\n"
"	ldp	x29, x30, [sp], #32\n"
"	ret\n"
"ft_usdt2:	nop\n"
".globl ft_isen2\nft_isen2:	ret\n"		/* a tail call */
"	mov	x0, #100\n"				/* not to be reached */
"	ret\n"
"EN ft_usdt\n"
	/* gives the handler the kernel's arguments, then goes back */
"ft_handler:\n"
"	mov	x19, x2\n"
"	bl	ft_signal\n"
"	mov	x0, #1\n	mov x1, x19\n	svc #100\n	brk #1\n"
"ft_fork:	svc #142\n	mov x0, x1\n	ret\n"
);
extern char ft_add9[], ft_add9_end[], ft_tail[], ft_tail_end[], ft_insns[], ft_insns_end[], ft_loop[], ft_loop_end[], ft_segv[], ft_segv_end[],
	ft_usdt[], ft_usdt_end[], ft_hit[], ft_plain[], ft_isen[], ft_isen2[], ft_handler[];
long ft_call9(void), ft_fork(long, long);
DEFSYS(sys_sigaction, 98) DEFSYS(sys_setitimer, 158)

static long ft_sigs, ft_badpc, ft_lastpc, ft_faddr; static u64 ft_tp;
__attribute__((used)) void ft_signal(int sig, long *info, long *uc) {
	long pc = uc[8 + 32];			/* uc_mcontext.gregs[REG_PC] */
	ft_sigs++; ft_lastpc = pc;
	if ((u64)pc < (u64)ft_add9 || (u64)pc >= (u64)__bss_start) ft_badpc++;
	if (sig == 11) { ft_faddr = info[2]; uc[8 + 32] = pc + 4; }
}
static void ft_catch(int sig) {
	struct { int flags; void *h; u32 mask[4]; } sa = { 0xc, ft_handler, { 0 } };
	long r = sys_sigaction(sig, (long)&sa, 0, 0, 0, 0); if (r < 0) die("sigaction", r);
}
static void ft_timer(int us) { long it[4] = { 0, us, 0, us }; long r = sys_setitimer(0, (long)it, 0, 0, 0, 0); if (r < 0) die("setitimer", r); }

static u64 ft_ref[128], ft_out[128], ft_sum, ft_n;
static void ft_run(int first, int ms) {
	u64 *o = first ? ft_ref : ft_out, n, i, s; int bad = 0;
	str("  ft_call9 "); snum(ft_call9()); str(", ft_tail(0) "); snum(((long (*)(long))ft_tail)(0)); str(", ft_tail(1) "); snum(((long (*)(long))ft_tail)(1));
	str(", ft_usdt "); snum(((long (*)(void))ft_usdt)()); ch('\n');
	n = ((u64 *(*)(u64 *))ft_insns)(o) - o;
	if (first) ft_n = n;
	for (i = 0; i < n; i++) if (o[i] != ft_ref[i]) { bad++; str("  ft_insns: result "); num(i, 10, 0); str(" is 0x"); num(o[i], 16, 0); str(" instead of 0x"); num(ft_ref[i], 16, 0); ch('\n'); }
	str("  ft_insns: "); num(n, 10, 0); str(" results, "); num(bad + (n != ft_n), 10, 0); str(" wrong\n");
	ft_sigs = ft_badpc = 0; ft_timer(10000);
	s = ((u64 (*)(u64))ft_loop)(20000); ft_timer(0);
	if (first) ft_sum = s;
	str("  ft_loop: "); str(s == ft_sum ? "same" : "WRONG"); str(" sum, "); snum(ft_sigs); str(" signals, "); snum(ft_badpc); str(" with a wrong pc\n");
	s = ((u64 (*)(u64))ft_segv)(0x123450); str("  ft_segv: returns "); snum(s); str(", last fault at ft_segv+"); snum(ft_lastpc - (long)ft_segv); str(", address ft_segv-0x"); num((long)ft_segv - ft_faddr, 16, 0); ch('\n');
}

struct probespec { int pid, type; char func[128], mod[64]; u64 pc, size, noffs, offs[512]; };
static struct probespec ps;
static void ft_probe(int fd, int type, const char *name, char *f, char *end, int o1, int o2) {
	long r; u64 i;
	memset(&ps, 0, sizeof (ps)); ps.pid = sys_getpid(0, 0, 0, 0, 0, 0); ps.type = type; memcpy(ps.func, name, len(name)); memcpy(ps.mod, "a.out", 5);
	ps.pc = (u64)f; ps.size = end - f;
	if (type == 3) for (i = 0; i < ps.size / 4; i++) ps.offs[ps.noffs++] = i * 4;
	else { ps.offs[ps.noffs++] = o1; if (o2 > o1) ps.offs[ps.noffs++] = o2; }
	if ((r = sys_ioctl(fd, ((long)'m' << 24) | ('r' << 16) | ('f' << 8) | 1, (long)&ps, 0, 0, 0)) < 0) die(name, r);
}
/* the DOF that dtrace -G would put in the program */
static struct {
	u8 ident[16]; u32 flags, hdrsize, secsize, secnum; u64 secoff, loadsz, filesz, pad;
	struct { u32 type, align, flags, entsize; u64 off, size; } sec[6];
	struct { u32 strtab, probes, prargs, proffs, name, attr[5], prenoffs, pad; } prov;
	struct { u64 addr; u32 func, name, nargv, xargv, argidx, offidx; u8 nargc, xargc; u16 noffs; u32 enoffidx; u16 nenoffs, pad1; u32 pad2; } probe[2];
	u32 offs[2], enoffs[2]; u8 args[8]; char str[128];
} dof __attribute__((aligned(8)));
static void ft_usdt_dof(void) {
	static const char st[128] = "\0mini\0ft_usdt\0hit\0plain\0int\0int\0int\0int\0int\0int\0int\0int\0int\0int\0int"; long fd, r; int i;
	struct { char mod[64]; u64 addr, dof; } h = { "a.out", 0, (u64)&dof };
	static const u8 id[16] = { 0x7f, 'D', 'O', 'F', 2, 1, 2, 2, 8, 8 };
	memcpy(dof.ident, id, 16); dof.hdrsize = 64; dof.secsize = 32; dof.secnum = 6; dof.secoff = 64; dof.loadsz = dof.filesz = sizeof (dof);
#define	SEC(i, t, a, e, m) { dof.sec[i].type = t; dof.sec[i].align = a; dof.sec[i].flags = 1; dof.sec[i].entsize = e; dof.sec[i].off = (u64)&dof.m - (u64)&dof; dof.sec[i].size = sizeof (dof.m); }
	SEC(0, 8, 1, 0, str) SEC(1, 15, 4, 0, prov) SEC(2, 16, 8, sizeof (dof.probe[0]), probe) SEC(3, 17, 1, 1, args) SEC(4, 18, 4, 4, offs) SEC(5, 26, 4, 4, enoffs)
	memcpy(dof.str, st, 128);
	dof.prov.strtab = 0; dof.prov.probes = 2; dof.prov.prargs = 3; dof.prov.proffs = 4; dof.prov.prenoffs = 5; dof.prov.name = 1;
	for (i = 0; i < 5; i++) dof.prov.attr[i] = 0x05050500;
	for (i = 0; i < 2; i++) { dof.probe[i].addr = (u64)ft_usdt; dof.probe[i].func = 6; dof.probe[i].nargv = dof.probe[i].xargv = 24; dof.probe[i].offidx = i; dof.probe[i].noffs = 1; }
	dof.probe[0].name = 14; dof.probe[0].nargc = 10; dof.probe[0].xargc = 4; dof.probe[0].nenoffs = 2;
	dof.probe[1].name = 18; dof.probe[1].nargc = 2; dof.probe[1].xargc = 2; dof.probe[1].argidx = 4;
	dof.args[0] = 3; dof.args[1] = 1; dof.args[2] = 9; dof.args[3] = 8; dof.args[4] = 0; dof.args[5] = 1;
	dof.offs[0] = ft_hit - ft_usdt; dof.offs[1] = ft_plain - ft_usdt; dof.enoffs[0] = ft_isen - ft_usdt; dof.enoffs[1] = ft_isen2 - ft_usdt;
	if ((fd = sys_openat(AT_FDCWD, (long)"/devices/pseudo/dtrace@0:helper", 2, 0, 0, 0)) < 0) { die("helper", fd); return; }
	if ((r = sys_ioctl(fd, ((long)'d' << 24) | ('t' << 16) | ('h' << 8) | 3, (long)&h, 0, 0, 0)) < 0) die("add dof", r); else { str("  helper generation "); snum(r); ch('\n'); }
	(void) sys_close(fd, 0, 0, 0, 0, 0);
}
static void ft_setup(int ms) {
	long fd = sys_openat(AT_FDCWD, (long)"/devices/pseudo/fasttrap@0:fasttrap", 2, 0, 0, 0), r;
	if (fd < 0) { die("fasttrap", fd); return; }
	if (ft_tp == 0) {
		/* what libc has right before the thread pointer: the scratch space */
		if ((r = sys_mmap(0, 65536, 7, 0x102, -1, 0)) < 0) { die("mmap", r); return; }
		ft_tp = r + 4096; __asm__ __volatile__("msr tpidr_el0, %0" : : "r" (ft_tp));
		ft_catch(14); ft_catch(11); str("  not traced:\n"); ft_run(1, ms);
		ft_usdt_dof();
	}
	ft_probe(fd, 1, "ft_add9", ft_add9, ft_add9_end, 0, 0); ft_probe(fd, 2, "ft_add9", ft_add9, ft_add9_end, 24, 0);
	ft_probe(fd, 1, "ft_tail", ft_tail, ft_tail_end, 0, 0); ft_probe(fd, 2, "ft_tail", ft_tail, ft_tail_end, 8, 12);
	ft_probe(fd, 3, "ft_insns", ft_insns, ft_insns_end, 0, 0); ft_probe(fd, 3, "ft_loop", ft_loop, ft_loop_end, 0, 0);
	ft_probe(fd, 3, "ft_segv", ft_segv, ft_segv_end, 0, 0);
	(void) sys_close(fd, 0, 0, 0, 0, 0);
}
static void ft_forked(void) {
	if (ft_fork(0, 0) == 0) return;
	str("  child "); snum(sys_getpid(0, 0, 0, 0, 0, 0)); str(": text of ft_add9 0x"); num(*(u32 *)ft_add9, 16, 0); str(", ft_call9 "); snum(ft_call9()); str(", ft_usdt "); snum(((long (*)(void))ft_usdt)()); ch('\n');
	(void) sys_exit(0, 0, 0, 0, 0, 0);
}

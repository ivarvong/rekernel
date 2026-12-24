// FreeBSD: a debugger's single steps, breakpoints and watchpoints, and the faults a program sees.
#include <sys/types.h>
#include <sys/ptrace.h>
#include <sys/wait.h>
#include <machine/reg.h>
#include <signal.h>
#include <setjmp.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>
static sigjmp_buf jb; static volatile int got; static void *volatile addr;
static void on(int s, siginfo_t *i, void *c) { got = s; addr = i->si_addr; siglongjmp(jb, 1); }
#define CATCH(code) ({ got = 0; addr = 0; if (!sigsetjmp(jb, 1)) { code; } got; })
static volatile unsigned long watched[2];
__attribute__((noinline)) int target(int x) { __asm__ volatile("add %w0, %w0, #1" : "+r"(x)); return x; }
static int child(void) { ptrace(PT_TRACE_ME, 0, 0, 0); raise(SIGSTOP); __asm__ volatile("mov x9, #0; add x9, x9, #1; add x9, x9, #1" ::: "x9"); target(1); watched[1] = 5; _exit(7); }
int main(void) {
    setvbuf(stdout, 0, _IONBF, 0); int st, n = 0; struct reg r; pid_t p = fork(); if (!p) child(); waitpid(p, &st, 0); unsigned long last = 0; int next = 0;
    while (n < 100 && !ptrace(PT_STEP, p, (caddr_t)1, 0)) { waitpid(p, &st, 0); if (!WIFSTOPPED(st)) break; ptrace(PT_GETREGS, p, (caddr_t)&r, 0); n++; next += r.elr == last + 4; last = r.elr; }
    printf("single step: %d stops, %d of them at the next instruction: %s\n", n, next, n > 20 && next > 10 ? "works" : "WRONG"); if (WIFSTOPPED(st)) { ptrace(PT_KILL, p, 0, 0); waitpid(p, &st, 0); }
    for (int w = 0; w < 2; w++) { p = fork(); if (!p) child(); waitpid(p, &st, 0); struct dbreg d; memset(&d, 0, sizeof d); int e = ptrace(PT_GETDBREGS, p, (caddr_t)&d, 0);
        printf("the kernel finds %d breakpoints and %d watchpoints; ", d.db_nbkpts, d.db_nwtpts);
        if (w) { d.db_watchregs[0].dbw_addr = (unsigned long)&watched[1]; d.db_watchregs[0].dbw_ctrl = 0xff << 5 | 2 << 3 | 2 << 1 | 1; } else { d.db_breakregs[0].dbr_addr = (unsigned long)target; d.db_breakregs[0].dbr_ctrl = 0xf << 5 | 2 << 1 | 1; }
        e |= ptrace(PT_SETDBREGS, p, (caddr_t)&d, 0); ptrace(PT_CONTINUE, p, (caddr_t)1, 0); waitpid(p, &st, 0); if (WIFSTOPPED(st)) ptrace(PT_GETREGS, p, (caddr_t)&r, 0);
        printf("a hardware %s: %s\n", w ? "watchpoint" : "breakpoint", !e && WIFSTOPPED(st) && WSTOPSIG(st) == SIGTRAP && (w || r.elr == (unsigned long)target) ? "works" : "WRONG"); if (WIFSTOPPED(st)) { ptrace(PT_KILL, p, 0, 0); waitpid(p, &st, 0); } }
    struct sigaction a; memset(&a, 0, sizeof a); a.sa_sigaction = on; a.sa_flags = SA_SIGINFO; sigaction(SIGSEGV, &a, 0); sigaction(SIGBUS, &a, 0); sigaction(SIGILL, &a, 0);
    int s = CATCH(__asm__ volatile("stp xzr, xzr, [%0]" :: "r"(0x10ul))); printf("STP to 0x10: signal %d at %p: %s\n", s, addr, s == SIGSEGV && addr == (void *)0x10 ? "right" : "WRONG");
    s = CATCH(__asm__ volatile("str q0, [%0]" :: "r"(0x20ul))); printf("STR Q to 0x20: signal %d at %p: %s\n", s, addr, s == SIGSEGV && addr == (void *)0x20 ? "right" : "WRONG");
    s = CATCH(__asm__ volatile("mov x9, sp; sub x10, x9, #8; mov sp, x10; ldr x11, [sp]; mov sp, x9" ::: "x9", "x10", "x11", "memory")); printf("a load by a misaligned SP: signal %d: %s\n", s, s == SIGBUS ? "right" : "WRONG");
    return 0;
}

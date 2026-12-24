// SPDX-License-Identifier: MIT
// PID 1 on a stock Linux kernel (Alpine's linux-virt): what programs see of the processor's gaps. Static, no libc start files needed beyond glibc's.
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <signal.h>
#include <setjmp.h>
#include <errno.h>
#include <fcntl.h>
#include <stdint.h>
#include <elf.h>
#include <sys/mman.h>
#include <sys/mount.h>
#include <sys/ptrace.h>
#include <sys/prctl.h>
#include <sys/reboot.h>
#include <sys/uio.h>
#include <sys/user.h>
#include <sys/wait.h>
#include <sys/stat.h>
struct user_hwdebug_state { uint32_t dbg_info, pad; struct { uint64_t addr; uint32_t ctrl, pad; } dbg_regs[16]; };
static sigjmp_buf jb; static volatile int got; static void on(int s) { got = s; siglongjmp(jb, 1); }
#define CATCH(code) ({ got = 0; if (!sigsetjmp(jb, 1)) { code; } got; })
static void sig(void) { struct sigaction a = { .sa_handler = on }; sigaction(SIGSEGV, &a, 0); sigaction(SIGBUS, &a, 0); sigaction(SIGILL, &a, 0); sigaction(SIGTRAP, &a, 0); }
__attribute__((noinline)) int target(int x) { asm volatile("add %w0, %w0, #1; add %w0, %w0, #0" : "+r"(x)); return x; }
static volatile uint64_t watched;
static void regs(pid_t p, struct user_regs_struct *r) { struct iovec v = { r, sizeof *r }; ptrace(PTRACE_GETREGSET, p, NT_PRSTATUS, &v); }
static void step(void) { pid_t p = fork(); if (!p) { ptrace(PTRACE_TRACEME, 0, 0, 0); raise(SIGSTOP); asm volatile("mov x9, #0; add x9, x9, #1; add x9, x9, #1; add x9, x9, #1; add x9, x9, #1" ::: "x9"); _exit(7); }
    int st; waitpid(p, &st, 0); struct user_regs_struct r; uint64_t last = 0; int n = 0, jumps = 0; while (n < 200) { regs(p, &r); last = r.pc; if (ptrace(PTRACE_SINGLESTEP, p, 0, 0)) break; waitpid(p, &st, 0); n++; if (WIFEXITED(st)) break; regs(p, &r); if (r.pc != last + 4) jumps++; }
    printf("1. PTRACE_SINGLESTEP, up to 200 steps: %d stops before the program %s\n", WIFEXITED(st) ? n - 1 : n, WIFEXITED(st) ? n < 6 ? "ran to its end: single step does not work" : "ended: works" : "was stopped by us: works"); if (!WIFEXITED(st)) { kill(p, SIGKILL); waitpid(p, &st, 0); } }
static void hwbreak(void) { for (int w = 0; w < 2; w++) { pid_t p = fork(); if (!p) { ptrace(PTRACE_TRACEME, 0, 0, 0); raise(SIGSTOP); target(1); watched = 5; _exit(7); } int st; waitpid(p, &st, 0); struct user_hwdebug_state h; memset(&h, 0, sizeof h); struct iovec v = { &h, sizeof h }; int rc = ptrace(PTRACE_GETREGSET, p, w ? NT_ARM_HW_WATCH : NT_ARM_HW_BREAK, &v); int slots = rc ? -1 : h.dbg_info & 255;
        memset(&h, 0, sizeof h); h.dbg_regs[0].addr = w ? (uint64_t)&watched : (uint64_t)target; h.dbg_regs[0].ctrl = (w ? 0xff << 5 | 2 << 3 : 0xf << 5) | 2 << 1 | 1; v.iov_base = &h; v.iov_len = 8 + 16; rc = ptrace(PTRACE_SETREGSET, p, w ? NT_ARM_HW_WATCH : NT_ARM_HW_BREAK, &v); int e = errno; ptrace(PTRACE_CONT, p, 0, 0); waitpid(p, &st, 0);
        printf("2. hardware %s: Linux finds %d, set: %s, then the program %s\n", w ? "watchpoint" : "breakpoint", slots, rc ? strerror(e) : "ok", WIFSTOPPED(st) ? "stopped at it: works" : "ran past it without a stop"); if (!WIFEXITED(st)) { kill(p, SIGKILL); waitpid(p, &st, 0); } } }
static void sp(void) { int s = CATCH(asm volatile("mov x9, sp; sub x10, x9, #8; mov sp, x10; ldr x11, [sp]; mov sp, x9" ::: "x9", "x10", "x11", "memory")); printf("3. a load by a misaligned stack pointer: %s (hardware: SIGBUS)\n", s ? strsignal(s) : "no signal"); }
static int put(const char *f, const char *s);
static void huge(void) { put("/sys/kernel/mm/transparent_hugepage/enabled", "always"); size_t M = 2 << 20; char *a = mmap(0, 3 * M, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0), *b = (char *)(((uintptr_t)a + M - 1) & -M); 
    memset(b, 7, M); char l[256]; FILE *f = fopen("/proc/self/smaps", "r"); long kb = 0, t; while (f && fgets(l, 256, f)) if (sscanf(l, "AnonHugePages: %ld", &t) == 1) kb += t; if (f) fclose(f);
    int wrote = 0; mprotect(b, M, PROT_READ); for (size_t o = 0; o < M; o += 4096) wrote += CATCH(((volatile char *)b)[o] = 9) == 0; mprotect(b, M, PROT_READ | PROT_WRITE); memset(b, 7, M); madvise(b, M, MADV_DONTNEED); int old = 0; for (size_t o = 0; o < M; o += 4096) old += ((volatile char *)b)[o] == 7;
    memset(b, 7, M); int seen = 0; munmap(b, M); for (size_t o = 0; o < M; o += 4096) seen += CATCH((void)((volatile char *)b)[o]) == 0;
    printf("4. a 2 MB huge page (%ld kB huge): after mprotect(PROT_READ) %d of 512 pages can still be written; after MADV_DONTNEED %d still hold the old data; after munmap %d can still be read (hardware: 0, 0, 0)\n", kb, wrote, old, seen); }
static void tagged(int tag) { char *a = mmap((void *)0x70000000, 4096, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED, -1, 0); int bad = 0, up[2], dn[2]; pipe(up); pipe(dn); strcpy(a, "nobody"); pid_t p = fork(); strcpy(a, p ? "parent's secret" : "child's secret"); char *q = (char *)((uint64_t)a | (uint64_t)tag << 56); char c; char last[32] = "";
    for (int i = 0; i < 200; i++) { if (p) { write(dn[1], &c, 1); read(up[0], &c, 1); } else { read(dn[0], &c, 1); } char s[32]; for (int k = 0; k < 32; k++) s[k] = ((volatile char *)q)[k]; if (strcmp(s, p ? "parent's secret" : "child's secret")) { bad++; memcpy(last, s, 32); } if (!p) write(up[1], &c, 1); }
    if (!p) _exit(bad > 255 ? 255 : bad); int st; waitpid(p, &st, 0); printf("5. the same address in two processes, read through a pointer with top byte 0x%02x: %d of 200 reads in the parent and %d of 200 in the child gave the other process's memory%s%s\n", tag, bad, WEXITSTATUS(st), bad ? ", for example: " : "", last); }
static int put(const char *f, const char *s) { int d = open(f, O_WRONLY | O_APPEND); if (d < 0) return -1; int r = write(d, s, strlen(s)); close(d); return r; }
static void uprobe(void) { mount("t", "/sys/kernel/tracing", "tracefs", 0, 0); extern char __executable_start[]; char s[200]; snprintf(s, 200, "p:t /init:0x%lx\n", (unsigned long)((char *)target - __executable_start)); int r = put("/sys/kernel/tracing/uprobe_events", s); int e = errno; r = r < 0 ? r : put("/sys/kernel/tracing/events/uprobes/t/enable", "1"); if (r < 0) { printf("6. uprobe: could not be set: %s\n", strerror(e)); return; }
    pid_t p = fork(); if (!p) { signal(SIGSEGV, SIG_DFL); signal(SIGILL, SIG_DFL); signal(SIGTRAP, SIG_DFL); signal(SIGBUS, SIG_DFL); int n = 0; for (int i = 0; i < 10; i++) n += target(i); _exit(n == 55 ? 42 : 1); } int st = 0; for (int i = 0; i < 300 && !waitpid(p, &st, WNOHANG); i++) usleep(10000); if (!waitpid(p, &st, WNOHANG) && !st) { kill(p, SIGKILL); waitpid(p, &st, 0); printf("(killed after 3 s) "); } put("/sys/kernel/tracing/events/uprobes/t/enable", "0"); char l[300]; int hits = 0; FILE *f = fopen("/sys/kernel/tracing/trace", "r"); while (f && fgets(l, 300, f)) if (!strstr(l, "#") && strstr(l, " t: ")) hits++; if (f) fclose(f);
    printf("6. a uprobe on a function that is called 10 times: %d hits, the program %s\n", hits, WIFEXITED(st) && WEXITSTATUS(st) == 42 ? "ended well" : WIFSIGNALED(st) ? strsignal(WTERMSIG(st)) : "ended with a wrong result"); }
int main(void) { mkdir("/proc", 0755); mount("p", "/proc", "proc", 0, 0); mkdir("/sys", 0755); mount("s", "/sys", "sysfs", 0, 0); int c = open("/dev/console", O_RDWR); if (c >= 0) { dup2(c, 0); dup2(c, 1); dup2(c, 2); } setvbuf(stdout, 0, _IONBF, 0); sig(); puts("== init");
    char l[300]; FILE *f = fopen("/proc/version", "r"); if (f && fgets(l, 300, f)) printf("%s", l); if (f) fclose(f); f = fopen("/proc/cpuinfo", "r"); while (f && fgets(l, 300, f)) if (strstr(l, "Features")) printf("%s", l); if (f) fclose(f);
    step(); hwbreak(); sp(); huge(); tagged(0); tagged(0x12); tagged(0x80); tagged(0xab); uprobe(); puts("== end"); reboot(RB_POWER_OFF); for (;;) pause(); }

// SPDX-License-Identifier: MIT
// What a Blood program does by way of the system or the C library, without Blood: it starts itself again, has a child, jumps out of functions, ends functions with a jump, and calls one that calls another before it has a frame.
#include <setjmp.h>
#include <sys/wait.h>
#include <unistd.h>
#define KEEP __attribute__((noinline))
static jmp_buf out; static sigjmp_buf again; static volatile unsigned long sum;
KEEP unsigned long work(unsigned long n) { for (unsigned long i = 0; i < n; i++) sum += i; return n; }
KEEP void inner(void) { work(3); longjmp(out, 1); }
KEEP void middle(void) { inner(); sum++; }
KEEP unsigned long outer(void) { if (!setjmp(out)) middle(); return work(4); }
KEEP unsigned long last(unsigned long n) { sum += n; return n + 2; }
KEEP unsigned long second(unsigned long n) { sum++; __attribute__((musttail)) return last(n + 1); }
KEEP unsigned long first(unsigned long n) { sum++; __attribute__((musttail)) return second(n + 1); }
/* sigsetjmp() calls setjmp() before it has moved the stack pointer. */
KEEP unsigned long saved(void) { return sigsetjmp(again, 1) + 7; }
KEEP unsigned long parent(unsigned long i) { return work(40) + i; }
KEEP unsigned long child(unsigned long i) { return work(40) + i; }
int main(int argc, char **argv) {
	char *how[] = {"self", "a", "b", "c", 0};
	outer();
	saved();
	for (int i = 0; i < 5; i++) first(i);
	if (argc < 3) { how[argc + 1] = 0; execv("/bin/self", how); return 1; }
	int who = fork();
	for (int i = 0; i < 400; i++) who ? parent(i) : child(i);
	if (who) wait(0);
	return 0;
}

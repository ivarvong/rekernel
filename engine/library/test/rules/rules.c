// SPDX-License-Identifier: MIT
// Programs that look at a rule from inside: what they are told, what is left in their registers and memory, and ways round it. Each prints one line for each finding.
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <linux/aio_abi.h>
#include <linux/filter.h>
#include <linux/openat2.h>
#include <linux/sched.h>
#include <linux/seccomp.h>
#include <netinet/in.h>
#include <pthread.h>
#include <sched.h>
#include <setjmp.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <sys/prctl.h>
#include <sys/ptrace.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/time.h>
#include <sys/uio.h>
#include <sys/un.h>
#include <sys/user.h>
#include <sys/utsname.h>
#include <sys/wait.h>
#include <time.h>
#include <ucontext.h>
#include <unistd.h>
#define is(name) (!strcmp(argv[1], name))
#define sys(...) (syscall(__VA_ARGS__) < 0 ? -errno : 0)
static char buf[1 << 20] __attribute__((aligned(4096)));
extern char here[];

// A call with known values in x0 to x28, and what is in them after it.
__attribute__((noinline)) static void raw(uint64_t *r) {
	register uint64_t *p asm("x29") = r;
	__asm__ volatile("ldp x0,x1,[x29]\nldp x2,x3,[x29,16]\nldp x4,x5,[x29,32]\nldp x6,x7,[x29,48]\nldp x8,x9,[x29,64]\nldp x10,x11,[x29,80]\nldp x12,x13,[x29,96]\nldp x14,x15,[x29,112]\nldp x16,x17,[x29,128]\n"
		"ldp x20,x21,[x29,160]\nldp x22,x23,[x29,176]\nldp x24,x25,[x29,192]\nldp x26,x27,[x29,208]\n.globl here\nhere: svc 0\n"
		"stp x0,x1,[x29]\nstp x2,x3,[x29,16]\nstp x4,x5,[x29,32]\nstp x6,x7,[x29,48]\nstp x8,x9,[x29,64]\nstp x10,x11,[x29,80]\nstp x12,x13,[x29,96]\nstp x14,x15,[x29,112]\nstp x16,x17,[x29,128]\n"
		"stp x20,x21,[x29,160]\nstp x22,x23,[x29,176]\nstp x24,x25,[x29,192]\nstp x26,x27,[x29,208]\n"
		:: "r"(p) : "x0","x1","x2","x3","x4","x5","x6","x7","x8","x9","x10","x11","x12","x13","x14","x15","x16","x17","x20","x21","x22","x23","x24","x25","x26","x27","memory","cc");
}
static int same(int nr, long a0, long a1, long a2, long want) {
	uint64_t r[28], w[28];
	for (int i = 0; i < 28; i++) r[i] = 0x1111111111111111ull * (i % 15 + 1) + i;
	r[0] = a0; r[1] = a1; r[2] = a2; r[8] = nr | 0x7700000000ull; // the kernel looks at 32 bits of the number
	memcpy(w, r, sizeof r); w[0] = want;
	raw(r);
	int bad = 0;
	for (int i = 0; i < 28; i++) if (i != 18 && i != 19 && r[i] != w[i]) { printf("x%d is %llx, not %llx\n", i, (long long)r[i], (long long)w[i]); bad++; }
	return bad;
}

// With a mark in x5, by which a rule knows it, and which libc's next call mustn't have.
static long marked(long nr) {
	register long x8 asm("x8") = nr, x0 asm("x0") = 0, x1 asm("x1") = 0, x2 asm("x2") = 0, x3 asm("x3") = 0, x4 asm("x4") = 0, x5 asm("x5") = 0x5157;
	__asm__ volatile("svc 0\nmov x5, 0" : "+r"(x0), "+r"(x1), "+r"(x2), "+r"(x3), "+r"(x4), "+r"(x5) : "r"(x8) : "memory", "cc");
	return x0;
}
static volatile int hits, wrong, deep, handlers; static volatile long want_x0; static volatile int want_x8;
static void look(int sig, siginfo_t *si, void *v) {
	ucontext_t *u = v;
	handlers++;
	if (u->uc_mcontext.pc == (uint64_t)here + 4) { hits++; if ((long)u->uc_mcontext.regs[0] != want_x0 || (int)u->uc_mcontext.regs[8] != want_x8 || u->uc_mcontext.regs[1] != 0x55) wrong++; }
	else if (u->uc_mcontext.pc == (uint64_t)look) deep++; // on top of another that hasn't begun
}
static void timers(void (*f)(int, siginfo_t *, void *), int us) {
	struct sigaction a = { .sa_sigaction = f, .sa_flags = SA_SIGINFO | SA_RESTART };
	sigaction(SIGALRM, &a, 0); sigaction(SIGUSR1, &a, 0);
	struct itimerval t = { { 0, us }, { 0, us } }; setitimer(ITIMER_REAL, &t, 0);
	timer_t id; struct sigevent e = { .sigev_notify = SIGEV_SIGNAL, .sigev_signo = SIGUSR1 }; timer_create(CLOCK_MONOTONIC, &e, &id);
	struct itimerspec s = { { 0, us * 1000 }, { 0, us * 1000 } }; timer_settime(id, 0, &s, 0);
}

static void *reader(void *p) { while (1) { memset(p, 'm', 8); syscall(SYS_read, 77, p, 5); } return 0; }
static volatile int stop; static char *name_; static const char *one_, *two_;
static void *flip(void *_) { for (int i = 0; !stop; i++) { memcpy(name_, i & 1 ? two_ : one_, 16); if (!(i & 2)) sched_yield(); } return 0; }
static void *evict(void *_) { for (int i = 0; !stop; i++) { memcpy(name_, i & 1 ? two_ : one_, 16); madvise((void *)((uintptr_t)name_ & -4096), 4096, MADV_DONTNEED); sched_yield(); } return 0; }
static char path_[64];
static void change(int s) { handlers++; if (handlers == 3) strcpy(path_, "/secret"); }
// The same call from one place, with its registers in the frame of a signal that interrupts it.
extern char again[];
__attribute__((noinline)) static long call4(long nr, long a, long b, long c, long d) {
	register long x8 asm("x8") = nr, x0 asm("x0") = a, x1 asm("x1") = b, x2 asm("x2") = c, x3 asm("x3") = d;
	__asm__ volatile(".globl again\nagain: svc 0" : "+r"(x0) : "r"(x8), "r"(x1), "r"(x2), "r"(x3) : "memory", "cc");
	return x0;
}
static struct open_how folder_ = { .flags = O_RDONLY | O_DIRECTORY };
static int which_;
static void other(int sig, siginfo_t *si, void *v) {
	unsigned long long *x = (void *)((ucontext_t *)v)->uc_mcontext.regs;
	if (((ucontext_t *)v)->uc_mcontext.pc != (uint64_t)again || handlers++) return;
	if (which_) x[1] = (long)"/box"; else { x[8] = SYS_openat2; x[1] = (long)"/box"; x[2] = (long)&folder_; x[3] = sizeof folder_; }
}
static void *later(void *_) { usleep(1000); strcpy(name_, "/fine"); write(open("/pipe", O_WRONLY), "hello", 5); return 0; }
static volatile int lis_ = -1;
static void *asks(void *_) {
	struct sock_filter f[] = { BPF_STMT(BPF_LD | BPF_W | BPF_ABS, 0), BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_openat, 0, 1), BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_USER_NOTIF), BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW) }; struct sock_fprog p = { 4, f };
	prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0); int l = syscall(SYS_seccomp, SECCOMP_SET_MODE_FILTER, SECCOMP_FILTER_FLAG_NEW_LISTENER, &p); lis_ = l < 0 ? -errno : l;
	if (l >= 0) { char b[8] = ""; int fd = syscall(SYS_openat, AT_FDCWD, path_, O_RDONLY); pread(fd, b, 6, 0); printf("open %s\n", b); } return 0;
}
static int closes(void *_) { return syscall(SYS_close_range, 100, ~0u, 2); }
static int aio(int op, int fd, void *to, int n) { // what io_submit() says, or else the call that it stands for
	aio_context_t c = 0; struct iocb b = { .aio_lio_opcode = op, .aio_fildes = fd, .aio_buf = (long)to, .aio_nbytes = n }, *l[] = { &b }; struct io_event e = { 0 };
	int r = sys(SYS_io_setup, 4, &c); if (r) return r;
	r = sys(SYS_io_submit, c, 1, l); if (!r) syscall(SYS_io_getevents, c, 1, 1, &e, 0); syscall(SYS_io_destroy, c); return r ? r : e.res;
}
static int secret(int fd) { char b[8] = ""; if (fd < 0) return 0; int n = pread(fd, b, 7, 0); close(fd); return n > 0 && !memcmp(b, "SECRET", 6); }
static int in(int dir) { return secret(openat(dir, "secret", O_RDONLY)); }
// A connected socket whose close() waits for a second, and a thread that takes its number away.
static int lazy_; static const char *how_;
static void *lets(void *_) { if (*how_ == 'c') close(lazy_); else if (*how_ == 'r') syscall(SYS_close_range, lazy_, lazy_, 0); else dup3(open(*how_ == 'd' ? "/tmp" : "/box", O_RDONLY), lazy_, 0); return 0; }
static pthread_t lazy(const char *how) {
	struct sockaddr_in a = { AF_INET, htons(700), { htonl(INADDR_LOOPBACK) } }; struct linger l = { 1, 1 }; static int s; int one = 1; pthread_t t;
	if (!s) { s = socket(AF_INET, SOCK_STREAM, 0); setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &one, 4); bind(s, (void *)&a, sizeof a); listen(s, 8); }
	lazy_ = socket(AF_INET, SOCK_STREAM, 0); connect(lazy_, (void *)&a, sizeof a); setsockopt(lazy_, SOL_SOCKET, SO_LINGER, &l, sizeof l); fcntl(lazy_, F_SETFL, O_NONBLOCK); while (write(lazy_, buf, sizeof buf) > 0); fcntl(lazy_, F_SETFL, 0);
	how_ = how; pthread_create(&t, 0, lets, 0); usleep(50000); return t;
}
static void answers(int nr, unsigned what) { // a filter for calls with 0x77 as the last argument
	struct sock_filter f[] = { BPF_STMT(BPF_LD | BPF_W | BPF_ABS, 0), BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, nr, 0, 3), BPF_STMT(BPF_LD | BPF_W | BPF_ABS, 56), BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, 0x77, 0, 1), BPF_STMT(BPF_RET | BPF_K, what), BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW) }; struct sock_fprog p = { 6, f };
	prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0); if (prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &p)) printf("(no filter) ");
}
static volatile int inside_, step_;
static void trapped(int s, siginfo_t *i, void *u) { inside_ = in(which_); ((ucontext_t *)u)->uc_mcontext.regs[0] = 0; }
static int moves(void *to) { int r = chdir(to); usleep(1000); return r; }
static int leaves(void *flags) { unshare((long)flags); chdir("/tmp"); return 0; }
static int stays(void *_) { chdir("/tmp"); which_ = open("/box", O_RDONLY); step_ = 1; usleep(40000); chdir("/"); close(which_); open("/tmp", O_RDONLY); step_ = 2; usleep(40000); return 0; }
static int kid(int (*f)(void *), const void *arg, int flags) { return clone(f, (char *)malloc(65536) + 65536, flags | SIGCHLD, (void *)arg); }
static int *late_, flags_; static void *slow(void *_) { waitpid(clone(moves, (char *)malloc(65536) + 65536, CLONE_VM | CLONE_VFORK | CLONE_PARENT_SETTID | flags_ | SIGCHLD, ".", late_), 0, 0); return 0; } // before its child runs, the kernel waits for the page that the number goes to

static sigjmp_buf out_; static void leap(int s) { siglongjmp(out_, 1); }
static long __attribute__((noinline)) one(long nr, long a, void *b, long n) { register long x8 __asm__("x8") = nr, x0 __asm__("x0") = a, x1 __asm__("x1") = (long)b, x2 __asm__("x2") = n; __asm__ volatile("svc 0" : "+r"(x0) : "r"(x8), "r"(x1), "r"(x2) : "memory"); return x0; }
int main(int argc, char **argv) {
	setvbuf(stdout, 0, _IOLBF, 0);
	if (is("regs")) { // with errors, results and data
		for (int i = 0; i < 100; i++) wrong += same(SYS_getpgid, 0, 0x55, 0x66, -EPERM) + same(SYS_getpriority, 0, 0x55, 0x66, 12345678901234);
		wrong += same(SYS_read, 77, (long)buf + 4090, 100, 11);
		printf("wrong %d data %s\n", wrong, buf + 4090);
	} else if (is("signals")) {
		want_x0 = -EPERM; want_x8 = SYS_getpgid;
		timers(look, 97);
		for (int i = 0; i < 40000; i++) wrong += same(SYS_getpgid, 0, 0x55, 0x66, -EPERM);
		printf("handlers %s hits %s deep %s wrong %d\n", handlers > 100 ? "many" : "few", hits > 100 ? "many" : hits ? "few" : "none", deep ? "some" : "none", wrong);
	} else if (is("data")) {
		struct utsname u; memset(&u, 'x', sizeof u); uname(&u); printf("uname %s [%s] %d\n", u.sysname, u.machine, u.domainname[64]);
		char *p = mmap(0, 3 << 12, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0); // never touched, and shorter than asked for
		long n = read(77, p + 4094, 5); printf("read %ld %.8s\n", n, p + 4094);
		printf("nowhere %d\n", sys(SYS_read, 77, 8, 5));
		mprotect(p, 4096, PROT_READ); printf("read only %d\n", sys(SYS_read, 77, p, 5));
		strcpy(p + 8192, "mine");
		if (!fork()) { read(77, p + 8192, 4); _exit(!!memcmp(p + 8192, "hell", 4)); }
		int s; wait(&s); printf("after a fork %d %s\n", s, p + 8192);
		printf("length 0: %d\n", sys(SYS_read, 77, p, 0));
	} else if (is("large")) { // over many pages, with signals in between
		timers(look, atoi(argv[2]));
		int bad = 0, parts = 0; for (int i = 0; i < 40; i++) { memset(buf, 0, 70000); long n = syscall(SYS_read, 77, buf, 70000); if (n <= 0 || n > 60000) { bad++; continue; } parts += n < 60000; for (int k = 0; k < 70000; k++) if (k < n ? buf[k] != 'a' + k % 23 : n == 60000 && buf[k]) { bad++; break; } }
		printf("bad %d parts %s handlers %s\n", bad, parts ? "some" : "none", handlers > 10 ? "many" : "few");
	} else if (is("forks")) { // children share the page that another thread is just being given data in
		char *p = mmap(0, 4096, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0); pthread_t t; pthread_create(&t, 0, reader, p); int bad = 0;
		for (int i = 0; i < 40; i++) { pid_t c = fork(); if (!c) { char a[8]; memcpy(a, p, 8); int n = 0; for (int k = 0; k < 3; k++) { sched_yield(); n += !!memcmp(a, p, 8); } _exit(!!n); } int s; waitpid(c, &s, 0); bad += !!s; }
		printf("bad %d\n", bad); _exit(0);
	} else if (is("nameless")) { // a descriptor from a call whose files aren't followed
		int d = syscall(SYS_open_tree, AT_FDCWD, "/", 0); printf("%d\n", secret(openat(d, "secret", O_RDONLY)));
	} else if (is("absent")) { // the name is in a page that nobody has looked at
		int fd = open("/data/names", O_RDWR | O_CREAT, 0600); memset(buf, 0, 1 << 14); strcpy(buf + 4096 - 4, "/secret"); strcpy(buf + 8192, "/fine"); write(fd, buf, 1 << 14); fsync(fd);
		for (int i = 0; i < 3; i++) { posix_fadvise(fd, 0, 0, POSIX_FADV_DONTNEED); char *p = mmap(0, 1 << 14, PROT_READ, MAP_SHARED, fd, 0); int a = open(p + 4092, O_RDONLY), e = errno, b = open(p + 8192, O_RDONLY); printf("secret %d %d fine %d\n", a, e, b > 0); munmap(p, 1 << 14); }
		printf("nowhere %d null %d\n", sys(SYS_openat, AT_FDCWD, 4096, 0), sys(SYS_openat, AT_FDCWD, 0, 0));
	} else if (is("names")) { // other ways to say it
		mkdir("/dir", 0755); int d = open("/dir", O_RDONLY), root = open("/", O_RDONLY); struct open_how h = { .flags = O_RDONLY }; char b[8] = "";
		chdir("/dir"); printf("relative %d ", sys(SYS_openat, AT_FDCWD, "../secret", 0)); printf("at %d ", sys(SYS_openat, d, "..//./secret", 0)); printf("root %d ", sys(SYS_openat, root, "secret", 0)); printf("openat2 %d ", sys(SYS_openat2, root, "secret", &h, sizeof h));
		printf("stat %d ", sys(SYS_statx, AT_FDCWD, "/secret", 0, STATX_ALL, buf)); printf("exec %d ", sys(SYS_execve, "/secret", 0, 0)); printf("truncate %d ", sys(SYS_truncate, "/secret", 0)); printf("rename %d ", sys(SYS_renameat2, AT_FDCWD, "/fine", AT_FDCWD, "/secret", 0)); printf("handle %d\n", sys(SYS_name_to_handle_at, AT_FDCWD, "/secret", buf, buf + 100, 0));
		printf("link to it %d ", sys(SYS_symlinkat, "/secret", AT_FDCWD, "/link")); symlink("/", "/all"); printf("link above it %d ", secret(open("/all/secret", O_RDONLY))); printf("proc %d ", secret(open("/proc/self/root/secret", O_RDONLY))); link("/dir", "/x"); printf("cwd %d\n", secret(open("/proc/self/cwd/../secret", O_RDONLY)));
	} else if (is("race")) { // another thread changes the name after the check
		int got = 0, fine = 0, told = 0; pthread_t t; name_ = buf; one_ = "/fine\0         "; two_ = "/secret\0       "; memcpy(buf, one_, 16);
		pthread_create(&t, 0, flip, 0);
		for (int i = 0; i < 20000; i++) { int fd = open(name_, O_RDONLY); if (fd < 0) told++; else if (secret(fd)) got++; else fine++; if (!(i & 7)) sched_yield(); }
		stop = 1; pthread_join(t, 0); printf("secret %d told %s fine %s\n", got, told > 100 ? "many" : "few", fine > 100 ? "many" : "few");
	} else if (is("race2")) { // openat2 reads its flags before the name, and here from a page that comes from the disk
		int fd = open("/data/how", O_RDWR | O_CREAT, 0600), got = 0, fine = 0, told = 0; memset(buf, 0, 8192); write(fd, buf, 8192); fsync(fd); pthread_t t;
		char *how = mmap(0, 4096, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0); name_ = buf + 8192; one_ = "/fine\0         "; two_ = "/secret\0       "; memcpy(name_, one_, 16);
		pthread_create(&t, 0, flip, 0);
		for (int i = 0; i < 400; i++) { madvise(how, 4096, MADV_DONTNEED); posix_fadvise(fd, 0, 0, POSIX_FADV_DONTNEED); int f = syscall(SYS_openat2, AT_FDCWD, name_, how, sizeof(struct open_how)); if (f < 0) told++; else if (secret(f)) got++; else fine++; }
		stop = 1; pthread_join(t, 0); printf("secret %d told %s fine %s\n", got, told > 10 ? "many" : "few", fine > 10 ? "many" : "few");
	} else if (is("restart")) { // the kernel makes an interrupted call again, and by then its name is another
		mkfifo("/pipe", 0600); strcpy(path_, "/pipe"); struct sigaction a = { .sa_handler = change, .sa_flags = SA_RESTART }; sigaction(SIGALRM, &a, 0);
		struct itimerval t = { { 0, 1000 }, { 0, 1000 } }; setitimer(ITIMER_REAL, &t, 0);
		int fd = open(path_, O_RDONLY); printf("%d %s after %d\n", fd, fd < 0 ? strerror(errno) : "opened", handlers);
	} else if (is("names2")) { // names that mean something else to the kernel than they look
		int box = open("/box", O_RDONLY); struct open_how h = { .flags = O_RDONLY, .resolve = RESOLVE_IN_ROOT };
		printf("in root %d ", sys(SYS_openat2, box, "/secret", &h, sizeof h)); printf("and up %d ", sys(SYS_openat2, box, "../../secret", &h, sizeof h));
		mkdir("/box/\xef\xbb\xbf", 0755); chdir("/box"); printf("U+FEFF %d\n", sys(SYS_openat, AT_FDCWD, "\xef\xbb\xbf/../secret", 0));
	} else if (is("other")) { // a handler makes another call of the one that it interrupted: another number, or another name in another place
		which_ = atoi(argv[2]); mkfifo("/pipe", 0600); struct sigaction a = { .sa_sigaction = other, .sa_flags = SA_RESTART | SA_SIGINFO }; sigaction(SIGALRM, &a, 0);
		struct itimerval t = { { 0, 1000 }, { 0, 1000 } }, z = { { 0 } }; setitimer(ITIMER_REAL, &t, 0);
		int box = call4(SYS_openat, AT_FDCWD, (long)"/pipe", O_RDONLY, 0); setitimer(ITIMER_REAL, &z, 0);
		printf("folder %s secret %d\n", box < 0 ? "no" : "yes", secret(openat(box, "secret", O_RDONLY)));
	} else if (is("handler")) { // the rule is about read(). A handler changes the name that open() waits with
		mkfifo("/pipe", 0600); strcpy(path_, "/pipe"); struct sigaction a = { .sa_handler = change, .sa_flags = SA_RESTART }; sigaction(SIGALRM, &a, 0); struct itimerval t = { { 0, 1000 }, { 0, 1000 } }, z = { { 0 } }; setitimer(ITIMER_REAL, &t, 0);
		int fd = open(path_, O_RDONLY); setitimer(ITIMER_REAL, &z, 0); printf("open %s read %d\n", fd < 0 ? "no" : "yes", sys(SYS_read, fd, buf, 7));
	} else if (is("late")) { // the same, and another thread changes it, in a page that nobody has touched, while open() waits
		mkfifo("/pipe", 0600); int fd = open("/name", O_RDWR | O_CREAT, 0600); write(fd, "/pipe", 6); name_ = mmap(0, 4096, PROT_READ | PROT_WRITE, MAP_PRIVATE, fd, 0); pthread_t t; pthread_create(&t, 0, later, 0);
		fd = open(name_, O_RDONLY); printf("name %s read %d\n", name_, sys(SYS_read, fd, buf, 7));
	} else if (is("unix")) { // sockets with a name in the file system, one of them a single letter
		struct sockaddr_un u = { AF_UNIX, "/box/s" }, v = { AF_UNIX, "s" }; int l = socket(AF_UNIX, SOCK_DGRAM, 0), s = socket(AF_UNIX, SOCK_DGRAM, 0); chdir("/box");
		struct iovec x = { "x", 1 }; struct mmsghdr m = { .msg_hdr = { &u, sizeof u, &x, 1 } };
		printf("bind %d connect %d ", sys(SYS_bind, l, &u, sizeof u), sys(SYS_connect, s, &u, sizeof u)); printf("sendto %d %d ", sys(SYS_sendto, s, "x", 1, 0, &u, sizeof u), sys(SYS_sendto, s, "x", 1, 0, &v, 3)); printf("sendmsg %d sendmmsg %d\n", sys(SYS_sendmsg, s, &m.msg_hdr, 0), sys(SYS_sendmmsg, s, &m, 1, 0));
	} else if (is("closes")) { // a process that shares its descriptors takes a table of its own and closes them there
		int fd = dup2(open("/secret", O_RDONLY), 150); char *st = malloc(65536); clone(closes, st + 65536, CLONE_FILES | CLONE_VM | CLONE_VFORK | SIGCHLD, 0); wait(0); printf("read %d\n", sys(SYS_read, fd, buf, 7));
	} else if (is("lingers")) { // the number is another file's before the call that gave it up has returned
		for (int i = 0; i < 4; i++) { static const char *how[] = { "close", "range", "dup3", "to box" }; pthread_t t = lazy(how[i]); if (i == 3) printf("meanwhile %d\n", in(lazy_)); else { if (i == 2) close(lazy_); int d = open("/box", O_RDONLY); pthread_join(t, 0); printf("%s %s %d ", how[i], d == lazy_ ? "same" : "other", in(d)); } }
	} else if (is("filters")) { // its own filter says that a call has worked, and the kernel never had it
		int box = open("/box", O_RDONLY), fine = open("/fine", O_RDONLY); struct sigaction a = { .sa_sigaction = trapped, .sa_flags = SA_SIGINFO }; sigaction(SIGSYS, &a, 0); which_ = box;
		chdir("/box"); answers(SYS_chdir, SECCOMP_RET_ERRNO); printf("chdir %ld %d ", syscall(SYS_chdir, "/tmp", 0, 0, 0, 0, 0x77), in(AT_FDCWD)); answers(SYS_dup3, SECCOMP_RET_ERRNO); dup3(box, 0, 0); printf("dup3 %ld %d ", syscall(SYS_dup3, fine, 0, 0, 0, 0, 0x77), in(0));
		answers(SYS_fchdir, SECCOMP_RET_TRAP); printf("fchdir %ld %d ", syscall(SYS_fchdir, fine, 0, 0, 0, 0, 0x77), in(AT_FDCWD)); answers(SYS_close, SECCOMP_RET_TRAP); long c = syscall(SYS_close, box, 0, 0, 0, 0, 0x77); printf("close %ld %d %d ", c, inside_, in(box)); answers(SYS_close, SECCOMP_RET_ERRNO); syscall(SYS_close, box, 0, 0, 0, 0, 0x77); printf("%d\n", in(box));
	} else if (is("apart")) { // processes that share their descriptors and not the folder, or no longer
		chdir("/box"); waitpid(kid(moves, "/tmp", CLONE_FILES), 0, 0); printf("files %d ", in(AT_FDCWD));
		waitpid(kid(leaves, (void *)CLONE_FS, CLONE_FILES | CLONE_FS), 0, 0); printf("unshare %d ", in(AT_FDCWD)); waitpid(kid(leaves, (void *)CLONE_NEWNS, CLONE_FS), 0, 0); printf("mounts %d ", in(AT_FDCWD)); waitpid(kid(leaves, 0, CLONE_FS), 0, 0); printf("shared %d\n", sys(SYS_openat, AT_FDCWD, "secret", 0));
	} else if (is("apart2")) { // the same, slowly: for copies in the middle
		chdir("/box"); int c = kid(stays, 0, CLONE_FILES | CLONE_VM); while (step_ < 1) usleep(1000); printf("cwd %d ", sys(SYS_openat, AT_FDCWD, "secret", 0)); printf("fd %d ", sys(SYS_openat, which_, "secret", 0)); while (step_ < 2) usleep(1000); printf("cwd %d fd %d\n", sys(SYS_openat, AT_FDCWD, "secret", 0), sys(SYS_openat, which_, "secret", 0)); waitpid(c, 0, 0);
	} else if (is("clone3")) { // its flags are still on the disk
		int fd = open("/data/args", O_RDWR | O_CREAT, 0600); struct clone_args a = { .flags = CLONE_FS | CLONE_VFORK, .exit_signal = SIGCHLD }; write(fd, &a, sizeof a); fsync(fd); posix_fadvise(fd, 0, 0, POSIX_FADV_DONTNEED); chdir("/tmp");
		int c = syscall(SYS_clone3, mmap(0, 4096, PROT_READ, MAP_SHARED, fd, 0), sizeof a); if (!c) { chdir("/box"); _exit(0); } waitpid(c, 0, 0); printf("%d\n", in(AT_FDCWD));
	} else if (is("two")) { // while one thread makes a child, another makes one that goes to the folder. With 0, only this one shares it
		int fd = open("/data/late", O_RDWR | O_CREAT, 0600), n; write(fd, buf, 4096); fsync(fd); posix_fadvise(fd, 0, 0, POSIX_FADV_DONTNEED); late_ = mmap(0, 4096, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0); flags_ = atoi(argv[2]) ? CLONE_FS : 0;
		chdir("/tmp"); pthread_t t; pthread_create(&t, 0, slow, 0); usleep(100); waitpid(clone(moves, (char *)malloc(65536) + 65536, CLONE_VM | CLONE_VFORK | CLONE_PARENT_SETTID | CLONE_FS | SIGCHLD, "/box", &n), 0, 0); printf("%d\n", in(AT_FDCWD)); pthread_join(t, 0);
	} else if (is("setns")) { // into the mounts where it is: then the folder is "/"
		chdir("/tmp"); int r = sys(SYS_setns, open("/proc/self/ns/mnt", O_RDONLY), 0), n = in(open("box", O_RDONLY)); chdir("/tmp"); int q = sys(SYS_setns, open("/proc/self/ns/net", O_RDONLY), 0); printf("%d %d, net %d %d\n", r, n, q, in(open("../box", O_RDONLY)));
	} else if (is("aio")) { int fd = open("/data/x", O_RDWR | O_CREAT, 0600); write(fd, "saved", 5); printf("fsync %d by io_submit %d\n", sys(SYS_fsync, fd), aio(IOCB_CMD_FSYNC, fd, 0, 0));
	} else if (is("prio")) { printf("%d\n", sys(SYS_ioprio_get, 1, 0));
	} else if (is("asks")) { // its own filter hands an open() to another thread, which changes the name and lets it go on
		strcpy(path_, "/fine"); pthread_t t; pthread_create(&t, 0, asks, 0); while (lis_ == -1) usleep(100); if (lis_ < 0) { printf("no listener %d\n", lis_); return 0; }
		struct seccomp_notif q; memset(&q, 0, sizeof q); ioctl(lis_, SECCOMP_IOCTL_NOTIF_RECV, &q); strcpy(path_, "/secret"); struct seccomp_notif_resp a = { .id = q.id, .flags = SECCOMP_USER_NOTIF_FLAG_CONTINUE }; ioctl(lis_, SECCOMP_IOCTL_NOTIF_SEND, &a); pthread_join(t, 0);
	} else if (is("waits")) { // in a read(), until a message comes after 100 ms
		int p[2]; pipe(p); if (!fork()) { usleep(100000); write(p[1], "hello", 5); _exit(0); } printf("now\n"); int r = read(p[0], buf, 5); printf("read %d %s\n", r < 0 ? -errno : r, buf);
	} else if (is("sleep")) { // restart_syscall goes on with it
		struct sigaction a = { .sa_handler = change, .sa_flags = SA_RESTART }; sigaction(SIGALRM, &a, 0); struct itimerval t = { { 0, 0 }, { 0, 1000 } }; setitimer(ITIMER_REAL, &t, 0);
		struct timespec s = { 0, 5000000 }; int r = clock_nanosleep(CLOCK_MONOTONIC, 0, &s, &s); printf("sleep %d %d\n", r, handlers);
	} else if (is("leap")) { // a handler jumps out of a read() that waits, and writes follow from the same instruction and the same place on the stack
		int p[2]; pipe(p); signal(SIGALRM, leap); struct itimerval t = { { 0, 0 }, { 0, 2000 } };
		if (!sigsetjmp(out_, 1)) { setitimer(ITIMER_REAL, &t, 0); one(SYS_read, p[0], buf, 10); }
		for (int i = 0; i < 2000; i++) { char l[16]; one(SYS_write, 1, l, sprintf(l, "%d\n", i)); }
	} else if (is("args")) {
		printf("%d %d %d\n", sys(SYS_socket, AF_INET, SOCK_STREAM, 0), sys(SYS_socket, AF_INET + (1L << 32), SOCK_STREAM, 0), sys(SYS_socket, AF_UNIX, SOCK_STREAM, 0));
	} else if (is("address")) {
		struct sockaddr_in in = { .sin_family = AF_INET, .sin_port = htons(atoi(argv[2])), .sin_addr.s_addr = htonl(INADDR_LOOPBACK) }; struct iovec v = { "x", 1 }; struct mmsghdr m[2] = { { .msg_hdr = { .msg_iov = &v, .msg_iovlen = 1 } }, { .msg_hdr = { &in, sizeof in, &v, 1 } } };
		int s = socket(AF_INET, SOCK_DGRAM, 0);
		if (argc > 3) in.sin_family = AF_UNSPEC; // which is IPv4 as well, but for connect()
		printf("sendto %d ", sys(SYS_sendto, s, "x", 1, 0, &in, sizeof in)); printf("sendmsg %d ", sys(SYS_sendmsg, s, &m[1].msg_hdr, 0)); printf("sendmmsg %d ", sys(SYS_sendmmsg, s, m + 1, 1, 0)); printf("connect %d ", sys(SYS_connect, s, &in, sizeof in)); printf("send %d\n", sys(SYS_sendto, s, "x", 1, 0, 0, 0));
	} else if (is("seccomp")) { // a filter of its own, which ends the program for a number that it doesn't know
		struct sock_filter f[] = { BPF_STMT(BPF_LD | BPF_W | BPF_ABS, 0), BPF_JUMP(BPF_JMP | BPF_JGE | BPF_K, 1000, 0, 1), BPF_STMT(BPF_RET | BPF_K, atoi(argv[2]) ? SECCOMP_RET_ERRNO | 71 : SECCOMP_RET_KILL_PROCESS), BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW) }; struct sock_fprog p = { 4, f };
		prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0); prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &p); printf("getpgid %d\n", sys(SYS_getpgid, 0));
	} else if (is("ptrace")) { // a debugger changes the call after the check
		pid_t c = fork(); if (!c) { ptrace(PTRACE_TRACEME, 0, 0, 0); raise(SIGSTOP); int fd = open("/fine", O_RDONLY); _exit(secret(fd) ? 1 : fd < 0 ? 2 : 3); }
		int s; waitpid(c, &s, 0); ptrace(PTRACE_SETOPTIONS, c, 0, PTRACE_O_TRACESYSGOOD);
		for (;;) { ptrace(PTRACE_SYSCALL, c, 0, 0); waitpid(c, &s, 0); if (!WIFSTOPPED(s)) break; struct user_regs_struct r; struct iovec v = { &r, sizeof r }; ptrace(PTRACE_GETREGSET, c, 1, &v); if (r.regs[8] == SYS_openat) { long w; memcpy(&w, "/secret", 8); ptrace(PTRACE_POKEDATA, c, r.regs[1], w); } }
		printf("debugger %d\n", WEXITSTATUS(s));
	} else if (is("counter")) { uint64_t a, b; struct timespec t; clock_gettime(CLOCK_REALTIME, &t); __asm__ volatile("mrs %0, cntvct_el0" : "=r"(a)); for (volatile int i = 0; i < 1000; i++); __asm__ volatile("mrs %0, cntvct_el0" : "=r"(b)); printf("clock %ld counter %s\n", (long)t.tv_sec, b > a ? "runs" : "stands"); }
	else if (is("vfork")) { if (!vfork()) { execv(argv[2], argv + 2); _exit(9); } int s; wait(&s); printf("child %d\n", WEXITSTATUS(s)); }
	else if (is("save")) { int fd = open("/data/x", O_RDWR | O_CREAT, 0600); write(fd, "saved", 5); int r = fsync(fd); printf("fsync %d %s\n", r, r ? strerror(errno) : "ok"); }
	else if (is("sweep")) { // every number, with a mark in x5 by which a rule knows them. rt_sigreturn, exit, exit_group and restart_syscall are free
		int want = atoi(argv[2]), n = atoi(argv[3]), ok = 0;
		for (int nr = 0; nr < n; nr++) { if (nr == 93 || nr == 94 || nr == 128 || nr == 139) continue; long r = marked(nr); if (r == want) ok++; else printf("call %d said %ld\n", nr, r); }
		printf("%d of %d said %d\n", ok, n, want);
	} else if (is("free")) { // the same without a rule, each in a process of its own: which numbers does this kernel have, and is each seen?
		int n = atoi(argv[3]);
		for (int nr = atoi(argv[2]); nr < n; nr++) {
			int p[2]; pipe(p); fflush(stdout); pid_t c = fork();
			if (!c) { setpgid(0, 0); long r = marked(nr); if (getpid() != c && nr != 220 && nr != 435) write(p[1], &r, sizeof r); else if (r) write(p[1], &r, sizeof r); _exit(0); }
			close(p[1]); struct timeval t = { 0, 20000 }; fd_set f; FD_ZERO(&f); FD_SET(p[0], &f); long r; int got = select(p[0] + 1, &f, 0, 0, &t) == 1 ? read(p[0], &r, sizeof r) : -1; kill(c, SIGKILL); int s; while (waitpid(c, &s, 0) < 0 && errno == EINTR); close(p[0]);
			if (got == sizeof r) printf("%d %ld\n", nr, r); else printf("%d %s\n", nr, got < 0 ? "waits" : "ends");
		}
	}
	else if (is("opens")) { for (long n = atol(argv[2]); n--;) { int fd = syscall(SYS_openat, AT_FDCWD, "/fine", O_RDONLY); if (fd >= 0) close(fd); } printf("done\n"); }
	else if (is("loop")) { long n = atol(argv[2]); for (long i = 0; i < n; i++) syscall(SYS_getppid); printf("done\n"); }
	return 0;
}

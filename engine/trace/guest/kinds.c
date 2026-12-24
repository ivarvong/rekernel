// SPDX-License-Identifier: MIT
// One of each system call that takes a structure or fills one in, and what went in and came out. test/written.ts looks for each line in the trace.
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/futex.h>
#include <linux/sched.h>
#include <net/if.h>
#include <netinet/in.h>
#include <poll.h>
#include <sched.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/epoll.h>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/statfs.h>
#include <sys/syscall.h>
#include <sys/sysinfo.h>
#include <sys/time.h>
#include <sys/times.h>
#include <sys/uio.h>
#include <sys/utsname.h>
#include <sys/wait.h>
#include <sys/xattr.h>
#include <time.h>
#include <unistd.h>
#define S syscall
typedef uint64_t u64;
struct act { u64 handler, flags, restorer, mask; };	// the kernel's
extern void back(void); __asm__(".text\nback: mov x8, #139\n svc #0\n");
static void on(int s) { (void)s; }
static char *out; static size_t at;	// printed at the end, so that printing isn't among the calls
static void line(const char *way, const char *call, const void *p, size_t n) {
	at += (size_t)sprintf(out + at, "%s %s ", way, call); for (size_t i = 0; i < n; i++) at += (size_t)sprintf(out + at, "%02x", ((const unsigned char *)p)[i]); out[at++] = '\n';
}
#define IN(c, p, n) line("in", c, p, n)
#define GOT(c, p, n) line("got", c, p, n)
#define V(c, x) GOT(c, &(x), sizeof(x))
static struct { char fill[1 << 18]; int len; char more[1 << 18]; } far = { .fill = "x", .len = 16 };	// its page isn't in memory before the kernel looks at it
static const struct timespec soon = { 0, 3000000 }, late = { 5, 77 };

int main(void) {
	int fd = open("/run/kinds", O_RDWR | O_CREAT, 0644), p[2]; pipe(p); out = mmap(0, 1 << 20, 3, MAP_PRIVATE | MAP_ANONYMOUS | MAP_POPULATE, -1, 0); write(fd, "0123456789", 10);
	struct flock l = { F_WRLCK, SEEK_SET, 11, 22, 0 }, q = { F_WRLCK, SEEK_SET, 0, 100, 0 }; S(SYS_fcntl, fd, F_SETLK, &l); IN("fcntl", &l, sizeof l);
	pid_t kid = fork(); if (!kid) { IN("fcntl", &q, sizeof q); S(SYS_fcntl, fd, F_GETLK, &q); V("fcntl", q); write(1, out, at); _exit(0); }
	int st; struct rusage ru; S(SYS_wait4, kid, &st, 0, &ru); V("wait4", st); V("wait4", ru);
	struct f_owner_ex ow = { F_OWNER_PID, getpid() }; S(SYS_fcntl, fd, F_SETOWN_EX, &ow); IN("fcntl", &ow, sizeof ow); memset(&ow, 9, sizeof ow); S(SYS_fcntl, fd, F_GETOWN_EX, &ow); V("fcntl", ow);

	u64 mask = 1ull << (SIGUSR1 - 1), old; struct { const u64 *p; size_t n; } m6 = { &mask, 8 }; struct timespec t = late; fd_set r; FD_ZERO(&r); FD_SET(p[0], &r); FD_SET(p[1], &r); fd_set w = r, ex = r;
	IN("pselect6", &t, sizeof t); S(SYS_pselect6, p[1] + 1, &r, &w, &ex, &t, &m6); IN("pselect6", &mask, 8); GOT("pselect6", &r, 8); GOT("pselect6", &w, 8); GOT("pselect6", &ex, 8); V("pselect6", t);
	struct pollfd pf[2] = { { p[0], POLLIN, 0 }, { p[1], POLLOUT, 0 } }; t = late; IN("ppoll", pf, sizeof pf); IN("ppoll", &t, sizeof t); S(SYS_ppoll, pf, 2, &t, &mask, 8); IN("ppoll", &mask, 8); V("ppoll", pf); V("ppoll", t);

	struct act a = { (u64)on, 0x04000000, (u64)back, 0x500 }, b; S(SYS_rt_sigaction, SIGALRM, &a, 0, 8); IN("rt_sigaction", &a, sizeof a); memset(&b, 7, sizeof b); S(SYS_rt_sigaction, SIGALRM, 0, &b, 8); V("rt_sigaction", b);
	struct itimerval i = { { 0, 0 }, { 9, 5 } }, j; S(SYS_setitimer, 0, &i, 0); i.it_value.tv_sec = 0; i.it_value.tv_usec = 0; S(SYS_setitimer, 0, &i, &j); IN("setitimer", &i, sizeof i); V("setitimer", j);
	i.it_value.tv_usec = 2000; S(SYS_setitimer, 0, &i, 0); S(SYS_getitimer, 0, &j); V("getitimer", j); t = late; IN("nanosleep", &t, sizeof t); IN("clock_nanosleep", &t, sizeof t); struct timespec left; memset(&left, 5, sizeof left); if (S(SYS_nanosleep, &t, &left) < 0 && errno == EINTR) V("nanosleep", left);
	S(SYS_setitimer, 0, &i, 0); memset(&left, 5, sizeof left); if (S(SYS_clock_nanosleep, CLOCK_MONOTONIC, 0, &t, &left) == EINTR || errno == EINTR) V("clock_nanosleep", left);
	S(SYS_setitimer, 0, &i, 0); t = late; pf[1].fd = -1; if (S(SYS_ppoll, pf, 1, &t, 0, 8) < 0) V("ppoll", t);

	int tf = (int)S(SYS_timerfd_create, CLOCK_MONOTONIC, 0); struct itimerspec x = { { 1, 2 }, { 3, 4 } }, y; S(SYS_timerfd_settime, tf, 0, &x, 0); IN("timerfd_settime", &x, sizeof x); S(SYS_timerfd_settime, tf, 0, &x, &y); V("timerfd_settime", y);
	struct sigevent se; memset(&se, 0, sizeof se); se.sigev_notify = SIGEV_NONE; se.sigev_value.sival_int = 4711; int id = 77; S(SYS_timer_create, CLOCK_MONOTONIC, &se, &id); IN("timer_create", &se, sizeof se); V("timer_create", id);
	S(SYS_timer_settime, id, 0, &x, 0); IN("timer_settime", &x, sizeof x); S(SYS_timer_settime, id, 0, &x, &y); V("timer_settime", y); S(SYS_timer_gettime, id, &y); V("timer_gettime", y);

	S(SYS_rt_sigprocmask, SIG_BLOCK, &mask, &old, 8); IN("rt_sigprocmask", &mask, 8); V("rt_sigprocmask", old); siginfo_t si; memset(&si, 0, sizeof si); si.si_code = SI_QUEUE; si.si_signo = SIGUSR1; si.si_value.sival_int = 31337;
	S(SYS_rt_sigqueueinfo, getpid(), SIGUSR1, &si); IN("rt_sigqueueinfo", &si, sizeof si); S(SYS_rt_sigpending, &old, 8); V("rt_sigpending", old); memset(&si, 3, sizeof si); S(SYS_rt_sigtimedwait, &mask, &si, &late, 8); V("rt_sigtimedwait", si); IN("rt_sigtimedwait", &mask, 8); IN("rt_sigtimedwait", &late, sizeof late);
	int sf = (int)S(SYS_signalfd4, -1, &mask, 8, 0); IN("signalfd4", &mask, 8); close(sf);
	stack_t ss = { out + (1 << 19), 0, 1 << 16 }, os; S(SYS_sigaltstack, &ss, &os); IN("sigaltstack", &ss, sizeof ss); V("sigaltstack", os);

	S(SYS_setxattr, "/run/kinds", "trusted.colour", "ultramarine", 11, 0); IN("setxattr", "trusted.colour", 14); IN("setxattr", "ultramarine", 11); S(SYS_fsetxattr, fd, "trusted.b", "umber", 5, 0); IN("fsetxattr", "umber", 5); IN("fsetxattr", "trusted.b", 9);
	char s[256]; long n = S(SYS_getxattr, "/run/kinds", "trusted.colour", s, 256); if (n > 0) GOT("getxattr", s, (size_t)n); IN("getxattr", "trusted.colour", 14); n = S(SYS_listxattr, "/run/kinds", s, 256); if (n > 0) GOT("listxattr", s, (size_t)n); S(SYS_removexattr, "/run/kinds", "trusted.b"); IN("removexattr", "trusted.b", 9);

	int pd = -1; pid_t pt = -1; struct clone_args ca; memset(&ca, 0, sizeof ca); ca.flags = CLONE_PIDFD | CLONE_PARENT_SETTID; ca.pidfd = (u64)&pd; ca.parent_tid = (u64)&pt; ca.exit_signal = SIGCHLD;
	kid = (pid_t)S(SYS_clone3, &ca, sizeof ca); if (!kid) _exit(3); IN("clone3", &ca, sizeof ca); V("clone3", pd); V("clone3", pt); siginfo_t wi; memset(&wi, 0, sizeof wi); S(SYS_waitid, P_PID, kid, &wi, WEXITED, &ru); GOT("waitid", &wi, 28); V("waitid", ru);
	pd = -1; kid = (pid_t)S(SYS_clone, CLONE_PIDFD | SIGCHLD, 0, &pd, 0, 0); if (!kid) _exit(4); V("clone", pd); wait(0);

	int word = 5; t = soon; S(SYS_futex, &word, FUTEX_WAIT | FUTEX_PRIVATE_FLAG, 5, &t, 0, 0); IN("futex", &t, sizeof t);
	int ep = epoll_create1(0); struct epoll_event ev = { EPOLLOUT, { .u64 = 0x1122334455667788 } }, eo[4]; memset(eo, 0, sizeof eo); S(SYS_epoll_ctl, ep, EPOLL_CTL_ADD, p[1], &ev); IN("epoll_ctl", &ev, sizeof ev); S(SYS_epoll_pwait, ep, eo, 4, 100, &mask, 8); IN("epoll_pwait", &mask, 8); GOT("epoll_pwait", eo, sizeof eo[0]);

	S(SYS_prctl, PR_SET_NAME, "vermilion", 0, 0, 0); IN("prctl", "vermilion", 9); char nm[16]; S(SYS_prctl, PR_GET_NAME, nm, 0, 0, 0); V("prctl", nm); unsigned c = 9, nd = 9; S(SYS_getcpu, &c, &nd, 0); V("getcpu", c); V("getcpu", nd);
	struct timeval tv; struct timezone tz; memset(&tz, 6, sizeof tz); S(SYS_gettimeofday, &tv, &tz); V("gettimeofday", tv); V("gettimeofday", tz);

	int ls = socket(AF_INET, SOCK_STREAM, 0), cs = socket(AF_INET, SOCK_STREAM, 0); struct sockaddr_in me = { .sin_family = AF_INET, .sin_port = htons(7117), .sin_addr.s_addr = htonl(INADDR_LOOPBACK) }, who; socklen_t len = sizeof who;
	struct ifreq ir; memset(&ir, 0, sizeof ir); strcpy(ir.ifr_name, "lo"); IN("ioctl", &ir, sizeof ir); S(SYS_ioctl, ls, SIOCGIFFLAGS, &ir); V("ioctl", ir); ir.ifr_flags |= IFF_UP; S(SYS_ioctl, ls, SIOCSIFFLAGS, &ir); IN("ioctl", &ir, sizeof ir);
	bind(ls, (void *)&me, sizeof me); IN("bind", &me, sizeof me); listen(ls, 4);
	if (!connect(cs, (void *)&me, sizeof me)) { int as = (int)S(SYS_accept4, ls, &who, &len, 0); V("accept4", who); send(cs, "abcdefgh", 8, 0); char keep[8]; memset(keep, 'K', 8); n = S(SYS_recvfrom, as, keep, 8, MSG_TRUNC, 0, 0); at += (size_t)sprintf(out + at, "tcp %ld %.8s\n", n, keep); }
	S(SYS_getsockname, ls, &who, &far.len); V("getsockname", who); int o = 0; len = 4; S(SYS_getsockopt, ls, SOL_SOCKET, SO_TYPE, &o, &len); V("getsockopt", o);

	struct rlimit rl; S(SYS_prlimit64, 0, RLIMIT_NOFILE, 0, &rl); V("prlimit64", rl); rl.rlim_cur--; S(SYS_prlimit64, 0, RLIMIT_NOFILE, &rl, 0); IN("prlimit64", &rl, sizeof rl); S(SYS_getrusage, 0, &ru); V("getrusage", ru); struct tms tm; S(SYS_times, &tm); V("times", tm); struct sysinfo in; S(SYS_sysinfo, &in); V("sysinfo", in); struct utsname un; S(SYS_uname, &un); V("uname", un);
	struct statfs fs; S(SYS_statfs, "/run", &fs); V("statfs", fs); struct statx sx; S(SYS_statx, AT_FDCWD, "/run/kinds", 0, STATX_ALL, &sx); V("statx", sx); struct stat sb; S(SYS_fstat, fd, &sb); V("fstat", sb);
	gid_t gs[3] = { 5, 6, 7 }, gb[8]; S(SYS_setgroups, 3, gs); IN("setgroups", gs, sizeof gs); S(SYS_getgroups, 8, gb); GOT("getgroups", gb, 12); uid_t ui[3] = { 8, 8, 8 }; S(SYS_getresuid, ui, ui + 1, ui + 2); V("getresuid", ui[2]);
	cpu_set_t cp; memset(&cp, 0, sizeof cp); n = S(SYS_sched_getaffinity, 0, sizeof cp, &cp); if (n > 0) GOT("sched_getaffinity", &cp, (size_t)n);
	struct timespec ut[2] = { { 1000, 1 }, { 2000, 2 } }; S(SYS_utimensat, AT_FDCWD, "/run/kinds", ut, 0); IN("utimensat", ut, sizeof ut); struct iovec io[2] = { { s, 3 }, { s + 10, 4 } }; memset(s, 0, 20); n = S(SYS_preadv, fd, io, 2, 2, 0); GOT("preadv", s, 3); GOT("preadv", s + 10, 4);
	write(1, out, at); return 0;
}

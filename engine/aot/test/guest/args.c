// SPDX-License-Identifier: MIT
// Arguments of variadic functions of libc. On arm64 and x86-64 each takes a whole register, whatever its type. In wasm an int takes 4 bytes where the function
// reads 8, unless the headers make a long of it (toolchain/overlay/arch/wasm64/bits/kwargs.h). args.txt is what the same program for arm64 prints:
//   aarch64-linux-gnu-gcc -O2 -static -o args.arm64 args.c        and run it in a machine
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <pty.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/prctl.h>
#include <sys/ptrace.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <termios.h>
#include <unistd.h>

// What lies on the stack, where arguments that were not given would be read.
static void __attribute__((noinline)) dirt(void){ volatile char b[4096]; memset((void*)b,0x5a,sizeof b); }
#define E(x) do { dirt(); errno=0; long r=(long)(x); printf("%-70s %ld %s\n", #x, r, r<0?strerror(errno):"ok"); } while(0)
static void ints(void) {
	int fd=open("/tmp/f",O_CREAT|O_RDWR|O_TRUNC,0600), out=open("/tmp/g",O_CREAT|O_RDWR|O_TRUNC,0600), m, s; write(fd,"0123456789",10); lseek(fd,0,0);
	E(prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0));
	E(prctl(PR_SET_PDEATHSIG, SIGTERM));
	E(prctl(PR_SET_DUMPABLE, 0));
	E(prctl(PR_GET_DUMPABLE));
	E(syscall(SYS_openat, AT_FDCWD, "/tmp/f", O_RDONLY, 0) > 0);
	E(syscall(SYS_copy_file_range, fd, NULL, out, NULL, 10, 0));
	E(syscall(SYS_renameat2, AT_FDCWD, "/tmp/f", AT_FDCWD, "/tmp/h", 0));
	E(syscall(SYS_kill, getpid(), 0));
	E(syscall(SYS_tgkill, getpid(), getpid(), 0));
	E(syscall(SYS_lseek, fd, 5, SEEK_SET));
	E(syscall(SYS_fallocate, out, 0, 0, 4096));
	E(syscall(SYS_ftruncate, out, 100)); struct stat st; fstat(out,&st); printf("size %ld\n",(long)st.st_size);
	E(syscall(SYS_pidfd_open, getpid(), 0) > 0);
	E(syscall(SYS_dup3, 1, 60, 0));
	openpty(&m,&s,0,0,0);
	E(tcflush(s, TCIOFLUSH)); E(tcflow(s, TCOON)); E(tcsendbreak(s, 0)); E(ioctl(s, TCFLSH, TCIFLUSH));
	E(ioctl(s, TIOCSETD, &(int){0}));
}

enum e { A = 3, B = 5 }; struct bits { unsigned x : 3; }; struct opaque;
struct ops { int (*fcntl)(int, int, int); int (*ioctl)(int, int, ...); };
static int mine(int a, int b, int c) { return a + b + c; }
int main(int argc, char **argv) {
	if (argc > 1) { printf("child %d %s\n", argc, argv[argc - 1]); fflush(stdout); if (argc == 3) { dirt(); execlp("args", "args", "a", "b", "c", "last", 0); perror("execlp"); } return 0; }
	ints();
	char buf[] = "abc"; struct bits b = { 5 }; struct opaque *o = 0; struct ops p = { mine, 0 };
	int f = open("/tmp/k", O_RDWR | O_CREAT | O_TRUNC, 0600); dirt();
	printf("%ld\n", syscall(SYS_pwrite64, f, buf, (short)3, (char)A)); dirt();
	printf("%ld\n", syscall(SYS_lseek, f, (enum e)B, SEEK_SET)); dirt();
	printf("%ld\n", syscall(SYS_lseek, f, b.x, (_Bool)0)); dirt();
	printf("%ld\n", syscall(SYS_lseek, f, syscall(SYS_lseek, f, syscall(SYS_lseek, f, 2, 0), SEEK_SET) + 1, 0)); dirt();
	printf("%ld\n", syscall(SYS_mknodat, AT_FDCWD, "/tmp/fifo", S_IFIFO | 0600, 0)); printf("%ld\n", syscall(SYS_unlinkat, AT_FDCWD, "/tmp/fifo", 0));
	printf("%ld\n", syscall(SYS_futex, o, 129, 1, o, 0, 0)); printf("%d\n", syscall(SYS_getpid) == getpid());
	printf("%d %d\n", p.fcntl(1, 2, 3), (*p.fcntl)(1, 2, 4)); dirt();
	int d = fcntl(f, F_DUPFD, 40); printf("%d %d\n", d, fcntl(d, F_SETFD, FD_CLOEXEC)); printf("%d\n", fcntl(d, F_GETFD));
	dirt(); printf("%d\n", fcntl(f, F_SETFL, fcntl(f, F_GETFL) | O_APPEND)); printf("%d\n", !!(fcntl(f, F_GETFL) & O_APPEND));
	int n = -1; printf("%d %d\n", ioctl(f, FIONREAD, &n), n); dirt(); printf("%d\n", prctl(PR_SET_NAME, "short", 0, 0, 0)); char name[16]; prctl(PR_GET_NAME, name); puts(name);
	struct flock l = { .l_type = F_WRLCK }; printf("%d\n", fcntl(f, F_SETLK, &l)); printf("%d\n", fcntl(f, F_SETLK, (&(struct flock){ .l_type = F_UNLCK, .l_whence = SEEK_SET })));
	dirt(); printf("%ld %d\n", ptrace(PTRACE_DETACH, 99999, 0, 0), errno);
	fflush(stdout); dirt(); execl("/bin/args", "args", "x", "y", 0); perror("execl"); return 1;
}

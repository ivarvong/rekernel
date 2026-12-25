// SPDX-License-Identifier: MIT
// FreeBSD 14.5's system calls on arm64, in the grammar of T in trace/src/calls.ts. Made by hand from sys/kern/syscalls.master, and checked against it
// and against FreeBSD's headers by build/check-calls.py: numbers, names, which argument is a pointer, and the size of each structure.
//
// Five letters are its own (calls.ts):
//   w<n>:<arg>  data in, of arg * 4 bytes (__sysctl's name). z<n>:<arg>  data in, of arg * 64 bytes (kevent's changes, struct kevent).
//   B<n>:<arg>  a buffer out on success, all of its arg bytes. T<n>  a string out on success, to its zero (__getcwd says 0 and not a length).
//   U  _umtx_op, whose pointers depend on the operation: see UMTX.
//
// What is different from Linux:
//   - The number is in x8, up to 8 arguments in x0 to x7, results in x0 and x1. An error is told by the carry flag (spsr bit 29, set): then x0 holds the
//     errno as a positive number. A result may be any value, so x0 alone doesn't tell. sigwait, clock_nanosleep, posix_fallocate and posix_fadvise
//     return their errno as a plain result, without the carry flag.
//   - x8 = 0 (syscall) and x8 = 198 (__syscall) are indirect: the number is in x0 and the arguments are x1 to x7. FreeBSD's own static programs and its sh
//     make some calls so (fork, getpid), so take them apart before the look-up.
//   - A call that a signal ended and that is run again returns to the same svc, as on Linux (ERESTART never reaches a program).
//   - open (5) has no directory: flags are argument 1. openat (499) is as on Linux.
//   - O_CLOEXEC is 0x100000 (open, pipe2, shm_open2; kqueuex has 1 and pdfork 2), SOCK_CLOEXEC 0x10000000 (socket, socketpair, accept4), FD_CLOEXEC 1,
//     CLOSE_RANGE_CLOEXEC 4. O_CREAT is 0x200, O_NONBLOCK 4, O_APPEND 8, O_DIRECTORY 0x20000, O_EXCL 0x800, O_TRUNC 0x400, O_SYNC 0x80. AT_FDCWD is -100.
//   - accept (30) hands O_NONBLOCK of the listening socket on to the new one, accept4 (541) doesn't. Neither hands on close-on-exec.
//   - A sockaddr begins with a byte for its length and one for its family (Linux: two for the family). AF_INET 2, AF_INET6 28, AF_UNIX 1. sun_path at 2.
//   - struct msghdr is 48 bytes: msg_iovlen (24) and msg_controllen (40) are 32 bits wide, and what is above them may be anything. msg_flags is at 44.
//   - A new thread is thr_new (455), whose thr_param (104 bytes) says in child_tid (48) and parent_tid (56) where its number goes, as 8 bytes each.
//     A program's threads end with thr_exit (431), which also writes 1 to the word that x0 points to and wakes who waits for it.
//   - rfork (251) shares descriptors unless RFFDG (4) is set, and starts with none if RFCFDG (0x1000) is. With RFPROC (0x10) clear it makes no process.
//     fork, vfork and pdfork copy them. A process that has called pdfork has the child's descriptor at x0.
//   - exec by a thread that isn't the first keeps that thread's number. Thread numbers are above 100000 and are used again at once for the next thread.
//   - A signal's handler returns by sigreturn (417). ioctl's request says itself how much moves, and which way: ioctlBytes.
//   - The time comes from the shared page (vdso) and the counter register, without a call, as on Linux.
import { type Call, type Files, type System, rooted, specs } from "./calls.ts";
const T = `
1 exit;2 fork;3 read f o1;4 write f i1:2;5 open p0;6 close f;7 wait4 s1:4 s3:144;9 link p0 p1;10 unlink p0;12 chdir p0;13 fchdir f;14 freebsd11_mknod p0;15 chmod p0;16 chown p0;17 break;20 getpid;21 mount t0 p1 x3;22 unmount p0;23 setuid;24 getuid;25 geteuid;26 ptrace x
27 recvmsg f M1;28 sendmsg f m1;29 recvfrom f o1 l4;30 accept f l1;31 getpeername f l1;32 getsockname f l1;33 access p0;34 chflags p0;35 fchflags f;36 sync;37 kill;39 getppid;41 dup f;42 freebsd10_pipe;43 getegid;44 profil x0;45 ktrace p0;47 getgid;49 getlogin T0;50 setlogin t0;51 acct p0;53 sigaltstack S0:24 s1:24;54 ioctl f c1;55 reboot;56 revoke p0;57 symlink p0 p1;58 readlink p0 o1;59 execve p0 a1 a2
60 umask;61 chroot p0;65 msync;66 vfork;69 sbrk;73 munmap;74 mprotect;75 madvise;78 mincore x2;79 getgroups N1*4;80 setgroups n1*4;81 getpgrp;82 setpgid;83 setitimer S1:32 s2:32;85 swapon p0;86 getitimer s1:32;89 getdtablesize;90 dup2 f;92 fcntl f c1;93 select e1 e2 e3 S4:16;95 fsync f;96 setpriority;97 socket;98 connect f i1:2;100 getpriority;104 bind f i1:2;105 setsockopt f i3:4;106 listen f
116 gettimeofday s0:16 s1:8;117 getrusage s1:144;118 getsockopt f l3;120 readv f V1;121 writev f v1;122 settimeofday S0:16 S1:8;123 fchown f;124 fchmod f;126 setreuid;127 setregid;128 rename p0 p1;131 flock f;132 mkfifo p0;133 sendto f i1:2 i4:5;134 shutdown f;135 socketpair s3:8;136 mkdir p0;137 rmdir p0;138 utimes p0 S1:32;140 adjtime S0:16 s1:16;147 setsid;148 quotactl p0 x3;155 nfssvc x1
160 lgetfh p0 s1:28;161 getfh p0 s1:28;165 sysarch x1;166 rtprio S2:4 s2:4;176 ntp_adjtime S0:136 s0:136;181 setgid;182 setegid;183 seteuid;188 freebsd11_stat p0 s1:120;189 freebsd11_fstat f s1:120;190 freebsd11_lstat p0 s1:120;191 pathconf p0;192 fpathconf f;194 getrlimit s1:16;195 setrlimit S1:16;196 freebsd11_getdirentries f o1 s3:8
202 __sysctl w0:1 l2 i4:5;203 mlock;204 munlock;205 undelete p0;206 futimes f S1:32;207 getpgid;209 poll b0:1;221 semget;222 semop x1;225 msgget;226 msgsnd x1;227 msgrcv x1;228 shmat;230 shmdt;231 shmget;232 clock_gettime s1:16;233 clock_settime S1:16;234 clock_getres s1:16;235 ktimer_create S1:80 s2:4;236 ktimer_delete;237 ktimer_settime S2:32 s3:32;238 ktimer_gettime s1:32;239 ktimer_getoverrun
240 nanosleep S0:16 j1:16;241 ffclock_getcounter s0:8;242 ffclock_setestimate x0;243 ffclock_getestimate x0;244 clock_nanosleep S2:16 j3:16;247 clock_getcpuclockid2 s2:4;248 ntp_gettime s0:48;250 minherit;251 rfork;253 issetugid;254 lchown p0;255 aio_read x0;256 aio_write x0;257 lio_listio x1;272 freebsd11_getdents f o1;274 lchmod p0;276 lutimes p0 S1:32;289 preadv f V1;290 pwritev f v1;298 fhopen S0:28
300 modnext;301 modstat x1;302 modfnext;303 modfind t0;304 kldload t0;305 kldunload;306 kldfind t0;307 kldnext;308 kldstat x1;309 kldfirstmod;310 getsid;311 setresuid;312 setresgid;314 aio_return x0;315 aio_suspend x0 S2:16;316 aio_cancel f x1;317 aio_error x0;321 yield;324 mlockall;325 munlockall;326 __getcwd T0;327 sched_setparam S1:4;328 sched_getparam s1:4;329 sched_setscheduler S2:4;330 sched_getscheduler;331 sched_yield;332 sched_get_priority_max;333 sched_get_priority_min;334 sched_rr_get_interval s1:16
335 utrace i0:1;337 kldsym x2;338 jail x0;340 sigprocmask S1:16 s2:16;341 sigsuspend S0:16;343 sigpending s0:16;345 sigtimedwait S0:16 s1:80 S2:16;346 sigwaitinfo S0:16 s1:80;347 __acl_get_file p0 s2:4088;348 __acl_set_file p0 S2:4088;349 __acl_get_fd f s2:4088;350 __acl_set_fd f S2:4088;351 __acl_delete_file p0;352 __acl_delete_fd f;353 __acl_aclcheck_file p0 S2:4088;354 __acl_aclcheck_fd f S2:4088;355 extattrctl p0 p2 t4
356 extattr_set_file p0 t2 i3:4;357 extattr_get_file p0 t2 o3;358 extattr_delete_file p0 t2;359 aio_waitcomplete x0 S1:16;360 getresuid s0:4 s1:4 s2:4;361 getresgid s0:4 s1:4 s2:4;362 kqueue;363 freebsd11_kevent f x1 x3 S5:16;371 extattr_set_fd f t2 i3:4;372 extattr_get_fd f t2 o3;373 extattr_delete_fd f t2;374 __setugid;376 eaccess p0;378 nmount v0;384 __mac_get_proc x0;385 __mac_set_proc x0;386 __mac_get_fd f x1;387 __mac_get_file p0 x1;388 __mac_set_fd f x1;389 __mac_set_file p0 x1
390 kenv t1 x2;391 lchflags p0;392 uuidgen x0;393 sendfile f g1 x;394 mac_syscall t0 x2;395 freebsd11_getfsstat O0*472;396 freebsd11_statfs p0 s1:472;397 freebsd11_fstatfs f s1:472;400 ksem_close;401 ksem_post;402 ksem_wait;403 ksem_trywait;404 ksem_init s0:8;405 ksem_open s0:8 t1;406 ksem_unlink t0;407 ksem_getvalue s1:4;408 ksem_destroy;412 extattr_set_link p0 t2 i3:4;413 extattr_get_link p0 t2 o3;414 extattr_delete_link p0 t2;415 __mac_execve p0 a1 a2 x3
416 sigaction S1:32 s2:32;417 sigreturn;421 getcontext s0:960;422 setcontext S0:960;423 swapcontext s0:960 S1:960;425 __acl_get_link p0 s2:4088;426 __acl_set_link p0 S2:4088;427 __acl_delete_link p0;428 __acl_aclcheck_link p0 S2:4088;429 sigwait S0:16 s1:4;430 thr_create x0 s1:8;431 thr_exit;432 thr_self s0:8;433 thr_kill;436 jail_attach;437 extattr_list_fd f o2;438 extattr_list_file p0 o2;439 extattr_list_link p0 o2;441 ksem_timedwait S1:16;442 thr_suspend S0:16;443 thr_wake
444 kldunloadf;445 audit i0:1;446 auditon x1;447 getauid s0:4;448 setauid S0:4;449 getaudit x0;450 setaudit x0;451 getaudit_addr B0:1;452 setaudit_addr i0:1;453 auditctl p0;454 _umtx_op U;455 thr_new S0:104;456 sigqueue;457 kmq_open t0 S3:64;458 kmq_setattr f S1:64 s2:64;459 kmq_timedreceive f o1 s3:4 S4:16;460 kmq_timedsend f i1:2 S4:16;461 kmq_notify f S1:80;462 kmq_unlink t0;463 abort2 t0 x2;464 thr_set_name t1;465 aio_fsync x1;466 rtprio_thread S2:4 s2:4
471 sctp_peeloff f;472 sctp_generic_sendmsg f i1:2 i3:4 x5;473 sctp_generic_sendmsg_iov f v1 i3:4 x5;474 sctp_generic_recvmsg f V1 l3 x5;475 pread f o1;476 pwrite f i1:2;477 mmap;478 lseek f;479 truncate p0;480 ftruncate f;481 thr_kill2;482 freebsd12_shm_open p0;483 shm_unlink t0;484 cpuset s0:4;485 cpuset_setid;486 cpuset_getid s3:4;487 cpuset_getaffinity B4:3;488 cpuset_setaffinity i4:3;489 faccessat P1;490 fchmodat P1;491 fchownat P1;492 fexecve f a1 a2;493 freebsd11_fstatat P1 s2:120
494 futimesat P1 S2:32;495 linkat P1 P3;496 mkdirat P1;497 mkfifoat P1;498 freebsd11_mknodat P1;499 openat P1;500 readlinkat P1 o2;501 renameat P1 P3;502 symlinkat p0 P2;503 unlinkat P1;504 posix_openpt;506 jail_get x0;507 jail_set v0;508 jail_remove;509 freebsd12_closefrom;510 __semctl x3;511 msgctl x2;512 shmctl x2;513 lpathconf p0;515 __cap_rights_get g1 s2:16;516 cap_enter;517 cap_getmode s0:4;518 pdfork s0:4;519 pdkill f;520 pdgetpid f s1:4
522 pselect e1 e2 e3 S4:16 S5:16;523 getloginclass T0;524 setloginclass t0;525 rctl_get_racct i0:1 B2:3;526 rctl_get_rules i0:1 B2:3;527 rctl_get_limits i0:1 B2:3;528 rctl_add_rule i0:1 B2:3;529 rctl_remove_rule i0:1 B2:3;530 posix_fallocate f;531 posix_fadvise f;532 wait6 s2:4 s4:288 s5:80;533 cap_rights_limit f S1:16;534 cap_ioctls_limit f x1;535 cap_ioctls_get f x1;536 cap_fcntls_limit f;537 cap_fcntls_get f s1:4;538 bindat f g1 i2:3;539 connectat f g1 i2:3
540 chflagsat P1;541 accept4 f l1;542 pipe2 s0:8;543 aio_mlock x0;544 procctl x3;545 ppoll b0:1 S2:16 S3:16;546 futimens f S1:32;547 utimensat P1 S2:32;550 fdatasync f;551 fstat f s1:224;552 fstatat P1 s2:224;553 fhstat S0:28 s1:224;554 getdirentries f o1 s3:8;555 statfs p0 s1:2344;556 fstatfs f s1:2344;557 getfsstat O0*2344;558 fhstatfs S0:28 s1:2344;559 mknodat P1;560 kevent f z1:2 O3*64 S5:16
561 cpuset_getdomain B4:3 s5:4;562 cpuset_setdomain i4:3;563 getrandom o0;564 getfhat P1 s2:28;565 fhlink S0:28 p1;566 fhlinkat S0:28 P2;567 fhreadlink S0:28 o1;568 funlinkat P1;569 copy_file_range f g2 x;570 __sysctlbyname i0:1 l2 i4:5;571 shm_open2 p0 t4;572 shm_rename t0 t1;573 sigfastblock;574 __realpathat P1 T2;575 close_range;577 __specialfd i1:2;578 aio_writev x0;579 aio_readv x0;580 fspacectl f S2:16 s4:16;581 sched_getcpu;582 swapoff p0;583 kqueuex;584 membarrier
585 timerfd_create;586 timerfd_gettime f s1:32;587 timerfd_settime f S2:32 s3:32;588 kcmp;589 getrlimitusage s2:8;591 setcred x1;593 inotify_add_watch_at f P2;594 inotify_rm_watch f`;

/** ioctl and fcntl, as BY: by request, what goes in and what comes out, in bytes. */
const BY: Record<number, Record<number, [number, number]>> = {
	54: {
		0x4004667f: [0, 4], 0x8004667e: [4, 0], 0x8004667d: [4, 0], 0x4004667b: [0, 4], 0x8004667c: [4, 0], 0x4004667a: [0, 4], 0x20006601: [0, 0], 0x20006602: [0, 0], // FIONREAD, FIONBIO, FIOASYNC, FIOGETOWN, FIOSETOWN, FIODTYPE, FIOCLEX, FIONCLEX
		0xc0086661: [8, 8], 0xc0086662: [8, 8], 0x40046677: [0, 4], 0x40046676: [0, 4], // FIOSEEKDATA, FIOSEEKHOLE, FIONWRITE, FIONSPACE
		0x402c7413: [0, 44], 0x802c7414: [44, 0], 0x802c7415: [44, 0], 0x802c7416: [44, 0], 0x40087468: [0, 8], 0x80087467: [8, 0], // TIOCGETA, TIOCSETA, TIOCSETAW, TIOCSETAF, TIOCGWINSZ, TIOCSWINSZ
		0x40047477: [0, 4], 0x80047476: [4, 0], 0x40047463: [0, 4], 0x4004740f: [0, 4], 0x2000741c: [0, 0], 0x20007461: [0, 0], 0x20007471: [0, 0], 0x2000745e: [0, 0], 0x80047410: [4, 0], 0x40047473: [0, 4], // TIOCGPGRP, TIOCSPGRP, TIOCGSID, TIOCGPTN, TIOCPTMASTER, TIOCSCTTY, TIOCNOTTY, TIOCDRAIN, TIOCFLUSH, TIOCOUTQ
		0x40046480: [0, 4], 0x40086481: [0, 8], 0x20006487: [0, 0], // DIOCGSECTORSIZE, DIOCGMEDIASIZE, DIOCGFLUSH
	},
	// F_OGETLK to F_OSETLKW (7 to 9) aren't here. F_GETLK, F_SETLK, F_SETLKW, F_SETLK_REMOTE move a struct flock, F_KINFO a struct kinfo_file.
	92: { 0: [0, 0], 1: [0, 0], 2: [0, 0], 3: [0, 0], 4: [0, 0], 5: [0, 0], 6: [0, 0], 10: [0, 0], 11: [32, 32], 12: [32, 0], 13: [32, 0], 14: [32, 0], 15: [0, 0], 16: [0, 0], 17: [0, 0], 18: [0, 0], 19: [0, 0], 20: [0, 0], 21: [0, 0], 22: [4, 1392] },
};
/** What an ioctl that isn't in BY_FREEBSD moves: the request itself says it (sys/ioccom.h). A structure may still point to more, so such a call is noData. */
const ioctlBytes = (request: number): [number, number] => { const r = request >>> 0, n = (r >>> 16) & 0x1fff; return [r & 0x80000000 ? n : 0, r & 0x40000000 ? n : 0]; };

/** The Linux call whose effect on descriptors, folders and processes this one has, for track() and for the special cases in calls.ts. */
const ROLES: Record<number, { like: number; /** The argument with the flags that have a close-on-exec bit, and that bit. */ flags?: number; cloexec?: number; name?: string; note?: string }> = {
	5: { like: 56, flags: 1, cloexec: 0x100000, note: "no directory argument: files[0] is still the path" },
	499: { like: 56, flags: 2, cloexec: 0x100000 },
	6: { like: 57 }, 41: { like: 23 },
	90: { like: 24, note: "no flags: the new descriptor is never close-on-exec. dup2(x, x) changes nothing" },
	92: { like: 25, note: "F_DUPFD 0, F_DUPFD_CLOEXEC 17 (Linux 1030), F_SETFD 2, F_DUP2FD 10 and F_DUP2FD_CLOEXEC 18 (to the number in argument 2)" },
	54: { like: 29, note: "FIOCLEX 0x20006601, FIONCLEX 0x20006602" },
	12: { like: 49 }, 13: { like: 50 },
	61: { like: 51 },
	97: { like: 198, flags: 1, cloexec: 0x10000000 }, 135: { like: 199, flags: 1, cloexec: 0x10000000 },
	30: { like: 202 }, 541: { like: 242, flags: 3, cloexec: 0x10000000 }, 471: { like: 202, note: "sctp_peeloff: a socket" },
	542: { like: 59, flags: 1, cloexec: 0x100000 },
	42: { like: 59, note: "freebsd10_pipe: the two descriptors come back in x0 and x1, nothing in memory" },
	362: { like: 20, name: "[kqueue]", note: "never close-on-exec. A child of fork doesn't get it: remove descriptors named [kqueue] from the copy (a child of rfork that shares them keeps it)" },
	583: { like: 20, flags: 0, cloexec: 1, name: "[kqueue]", note: "KQUEUE_CLOEXEC is 1; a child doesn't get it either" },
	585: { like: 85, flags: 1, cloexec: 0x100000 },
	577: { like: 19, name: "[eventfd]", note: "__specialfd(type 1, { u32 initval, u32 flags }, 8): eventfd, its flags in memory at argument 1 + 4 (EFD_CLOEXEC 0x100000). Type 2 is inotify, { u32 flags }" },
	571: { like: 279, flags: 1, cloexec: 0x100000, note: "memfd_create is shm_open2 with a path of 1 (SHM_ANON, no pointer: don't read it), its name is argument 4. With a real path it is a POSIX shared memory object" },
	482: { like: 279, flags: 1, cloexec: 0x100000, note: "always close-on-exec. A path of 1 is SHM_ANON" },
	504: { like: 56, flags: 0, cloexec: 0x100000, name: "/dev/ptmx", note: "posix_openpt has no path" },
	518: { like: 220, flags: 1, cloexec: 2, name: "[process]", note: "pdfork: the child's descriptor is in memory at argument 0" },
	128: { like: 38 }, 501: { like: 38 },
	575: { like: 436 }, 509: { like: 436, note: "closefrom(low): all from argument 0 on" },
	59: { like: 221 }, 492: { like: 281, note: "fexecve: the program is descriptor 0's file" }, 415: { like: 221 },
	2: { like: 220 }, 66: { like: 220 }, 251: { like: 220, note: "flags: RFPROC 0x10, RFFDG 4 (copy), RFCFDG 0x1000 (none), else shared. RFMEM 0x20" },
	455: { like: 435, note: "a thread: thr_param in memory at argument 0" },
	1: { like: 94 }, 431: { like: 93 }, 417: { like: 139 }, 477: { like: 222, note: "PROT_WRITE 2 and MAP_SHARED 1 as on Linux. MAP_ANON is 0x1000" },
	7: { like: 260, note: "out only if the result is over 0" }, 532: { like: 260, note: "wait6: out only if the result is over 0" },
	244: { like: 115, note: "j3 only if flags (argument 1) don't have TIMER_ABSTIME, 1. The error is the result" },
	29: { like: 207, note: "MSG_TRUNC is 0x10" },
};

export const ERRORS: Record<number, string> = { 1: "EPERM", 2: "ENOENT", 3: "ESRCH", 4: "EINTR", 5: "EIO", 6: "ENXIO", 7: "E2BIG", 8: "ENOEXEC", 9: "EBADF", 10: "ECHILD", 11: "EDEADLK", 12: "ENOMEM", 13: "EACCES", 14: "EFAULT", 15: "ENOTBLK", 16: "EBUSY", 17: "EEXIST", 18: "EXDEV", 19: "ENODEV", 20: "ENOTDIR", 21: "EISDIR", 22: "EINVAL", 23: "ENFILE", 24: "EMFILE", 25: "ENOTTY", 26: "ETXTBSY", 27: "EFBIG", 28: "ENOSPC", 29: "ESPIPE", 30: "EROFS", 31: "EMLINK", 32: "EPIPE", 33: "EDOM", 34: "ERANGE", 35: "EAGAIN", 36: "EINPROGRESS", 37: "EALREADY", 38: "ENOTSOCK", 39: "EDESTADDRREQ", 40: "EMSGSIZE", 41: "EPROTOTYPE", 42: "ENOPROTOOPT", 43: "EPROTONOSUPPORT", 44: "ESOCKTNOSUPPORT", 45: "EOPNOTSUPP", 46: "EPFNOSUPPORT", 47: "EAFNOSUPPORT", 48: "EADDRINUSE", 49: "EADDRNOTAVAIL", 50: "ENETDOWN", 51: "ENETUNREACH", 52: "ENETRESET", 53: "ECONNABORTED", 54: "ECONNRESET", 55: "ENOBUFS", 56: "EISCONN", 57: "ENOTCONN", 58: "ESHUTDOWN", 59: "ETOOMANYREFS", 60: "ETIMEDOUT", 61: "ECONNREFUSED", 62: "ELOOP", 63: "ENAMETOOLONG", 64: "EHOSTDOWN", 65: "EHOSTUNREACH", 66: "ENOTEMPTY", 67: "EPROCLIM", 68: "EUSERS", 69: "EDQUOT", 70: "ESTALE", 71: "EREMOTE", 72: "EBADRPC", 73: "ERPCMISMATCH", 74: "EPROGUNAVAIL", 75: "EPROGMISMATCH", 76: "EPROCUNAVAIL", 77: "ENOLCK", 78: "ENOSYS", 79: "EFTYPE", 80: "EAUTH", 81: "ENEEDAUTH", 82: "EIDRM", 83: "ENOMSG", 84: "EOVERFLOW", 85: "ECANCELED", 86: "EILSEQ", 87: "ENOATTR", 88: "EDOOFUS", 89: "EBADMSG", 90: "EMULTIHOP", 91: "ENOLINK", 92: "EPROTO", 93: "ENOTCAPABLE", 94: "ECAPMODE", 95: "ENOTRECOVERABLE", 96: "EOWNERDEAD", 97: "EINTEGRITY" };

const PLAIN = [429, 244, 530, 531]; // sigwait, clock_nanosleep, posix_fallocate, posix_fadvise: the errno is the result
const i32 = (v: bigint | undefined): number => Number(BigInt.asIntN(32, v ?? 0n));
const word = (b: Uint8Array | undefined, at = 0): number | undefined => (b ? new DataView(b.buffer, b.byteOffset).getInt32(at, true) : undefined);
/** Which descriptors there are, and what they stand for, after a call. */
function track(c: Call, r: number, ok: boolean, f: Files, all: Iterable<Files>, read: (va: number, n: number) => Uint8Array | undefined): void {
	const role = ROLES[c.nr], as = role?.like, a = c.args.map(i32);
	const flags = role?.flags === undefined ? 0 : a[role.flags]!, cloexec = !!(flags & (role?.cloexec ?? 0));
	const put = (fd: number | undefined, name: string | undefined, x = cloexec): void => { if (fd !== undefined) f.fd.set(fd, { name, cloexec: x }); };
	if (c.nr === 6) f.fd.delete(a[0]!);
	if (!ok || as === undefined) return;
	switch (c.nr) {
		case 90: if (a[0] !== a[1]) put(r, c.files[0]); return; // dup2
		case 92: { // fcntl
			if (a[1] === 0 || a[1] === 17 || a[1] === 10 || a[1] === 18) put(r, c.files[0], a[1] >= 17);
			else if (a[1] === 2) { const e = f.fd.get(a[0]!); if (e) e.cloexec = !!(a[2]! & 1); }
			return;
		}
		case 54: { const e = f.fd.get(a[0]!); if (e && (a[1] === 0x20006601 || a[1] === 0x20006602)) e.cloexec = a[1] === 0x20006601; return; }
		case 575: for (const k of [...f.fd.keys()]) if (k >= a[0]! >>> 0 && k <= a[1]! >>> 0) { if (a[2]! & 4) f.fd.get(k)!.cloexec = true; else f.fd.delete(k); } return;
		case 509: for (const k of [...f.fd.keys()]) if (k >= a[0]!) f.fd.delete(k); return;
		case 42: put(r, `[pipe ${c.at} a]`); return; // the other one is in x1, which nobody keeps
		case 135: case 542: { const b = read(Number(c.args[c.nr === 542 ? 0 : 3]!), 8), what = c.nr === 542 ? "pipe" : "socket"; put(word(b), `[${what} ${c.at} a]`); put(word(b, 4), `[${what} ${c.at} b]`); return; }
		case 577: { const to = read(Number(c.args[1]!), 8); put(r, a[0] === 1 ? "[eventfd]" : "[inotify]", !!((word(to, a[0] === 1 ? 4 : 0) ?? 0) & 0x100000)); return; }
		case 571: case 482: put(r, c.args[0] === 1n ? `[memfd ${c.nr === 571 && c.given[0] ? new TextDecoder().decode(c.given[0]) : ""}]` : `[shm ${c.paths[0]}]`, c.nr === 482 || cloexec); return;
		case 518: put(word(read(Number(c.args[0]!), 4)), "[process]"); return;
		case 128: case 501: { const [from, to] = c.files; if (from && to) for (const p of all) if (p.cwd === from || p.cwd?.startsWith(`${from}/`)) p.cwd = to + p.cwd.slice(from.length); return; }
	}
	if (as === 56) put(r, role!.name ?? c.files[0]);
	else if (as === 23) { put(r, f.fd.get(a[0]!)?.name, false); c.files.push(f.fd.get(r)?.name); }
	else if (as === 49 || as === 50) f.cwd = c.files[0];
	else if (as === 51) f.cwd = rooted(f.cwd, c.files[0]);
	else if (as === 198 || as === 202 || as === 242) { const name = `[socket ${c.at}]`; put(r, name); c.files.push(name); }
	else if (as === 20 || as === 85) put(r, role!.name ?? "[timerfd]");
}
export const FREEBSD: System = {
	spec: specs(Object.fromEntries(T.trim().split(/[;\n]/).map((x) => { const at = x.indexOf(" "); return [Number(x.slice(0, at)), x.slice(at + 1)]; }))), by: BY, request: (nr, r) => (nr === 54 ? ioctlBytes(r) : undefined),
	as: (nr) => ROLES[nr]?.like ?? -1, args: 8, direct: (nr) => nr === 0 || nr === 198,
	ret: (nr, x0, flags) => (flags & 0x2000_0000 || (PLAIN.includes(nr) && x0) ? -BigInt.asIntN(32, x0) : x0),
	trunc: 0x10, msg: { size: 48, flags: 44, short: true }, track, fork: (f) => { for (const [k, v] of f.fd) if (v.name === "[kqueue]") f.fd.delete(k); }, start: 0, random: 16,
};

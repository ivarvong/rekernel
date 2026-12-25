#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""freebsd-calls.ts against FreeBSD's source and headers.   check-calls.py freebsd-calls.ts SYS INCLUDE     (SYS: sys/ of src.txz, INCLUDE: usr/include of base.txz; needs clang)"""
import re, subprocess, sys
ts, src, inc = open(sys.argv[1]).read(), sys.argv[2], sys.argv[3]
T = {int(x.split(' ')[0]): x.split(' ')[1:] for x in re.split(r'[;\n]', re.search(r'T_FREEBSD = `\n(.*?)`', ts, re.S)[1])}
bad = 0; checks = {}
# where syscalls.master itself has it the wrong way round, and calls whose data isn't followed anyway
KNOWN = ('257 lio_listio: argument 3', '289 preadv: argument 1', '343 sigpending: argument 0', '474 sctp_generic_recvmsg', '488 cpuset_setaffinity: argument 4')
def wrong(*a):
    global bad
    if str(a[0]).startswith(KNOWN): return
    bad += 1; print(*a)
master = {}
for nr, kind, body in re.findall(r'^(\d+)\s+AUE_\w+\s+(\S+)\s*\{(.*?)\n\t\}', open(src + '/kern/syscalls.master').read(), re.S | re.M):
    m = re.search(r'(\w+)\(\s*(.*?)\s*\);', body, re.S)
    if m: master.setdefault(int(nr), (kind, m[1], [re.sub(r'\s+', ' ', a.strip()) for a in m[2].split(',\n') if a.strip() not in ('void', '')]))
C = {'': None}
for nr, (name, *ops) in T.items():
    if nr not in master: wrong(nr, name, 'is not in syscalls.master'); continue
    kind, real, args = master[nr]
    if re.sub(r'^freebsd\d+_', '', name) != real: wrong(nr, name, 'is called', real)
    if name.startswith('freebsd') != ('COMPAT' in kind): wrong(nr, name, kind)
    by, whole = {}, False
    for op in ops:
        m = re.fullmatch(r'(\w)(\d?)(?:[:*](\d+))?', op)
        if not m: wrong(nr, name, 'op', op); continue
        k, n, x = m[1], m[2], m[3]
        if k == 'f': by[0] = by.get(0, '') + 'f'; continue
        if k == 'U' or (k == 'x' and not n): whole = True; continue
        by[int(n)] = by.get(int(n), '') + k
        if k == 'c': by[int(n) + 1] = 'c'
        if k == 'l': by[int(n) + 1] = 'l'
        if k in 'sSyjN' and int(n) < len(args):
            t = re.search(r'struct (\w+) \*|(\w+) \*\w+(?:\[\d\])?$', args[int(n)])
            if t and x: checks[f'{nr} {name} {n}'] = ((f'struct {t[1]}' if t[1] else t[2]) + ('[2]' if re.search(r'(reads|writes)_\(2\)', args[int(n)]) or nr in (138, 276) else ''), int(x), k)
    for i, a in enumerate(args):
        ptr = '*' in a or '_z_' in a or a.startswith(('struct', 'ptr'))
        got = by.get(i)
        if ptr and not got and not whole and not re.search(r'void \*(addr|shmaddr|value)$|char \*nsize|thr_exit', a) and name not in ('thr_exit', 'sigreturn', 'sigfastblock'): wrong(f'{nr} {name}: argument {i} ({a}) is a pointer and has no rule')
        if got and not ptr and got not in ('f', 'g', 'c', 'x'): wrong(f'{nr} {name}: argument {i} ({a}) is no pointer and has {got}')
        if got and ptr:
            g = got.replace('f', '')
            if '_In_z_' in a or '_In_opt_z_' in a:
                if not set(g) <= set('pPtax'): wrong(f'{nr} {name}: argument {i} ({a}) is text and has {got}')
            elif re.match(r'_In', a) and not re.match(r'_Inout', a) and not set(g) <= set('SivnmaxzwtTkpPeM') : wrong(f'{nr} {name}: argument {i} ({a}) goes in and has {got}')
            elif re.match(r'_Out', a) and not set(g) <= set('soOVNlyjBTxe'): wrong(f'{nr} {name}: argument {i} ({a}) comes out and has {got}')
    for i in by:
        if i >= len(args) and args: wrong(f'{nr} {name}: there is no argument {i}')
    if 'f' in by.get(0, '') and not re.search(r'\bint \w*(fd\w*|s|sd|filedes|mqd|infd|from)$|u_int (fd|from)$|fdes$', args[0]): wrong(f'{nr} {name}: is argument 0 a descriptor? {args[0]}')
    if args and 'f' not in by.get(0, '') and re.search(r'\bint (fd|s|filedes|fdes)$', args[0]) and 'P' not in by.get(1, '') and name not in (): wrong(f'{nr} {name}: argument 0 is a descriptor')
left = [f'{nr} {m[1]}' for nr, m in master.items() if nr not in T and 'COMPAT' not in m[0] and 'OBSOL' not in m[0]]
print(len(T), 'calls. Without a rule and in use:', ', '.join(left))
# sizes and numbers
hdr = '''#define _WANT_FREEBSD11_STAT
#define _WANT_FREEBSD11_STATFS
#include <sys/param.h>
#include <sys/types.h>
#include <sys/mount.h>
#include <sys/stat.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <sys/timex.h>
#include <sys/resource.h>
#include <sys/wait.h>
#include <sys/event.h>
#include <sys/thr.h>
#include <sys/umtx.h>
#include <sys/ioctl.h>
#include <sys/filio.h>
#include <sys/disk.h>
#include <sys/ttycom.h>
#include <sys/capsicum.h>
#include <sys/mman.h>
#include <sys/procdesc.h>
#include <sys/acl.h>
#include <sys/extattr.h>
#include <sys/user.h>
#include <sys/ucontext.h>
#include <sys/mqueue.h>
#include <sys/specialfd.h>
#include <sys/rtprio.h>
#include <termios.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <sched.h>
#include <time.h>
#include <unistd.h>
#include <semaphore.h>
'''
out = []
for who, (t, n, k) in checks.items():
    t = {'struct timezone': 'struct timezone', 'semid_t': 'intptr_t', 'struct ffclock_estimate': None, 'struct freebsd11_nstat': None, 'struct __ucontext': 'ucontext_t', 'struct kinfo': None, 'struct siginfo': 'siginfo_t', 'struct sigaltstack': 'stack_t', 'struct __siginfo': 'siginfo_t', 'ffcounter': 'uint64_t', 'struct acl': None, 'cap_rights_t': 'cap_rights_t', 'char': None, 'struct umtx': None}.get(t, t)
    if t and not (k == 'N'): out.append((f'sizeof({t})', n, who))
for l in re.findall(r'^\t\t(0x.*?), // (.*)$', ts, re.M):
    for q, name in zip(re.findall(r'(0x[0-9a-f]+): \[(\d+), (\d+)\]', l[0]), l[1].split(', ')):
        out.append((f'(unsigned)({name})', int(q[0], 0), name)); r = int(q[0], 0); n = r >> 16 & 0x1fff
        if (int(q[1]), int(q[2])) != (n if r & 1 << 31 else 0, n if r & 1 << 30 else 0): wrong(name, q)
K = '''F_DUPFD 0;F_GETFD 1;F_SETFD 2;F_GETFL 3;F_SETFL 4;F_GETOWN 5;F_SETOWN 6;F_DUP2FD 10;F_GETLK 11;F_SETLK 12;F_SETLKW 13;F_SETLK_REMOTE 14;F_READAHEAD 15;F_RDAHEAD 16;F_DUPFD_CLOEXEC 17;F_DUP2FD_CLOEXEC 18;F_ADD_SEALS 19;F_GET_SEALS 20;F_ISUNIONSTACK 21;F_KINFO 22;sizeof(struct_flock) 32;sizeof(struct_kinfo_file) 1392
O_CLOEXEC 0x100000;SOCK_CLOEXEC 0x10000000;FD_CLOEXEC 1;CLOSE_RANGE_CLOEXEC 4;O_CREAT 0x200;O_NONBLOCK 4;O_APPEND 8;O_DIRECTORY 0x20000;O_EXCL 0x800;O_TRUNC 0x400;O_SYNC 0x80;AT_FDCWD -100;AF_INET 2;AF_INET6 28;AF_UNIX 1;KQUEUE_CLOEXEC 1;PD_CLOEXEC 2;EFD_CLOEXEC2 0x100000;MSG_TRUNC 0x10;TIMER_ABSTIME 1
RFPROC 0x10;RFFDG 4;RFCFDG 0x1000;RFMEM 0x20;MAP_SHARED 1;PROT_WRITE 2;MAP_ANON 0x1000;SPECIALFD_EVENTFD 1;SPECIALFD_INOTIFY 2;(long)SHM_ANON 1;offsetof(struct_thr_param,child_tid) 48;offsetof(struct_thr_param,parent_tid) 56;sizeof(struct_thr_param) 104;sizeof(struct_msghdr) 48;offsetof(struct_msghdr,msg_iovlen) 24;offsetof(struct_msghdr,msg_controllen) 40;offsetof(struct_msghdr,msg_flags) 44;sizeof(struct_kevent) 64;sizeof(struct_statfs) 2344;sizeof(struct__umtx_time) 24
UMTX_OP_WAIT 2;UMTX_OP_MUTEX_LOCK 5;UMTX_OP_CV_WAIT 8;UMTX_OP_WAIT_UINT 11;UMTX_OP_RW_RDLOCK 12;UMTX_OP_RW_WRLOCK 13;UMTX_OP_WAIT_UINT_PRIVATE 15;UMTX_OP_MUTEX_WAIT 17;UMTX_OP_SEM_WAIT 19;UMTX_OP_SEM2_WAIT 23;UMTX_OP_NWAKE_PRIVATE 21;UMTX_OP_SEM2_WAKE 24;UMTX_OP_SHM 25;UMTX_OP_ROBUST_LISTS 26;UMTX_OP_GET_MIN_TIMEOUT 27;UMTX_OP_SET_MIN_TIMEOUT 28;UMTX_OP_MUTEX_WAKE2 22'''
for l in re.split(r'[;\n]', K): n, v = l.rsplit(' ', 1); n = re.sub(r'struct_(?=[a-z_])', 'struct ', n); out.append((f'(long long)({n})', int(v, 0), n)) if n != 'EFD_CLOEXEC2' else None
prog = hdr + '#include <stddef.h>\n' + '\n'.join(f'long long v{i} = {e};' for i, (e, _, _) in enumerate(out))
r = subprocess.run(['clang-18', '--target=aarch64-unknown-freebsd14', '-nostdinc', '-isystem', inc, '-isystem', '/usr/lib/llvm-18/lib/clang/18/include', '-ferror-limit=0', '-w', '-S', '-o', '-', '-x', 'c', '-'], input=prog, capture_output=True, text=True)
base = hdr.count('\n') + 1
for line, msg in re.findall(r'<stdin>:(\d+):\d+: error: (.*)', r.stderr): 
    i = int(line) - base - 1; print('not checked:', out[i][2] if 0 <= i < len(out) else line, '-', msg)
if r.returncode: # once more without those that don't compile
    skip = {int(l) - base - 1 for l in re.findall(r'<stdin>:(\d+):\d+: error', r.stderr)}
    prog = hdr + '#include <stddef.h>\n' + '\n'.join(f'long long v{i} = {e};' for i, (e, _, _) in enumerate(out) if i not in skip)
    r = subprocess.run(['clang-18', '--target=aarch64-unknown-freebsd14', '-nostdinc', '-isystem', inc, '-isystem', '/usr/lib/llvm-18/lib/clang/18/include', '-w', '-S', '-o', '-', '-x', 'c', '-'], input=prog, capture_output=True, text=True); print(r.stderr[:500])
vals = {}
for i, v in re.findall(r'^v(\d+):\n\s+\.xword\s+(-?\d+)', r.stdout, re.M): vals[int(i)] = int(v)
for i, (e, want, who) in enumerate(out):
    if i in vals and vals[i] != want: wrong(f'{who}: {e} is {vals[i]} (0x{vals[i] & 0xffffffffffffffff:x}) and not {want}')
print(len(vals), 'of', len(out), 'sizes and numbers checked by the headers.', bad, 'wrong'); sys.exit(bad > 0)

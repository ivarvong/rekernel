# A small illumos arm64 userland, built on Linux with GNU tools

State (Dec 24, 2026): illumos's own `dtrace` command, its libraries, `ld.so.1`, `libc.so.1` and the Bourne shell are
built from the pinned gate and run in QEMU and in our machine. One source file is changed (user.patch, 28 lines).

`../build.sh` does all of this. By hand, on a copy of this folder (the scripts write build/ and proto/ beside themselves):

    export IL_SRC=GATE/usr/src JOBS=2        # the pinned source, never written to
    python3 tools/build.py                   # everything, about 2 minutes; later runs only what changed
    python3 tools/build.py libdtrace proto   # single steps; the steps are the functions in tools/build.py, in order

A changed source file goes to overlay/<path below usr/src>: doprnt.c with user.patch applied. `build.py patch` writes the patch from there.
Result: `proto/`, 62 files, 5.0 MB, no symbolic links (the kernel mounts an ISO 9660 root without Rock Ridge).
`/sbin/init` runs /etc/rc; ../run/root brings the one that reads commands from the console. src/rc runs every file in /etc/rc.d instead;
tests/etc/rc.d has two such files, for the shell and for dtrace.

## What the kernel must bring

- `aarch64/pipe` in modules.txt. Without it `pipe()` ends the caller with "Bad System Call" (it is a loadable system call).
- CTF type data in the modules, or `/usr/lib/dtrace/*.d` does not load and `curthread`, `fds[]`, `curpsinfo`,
  `args[]` do not resolve (`-xnolibs` works without). `tools/ctfkernel.py KOBJ KROOT WORK` adds it, using the gate's own
  ctfconvert and ctfmerge, built here for Linux. It needs the modules' .o files, compiled with `-g -gdwarf-4`.
  About a minute. It changes the module files in place.
- The console: init tries the serial port, `/devices/pl011@9000000:a,cu` or `:0,cu`, before /dev/console.
- pid and USDT probes need the fasttrap module of ../dtrace. With them, `pid$target` probes on single functions of the program and of libc fire from this dtrace command, entry and return, and `ustack()` names the callers. Probes on all of libc need `-x evaltime=postinit`: see the limits in [../dtrace/README.md](../dtrace/README.md#limits).

## How it is built

- tools/mk.py reads the gate's makefiles (variables, includes, `:=` assignments, rules). Object lists, source paths and
  flags come from there; tools/blib.py turns the flags into GCC 14 ones as tools/cw does. Nothing is listed by hand
  except the libraries and commands themselves, and the zlib sources.
- tools/headers.py installs 1706 headers as "make install_h" would, including the generated ones (rpcgen, privs.awk,
  usbdevs). Not made: 8 headers of libbsm, libcurses, libkrb5, libsqlite (build/hdr.log).
- Compiler: aarch64-linux-gnu-gcc-14 -nostdinc, Linux macros undefined, illumos ones defined. No glibc: only libgcc.a
  (long double arithmetic) is linked in. `-msave-args` and `-fno-clone-functions` exist only in illumos's GCC: left out.
  `#pragma init/fini` is ignored by a Linux GCC: such files are compiled through a wrapper that emits the same calls.
- Host tools from the gate, built for Linux: rpcgen, sgsmsg, yacc, lex, ctfconvert, ctfmerge, ctfdump. hostcompat/ holds
  stand-in headers. lex needed three edits, made on a copy at build time: `index()` renamed, stderr as an initializer,
  and one narrow string read as a wide one.
- Linking: GNU ld plus tools/link.py, which adds what only illumos's ld writes: DT_SUNW_RTLDINF (libc's handshake with
  ld.so.1), .SUNW_syminfo with DT_SUNW_FILTER (dlopen & co. in libc are filters on ld.so.1, the math ones on libm.so.0),
  PT_SUNWSTACK. It zeroes the places of RELATIVE relocations, because ld.so.1 adds to what is there.
- Mapfiles become one GNU version script: the export lists are kept, the version names (ILLUMOS_0.x, SUNW_1.x) are
  dropped. "protected" symbols are bound inside the object, "global" ones are not. No direct bindings, no lazy loading of
  libraries, no .SUNW_ldynsym; instead .symtab is kept in libc, ld.so.1, libdtrace, dtrace, hello, init for `ustack()`.
- Interpreter /lib/ld.so.1 (libld.aarch64.msg), ET_EXEC at 0x400000, 64 KB segment alignment, OSABI 0: elfexec and
  ld.so.1 do not look at it.
- `build.py check`: every undefined symbol resolves through the object's own dependencies, only relocation types that
  ld.so.1 applies (ABS64 COPY GLOB_DAT JUMP_SLOT RELATIVE and the three TLS ones; TLSDESC is avoided), and ld.so.1
  itself has only RELATIVE ones.

## What is real, reduced or stubbed

| part | state |
|---|---|
| libc.so.1 | real, all 807 objects. The plockstat USDT probes are calls to a function that returns 0 (needs `dtrace -G`) |
| ld.so.1 | real; reduced: 118 entry points of liblddbg, libld and librtld return 0, so no LD_DEBUG, no dldump() |
| libdtrace, libproc, librtld_db, libelf, libnsl, libsocket, libgen, libmd, libmp, libm (aarch64), libavl, libnvpair, libcmdutils, libcustr, libdemangle-sys, libsaveargs | real, their full object lists |
| libctf | reduced: without ctf_convert and ctf_dwarf (reading DWARF, a build-time job) |
| libz | the gate's inflate/deflate, plus our own uncompress() (src/uncompr.c), which the gate's copy lacks |
| /usr/lib/dtrace | all 19 .d files. Not built: drti.o, libdtrace_forceload.so |
| dtrace, sh, cat, echo, env, date, sync, true, mkdir, dd, sleep, uname, modinfo, modload | real |
| ls | real, with stubs for ACLs, SIDs and terminfo (src/small_stubs.c) |
| init, uadmin, mount, hello, init0 | our own small programs (src/) |

Not there: `dtrace -G` (needs ld and drti.o), `-C` on scripts (needs /usr/lib/cpp), Java,
name service set-up, the gate's own init and service manager.

`init` mounts a tmpfs over /dev, because the root is read-only, and makes the device links that devfsadm would make.

## Changed gate files (overlay/, user.patch)

- lib/libc/port/print/doprnt.c: five constant arrays take the element type of the literal. illumos's wchar_t is int;
  a GCC for Linux gives wide literals unsigned int, and then refuses the initializer.

## Seen in QEMU

hello (stdio, malloc, TLS, a thread), shell pipes and jobs, and dtrace with: BEGIN, syscall, proc, sched, sysinfo,
vminfo, profile and tick probes, fbt with flowindent, aggregations, quantize, stack(), ustack() with names, copyinstr,
`fds[]`, `curpsinfo`, `print()` of kernel structures, system(), -c. io probes list, but none was made to fire: there is no disk.

In our machine also: `pid$target` probes and lockstat probes with stacks.

Not tried: more than one CPU, long runs, the ip/tcp/udp/nfs/smb .d files with a real event.

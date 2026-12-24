# DTrace for illumos on arm64

`dtrace-arm64.patch` (28 files, applies with `git apply` to richlowe/illumos-gate arm64-gate @
c94a72e9617b6b820f36fafadabec28b2571a9a3) adds the parts of DTrace that arm64 lacked in the kernel. The framework
(`uts/common/dtrace/dtrace.c`, `fasttrap.c`, `lockstat.c`, `sdt_subr.c`) is unchanged. Providers that work: dtrace, syscall, fbt, sdt
(and sched, proc, io, sysinfo, vminfo ...), profile, lockstat, fasttrap (pid and USDT). Not done: dcpc.

## Reproduce

`../build.sh` builds a kernel from the pinned source with the patch and the seven modules of modules.txt. The first tests were made
without illumos's own dtrace command, by a program of our own as /sbin/init in QEMU:

    test/run.sh WORK 240                     # WORK is build.sh's folder; TESTS=short.txt for a few of them, QEMU's options last
    node test/ours.mjs WORK qemu.txt         # then the same image in our machine, beside what the line above printed (kept as qemu.txt)

Its D programs are in test/*.txt, their results on the first build in test/results/ (one and four CPUs, a DEBUG kernel, a GICv3).

## The changes, and why

New (made from the files of the same name in uts/intel, CDDL and copyright lines kept; nothing was copied from FreeBSD):
- `uts/aarch64/dtrace/dtrace_asm.S`, `dtrace_isa.c`: frame pointer, nofault user loads (ldtr), cas, stacks, user stacks (through signal
  frames), registers, arguments, copyin/copyout for probe context, `dtrace_probe_error`.
- `uts/aarch64/dtrace/fbt.c`: entry on `stp x29,x30,[sp,#-N]!` or `sub sp,sp,#N` as the first instruction, return on each `ret`.
- `uts/aarch64/dtrace/sdt.c`, `fasttrap_isa.c` (new design, see its comment), `*.conf`.
- `uts/aarch64/{dtrace,fbt,sdt,systrace,profile,lockstat,fasttrap}/Makefile`.

Changed:
- `uts/aarch64/Makefile.aarch64`, `Makefile.files`: build them. `pkg/manifests/system-kernel-dtrace-providers.p5m`: ship them. Its
  `driver` lines are what fills name_to_major and minor_perm, as on x86, so no change in uts/aarch64/os.
- `uts/common/sys/dtrace.h`: DTRACE_INVOP_* for aarch64, with the frame size in the value; prototypes of dtrace_text_*.
- `uts/common/sys/sdt_impl.h`: the nop and ret of an sdt site.
- `uts/common/dtrace/profile.c`: PROF_ARTIFICIAL_FRAMES 9 for aarch64.
- `uts/common/dtrace/systrace.c`: arg5 of a system call is passed to dtrace_probe() in x6 on arm64, so it can't be found on the stack
  later; a getargval function takes it from the user's registers.
- `uts/armv8/os/trap.c`: a kernel `brk #0x11` goes to dtrace_invop(), and stp, sub, ret, nop are emulated.
- `uts/armv8/ml/exceptions.S`, `genassym.cf`: for stp/sub, move the frame of saved registers down before returning, then store.
- `uts/armv8/os/dtrace_subr.c`: toxic ranges (user range, devices); dtrace_text_writable()/dtrace_text_patch(); a user probe whose
  tracepoint is gone again retries the instruction; deferral of signals for fasttrap's scratch space.
- `uts/aarch64/krtld/kobj_reloc.c`: BUG FIX. A tail-called sdt probe (`b __dtrace_probe_x`) was made a nop, so execution ran into the next
  function. Now a ret.
- `uts/aarch64/kdi/kdi_util.c`: with kmdb loaded, pass DTrace's brk on to the kernel. NOT TESTED.

## How it works

- Text is patched through the segkpm alias, as the static kernel text is mapped read-only. Then dc cvau, dsb, ic ivau, dsb, isb.
- Kernel probes fire from a `brk`. Not traceable by fbt: functions whose names contain from_current_el_/from_lower_el_, trap()
  and the timer reads used by dtrace_gethrtime(), besides the names that intel excludes too.
- fasttrap: `svc #0xc000` replaces the instruction. Branches, adr(p) and literal loads (also of FP registers) are emulated. All others run from
  the 8 bytes before the thread pointer (libc's ul_dinstr/ul_dftret), followed by `svc #0xc001`, always.
  Refused: exception-generating instructions, load/store exclusive, PAC branches, unknown branches.

## Limits

- **`pid$target::main:entry` with `-c` leaves nearly all signals blocked** in the program for the rest of its life, while the program thinks that none is. One that waits for a signal then
  waits for ever. The likely cause: libdtrace has a breakpoint of its own on `main`, and our tracepoint on the same instruction gets in the way of the step over it. Probes on other functions, on `main:return` and
  on later instructions of `main` don't do this.
- **`pid$target:libc.so.1::entry` with `-c`, all functions of libc at once, ends the program with SIGTRAP** at the first probe: ld.so.1 calls into libc before the thread has
  the space that our tracepoints use. `-x evaltime=postinit` works, and so do `-p` and probes on single functions such as `write` or `malloc`.
- `pid$target:::`, every instruction of a program and its libraries, hangs without a message in the 160 MiB of `dtrace.img`. With 1 GiB it works.
- Functions that don't start by making a frame can't be traced by fbt. (With illumos's own gcc and -msave-args more do.)
  Here: about 28,000 fbt probes.
- Loads and stores in probe context can't take a page fault. The port sets the Access Flag and dirty state in software, so copyin of a
  user page that isn't accessed yet, and copyout to a page not written yet, gives a bad address error. `copyinstr(arg0)` in
  `syscall::open:entry` often meets this: keep `arg0`, and read the string in `:return`.
- `syscall::mount:entry` shows 0 for arg6 and arg7.
- Replacing stp/sub/ret with brk while other CPUs run is outside of what the Arm architecture guarantees (only nop, b, bl, brk... are).
  FreeBSD does the same. Not testable in QEMU.
- The caller of a function that ends in a tail-called sdt site is missing from stack(), and so is the caller of a pid return probe
  from ustack(), as the frame is gone by then.
- pid offset probes between ldxr and stxr make the loop never end.
- fbt:::entry plus fbt:::return on everything is too much for QEMU: the kernel ticks 1000 times a second and calls about 120 functions each
  time. DTrace's deadman ends the tracing in some runs ("KILLED" in the results); the system goes on. In our machine that works, but all probes of
  all providers at once end the same way when the clock jumps.

## Seen on the way, not changed

- libdtrace's `dt_modtext_aarch64()` replaces an is-enabled call with a nop that leaves x0 alone, so a disabled probe can look enabled.
- libdtrace's `dt_pid_create_return_probe()` for arm64 adds a word offset (imm26) to a byte offset.
- DEBUG kernel: dboot doesn't link (assfail3 in bitext.c), and the sampling of pageout() panics in page_destroy() for a page of hsfs. Test
  kernels have `set pageout_sampling=0` and more in /etc/system. Neither needs DTrace.

# Claims

December 24, 2026, one cloud computer: x86-64, 4 cores, Ubuntu 24.04, Node 22.24, QEMU 8.2.2. In Node only: no browser, no Cloudflare, no Mac. `WORK` is the folder that `./build.sh WORK` made, and `export ILLUMOS=WORK`. The machine is `../machine`, whose module `../build-machine.sh` makes: 4bd87fc0. illumos needed no change to it.

| # | Claim | Command | Result |
|---|---|---|---|
| I1 | The kernel in `plain.img` is illumos's arm64 kernel with no source file changed | `build.sh WORK` stops unless the source is commit c94a72e9617b with no changed file, before and after. `diff -rq WORK/plain/tree/usr/src WORK/gate/usr/src` shows what the build's copy has different | no C, assembly or header file. 203 Makefiles, in which `kernel/mkfix.py` rewrites two things that GNU make reads differently, and 12 generated files that illumos's own build generates too |
| I2 | It boots in a module without imports to illumos's own shell, and illumos's `ls`, `uname` and C library run | `node run/one.mjs plain 'uname -a; ls /; hello'`; `run/host.mjs` refuses a module that imports | prompt after about 2 s, 358 M instructions |
| I3 | A seed repeats a run | `node run/replay.mjs plain 'hello; for i in 1 2 3 4; do (for k in 1 2 3; do echo $i$k; done)& done; wait; ls -l /usr/bin \| dd bs=512 of=/tmp/x; cat /tmp/x' 10` | 10 of 10 seeds the same twice, once in one go and once in random pieces, in two processes with two V8 compilers, in every byte of the module. 10 end states, 5 different orders in what the programs print |
| I4 | A copy of the running machine goes on like the original | the same | two copies of a snapshot at the prompt and the original that ran on: equal in every byte. 4 seeds from it, 4 paths |
| I5 | illumos's own `dtrace` command runs there, with our patch to the kernel | `node run/one.mjs dtrace 'dtrace -s /scripts/latency.d -c "ls /"'`, and `path.d`, `calls.d` | `path.d` has 28,200 probes on and prints every kernel function on the way of one directory read, a timer interrupt in the middle included |
| I6 | A DTrace script gives the same result twice | `node run/replay.mjs dtrace 'dtrace -s /scripts/latency.d -c "sh /scripts/work.sh"' 4` | 4 of 4 seeds, in every byte of the module, DTrace's output included. 4 end states, 4 different outputs, since the script prints times |
| I7 | DTrace sees here what it sees in QEMU | `sh run/as-qemu.sh dtrace 'dtrace -s /scripts/calls.d -c "ls /"'` | the same, 40 lines: each program's system calls with their counts |
| I8 | The providers work: syscall, fbt, sdt, sched, profile, lockstat, pid and USDT | `dtrace/test/run.sh WORK 240` runs 22 tests in QEMU, with a small program in place of the `dtrace` command. `node dtrace/test/ours.mjs WORK qemu.txt` runs the same image here and compares with what the first printed | 22 of 22 run to their end here. 11 or 12 are the same line for line: system calls, `fbt`, `sdt`, `pid` and USDT, with arguments, return values, stacks and errors. The others count or measure time and differ in that |
| I9 | The `dtrace` command looks into a program, too | `node run/one.mjs dtrace 'dtrace -n "pid\\$target::main:entry { ustack(); }" -c hello'` | `main` with its two callers by name. `hello` waits for no signal: a program that does has [a fault of the patch](dtrace/README.md#limits) in its way |
| I10 | The checks can fail | the replays above plant one look at the clock that is 1 ns off. `node run/limits.mjs bits` flips one bit of guest memory at the prompt | the clock: 1 of 6 noticed for `plain` and 2 of 6 for `dtrace`, since most looks at it are rounded away or never used. The bit: 60 of 60, by the comparison of memory, never by path or output |
| I11 | A script moves the run | `node run/moves.mjs` | see below |
| I12 | It can be rebuilt from this folder | `build.sh` in an empty folder | the hashes in the [README](README.md) |

**A seed alone changes nothing on illumos.** This kernel doesn't ask the processor for random numbers, and there is no disk. What a seed decides is when the clock jumps, as if the machine had been held up (`interruptions()`, about 430 times in a short run). `node run/limits.mjs seeds`: without the jumps, seeds 1, 2 and 3 take one path to one end state; with them, three.

**On I11.** Instructions and virtual time of `scripts/work.sh`, from its first line to its last: seed 1 without jumps, then seeds 1 to 3 with them. DTrace runs inside the guest, so a run with a script is another run than one without it, and each repeats for itself. The `dtrace` command around the work takes about 1,070 M instructions more.

| | seed 1, no jumps | seed 1 | seed 2 | seed 3 |
|---|---|---|---|---|
| plain image | 4.06 M, 4.1 ms | 4.07 M, 6.8 ms | 4.05 M, 6.6 ms | 4.05 M, 5.2 ms |
| dtrace image, no DTrace | 4.02 M, 4.0 ms | 4.02 M, 12.7 ms | 4.02 M, 11.8 ms | 4.01 M, 8.1 ms |
| BEGIN only | 4.12 M, 4.1 ms | 4.09 M, 4.7 ms | 4.06 M, 4.4 ms | 4.21 M, 6.6 ms |
| latency.d | 4.20 M, 4.2 ms | 4.34 M, 8.3 ms | 4.22 M, 8.3 ms | 4.21 M, 7.3 ms |
| calls.d | 4.44 M, 4.4 ms | 4.47 M, 8.9 ms | 4.60 M, 5.3 ms | 4.60 M, 5.6 ms |
| every kernel function, counted | 84.38 M, 84.4 ms | 93.40 M, 175.5 ms | 94.00 M, 188.6 ms | 94.86 M, 194.1 ms |

## Faults we know of

- **With little memory the kernel panics while DTrace runs.** At 112 MiB of guest memory `node run/limits.mjs memory dtrace 112 'dtrace -qn "syscall:::entry { @ = count(); }" -c "sh /scripts/work.sh"' 9` gives 2 panics in 9 seeds, in the thread that frees pages. In the other 7 `dtrace` says that it can't get memory. At 128 MiB: 6 of 6 fine. `dtrace.img` has 160. The likely cause, read and not proven, is in the port: it takes every mapped page of the read-only root for a changed one. The plain image runs at 64 MiB (`memory plain 64`), 10 of 10 seeds, in a module of 86 MiB. At 58 MiB and below it panics while it starts.
- `syscall::mount:entry` shows 0 for `arg6` and `arg7`.
- More limits of the patch are in [dtrace/README.md](dtrace/README.md).

## What this doesn't show

- No published illumos binary: the kernel and its programs are built here, by GCC 14 and GNU ld. illumos's own compiler has extra options that ours lacks.
- Not all of illumos: about 135 kernel modules, a shell and some 20 commands, one processor, no disk, no sockets, no service manager.
- The DTrace patch hasn't run on real hardware. Neither QEMU nor our machine has an instruction cache, so a missing flush would not show.
- Nobody from illumos has seen the patch.

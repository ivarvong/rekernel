# Claims

What this folder claims, how to check each claim, and what the check doesn't show. Commands run from this folder after `bash setup.sh` and `guest/build.sh`, with the kernel from [KERNEL.md](KERNEL.md). `N` stands for `node --disable-warning=ExperimentalWarning`.

**How these were run:** Node 24.24.0 on one x86-64 Linux computer with 4 cores, which other work shared. Test programs were built with Zig 0.16.0 and gcc 13.3.0; other compilers make other programs, so counts of records will differ. "Workerd" is Cloudflare's open-source runtime on the same computer, npm `workerd` 1.20261217.1. **Nothing here has run on Cloudflare's network or on an ARM host.**

| File | SHA-256 |
|---|---|
| `.cache/unkernel-observer.wasm` | `634cd6761a2212fa7b31ec9bf98522481e5b8c8ff62c3042d2295dff6e6a9c51` |
| `wasm/recorder.wasm` | `b1beb66683526de511d10d3e7b5dcfc0c044c7a756f07ce84e97cbbe3a23364c` |

**The page itself:** `N test/page.ts` copies what git has to an empty folder and runs the commands and the example of [README.md](README.md) there. They print what the page shows, given the same compilers.

**What an exit code means:** every test ends with 0 if what it checks holds and with 1 if not. If something it needs is missing, or no seed is given, it says NOT CHECKED and ends with 2. `cost.ts` and `off.ts` only measure.

**"The same run"** means that `Machine.digest()` is equal: a hash of all guest memory, of disks and devices, of the order of every event between guest and host, the virtual time and the instruction count. The console output has to be equal too.

## Are the records right?

| # | Claim | Command | Seeds | Result | What it doesn't show |
|---|---|---|---|---|---|
| 1 | Every record equals what QEMU's registers and Capstone's decoding give, in order. That covers 26 kinds of comparison and use, loads with their values, arithmetic and jumps, in two static programs, one with musl and one with glibc, and the atomic operations of Armv8.1 in a third | `test/qemu-all.sh 1 8 200` | 1 to 8 | 24 of 24 runs, 1,272,141 records | records outside `main`; threads and signals; `CASP` and `LD1`, which the recorder leaves out and counts |
| 2 | That comparison notices mistakes in the recorder: ten planted ones. An eleventh, a write to the guest, is refused when the recorder is built | `test/mutants.sh` | | 11 of 11 | mistakes of kinds we didn't think of |
| 3 | While a thread is watched, no instruction is missed, and every branch goes where its record says | in the output of 7: `wrong way`, `gaps` and `lost`. 6 and 8 fail if one of them isn't 0 | as there | 0 of each; 1,276 million instructions for etcd's two seeds | that every thread is watched, or that the values are right: neither shows in these counters |
| 4 | If the recorder can't match a decision to a comparison, for example after a signal, the record says `flags` and has no values | `unknown flags` in the output of 7 | 1, 2 | 6 in 529 million decisions, loads and so on of etcd, 0 in Redis and SQLite | that all others are right. 5 shows that for one kind of mistake |
| 5 | Flags that a program puts back itself (`MSR NZCV`) are never taken for those of the last comparison | `N test/faults.ts only=msr` | | 300 of 300 say `flags`. An earlier version named the wrong comparison each time | |

In claim 1, some values are allowed to differ, since QEMU and this kernel put things in different places: addresses on the stack and the heap may each move by one constant, and glibc's random stack guard and the room left in the heap's last page may differ. [`test/oracle.py`](test/oracle.py), which works out the expected records, shares no code with the recorder or the emulator. It needs QEMU 8.1 or later, Python 3.12 or later with `capstone`, and `llvm-nm`.

## Does watching change the run?

| # | Claim | Command | Seeds | Result | What it doesn't show |
|---|---|---|---|---|---|
| 6 | The same run without an observer, with one that watches nothing, with the decisions of one program, and with every class, all code and every process | `N test/still.ts seeds=1-6` | 1 to 6 | 6 of 6 in each of 4 rows, 6 different runs | |
| 7 | The same run of etcd (three machines), Redis and SQLite, as Ubuntu ships them | `N test/apps.ts what=etcd seeds=1-2 modes=off,calls,all` and `N test/apps.ts what=sqlite,redis seeds=1-2 modes=off,calls,program,all` | 1, 2 | 2 of 2 in every row | longer runs |
| 8 | The same three machines through a partition and a power cut that tears a disk write, and also when restored from a snapshot and watched only from there | `N test/mesh.ts seeds=1-3` | 1 to 3 | 3 of 3 in each of 4 rows | |
| 9 | In a Durable Object of local `workerd`: the same runs, records and calls as in Node | `WORKERD=<binary> N workerd/compare.ts seeds=1-3` | 1 to 3 | 12 of 12, 12 of 12, 9 of 9 | a deployed object and its limits |
| 10 | This comparison can fail: one bit of guest memory, one bit of a register, time 1 ns late once, one number in the kernel's event buffer | `N test/still.ts plants` | 1 | 4 of 4 caught | |
| 11 | With the guest's JIT on: the same events, time, instructions and output | `N test/apps.ts what=redis,sqlite seeds=1 modes=off,calls,program jit` | 1 | 1 of 1 in every row | equal memory. The emulator's own tables differ, as they do between JIT on and off |

These say that a run isn't changed. A watched run can still end early if one of your callbacks throws: `run()` then rejects with its message.

A restored machine makes one `restart_syscall` in claim 8. It counts as `unknown`, since its result belongs to the call before the snapshot.

## Are the system calls right?

| # | Claim | Command | Seeds | Result | What it doesn't show |
|---|---|---|---|---|---|
| 12 | Clock values, random bytes and counter reads are those that the program printed. Files rebuilt from the recorded writes, truncations and renames alone equal what the guest read back. Names, syncs, and a read that was interrupted and restarted are right | `N test/calls.ts seeds=1-4` | 1 to 4, with two C libraries | all rows full, 5,303 calls | calls that [`guest/calls.c`](guest/calls.c) doesn't make. Data copied by `sendfile` or `copy_file_range` isn't recorded, so a file made that way can't be rebuilt. Such calls say so (`noData`) |
| 13 | The list agrees with one the kernel makes itself: number, result and first argument, by thread | the same | the same | 104 of 104 threads, 4,935 calls | the data |
| 14 | Those checks notice a fault in the list | `N test/calls.ts plants` | 1 | 9 of 9 caught, none found in the list as it was | |
| 15 | On etcd, Redis and SQLite, no call had a buffer cut short, and none was of an unknown kind | as in 7 | 1, 2 | 0 of 73,519, of 45,436 and of 9,732. Calls whose data may be missing (`noData`): 0, 0 and 0 | see 16 to 18 |
| 16 | The table of calls has a rule, or a reason for none, for each pointer that Linux 7.3.4 declares for them | `N test/pointers.ts from=<the kernel's source>` | | 207 pointers of 208 calls | that the rule is right, and what an `ioctl`, `fcntl` or `prctl` request does |
| 17 | What the kernel wrote into a program's memory during a call is in the trace, or the call says that some isn't. The program's memory before and after is compared | `N test/written.ts` | 1 | all of 523,727 changed bytes in 4,572 calls of 104 kinds, made by four test programs, etcd, Redis and SQLite. 5 minutes | calls that these programs don't make. 70 calls during which another thread of the program ran, pages that weren't in memory before the call and shared mappings of files aren't looked at. Of a program's many calls of one kind, the first 10 are |
| 18 | The structures that [`guest/kinds.c`](guest/kinds.c) passed and got, 52 kinds of calls, are in the trace. Without any one of the rules that this needs, 17 or 18 fails | the same, and `N test/written.ts plants` | | 93 of 93; 83 of 83 rules | other requests of `ioctl`, `fcntl` and `prctl` |

## Faults that were found and fixed

Most were found by a test of this folder that tried to break it. Each has a program in [`guest/faults.c`](guest/faults.c) that brings it out. The version from before these fixes fails in each of the ten groups that `N test/faults.ts` goes through; now 27 of 27 checks hold.

| Group | What happened |
|---|---|
| `fork` | A machine restored from a snapshot and watched with `calls: true` never came back from `run()`, if a program's start was still in the kernel's event buffer. Now copies from five moments, with and without `known()`, run to the end, and each write and program start is recorded once |
| `msr` | A record named the wrong comparison, with its values, after the program had set the flags itself |
| `pause` | The first record after `rec.on` was false had the values from before |
| `start` | A program started with `vfork`, `posix_spawn`, `system` or `popen` that waited once lost its later records, or had its parent's name in them. A copy could miss a program's start that the host had already taken out of the kernel's event buffer. If the start is gone from the buffer too, the copy now counts it in `stats().missed` |
| `leader` | A program vanished from the trace when its main thread left with `pthread_exit()` and others went on |
| `long` | A length of terabytes, which the kernel cuts down, ended the run |
| `got` | `recv` with `MSG_TRUNC` was recorded with bytes from behind the buffer. Calls without data weren't counted |
| `many` | More than 256 pieces of executable code ended the run |
| `code` | Changed code was recorded under its old instruction |
| `vec` | Loads and swaps that aren't recorded weren't counted |

In a Go program that is interrupted often, 54,322,931 decisions come right after their comparison. An earlier version named another one, with its values, for 111 of them. Now none does, and 307 say `flags`. That test isn't in this folder.

## What can you find with it?

| # | Claim | Command | Result | What it doesn't show |
|---|---|---|---|---|
| 19 | 16 constants of a stripped test program show in the recorded values: 12 in decisions, 4 in `arith` and `load` | `N test/hidden.ts` and `N test/hidden.ts prog=branches-glibc` | 16 of 16 each | that someone who doesn't know them would find them. The test knows what it looks for |
| 20 | Ubuntu's stripped `redis-server` 7.0.15 stores a string another way from 45 bytes on, and a trace gives that number. Values of 23, 29 and 37 bytes were set, 20 places compare all three with one fixed number, 14 different ones, and the eight between 2 and 5,000 were tried from outside | `N test/redis.ts` | 44, at 2 places. `OBJECT ENCODING` says `embstr` at 44 and `raw` at 45 | a method for programs in general. We knew that Redis has such a limit, and which command shows it |

Compilers write some of these constants another way. gcc 13.3 and Zig 0.17.1 split one mask into two, and Zig 0.17.1 turns `table[i] == 9` into `i == 21`. The test knows both forms.

## Cost

All timings come from a computer that other work shared, so they are noisy. All but the second column of the second table were taken on a slightly older version of the machine, and all on the recorder before the fixes above. The two recorders side by side (`N test/cost.ts times=3`): 1.79 and 1.57 times the run without an observer for the server's decisions, 1.96 and 1.79 for every class, within the noise of this computer, but a small cost of the fixes can't be ruled out.

**Redis**, 158 million user instructions, of which 69 million are the server's: `N test/cost.ts times=5`, median and range of five runs. The script itself prints ratios against the second row.

| | Milliseconds | Against no hook | Recorded |
|---|---|---|---|
| a kernel without the hook | 2281 (2105 to 2463) | 1 | |
| with the hook, no observer | 2655 (2214 to 2826) | 1.16 | |
| an observer that watches nothing | 2380 (2271 to 2910) | 1.04 | |
| system calls with their data | 2909 (2548 to 3073) | 1.28 | 22,714 calls |
| the server's decisions, one record for each place | 3771 (3525 to 4066) | 1.65 | 10,330 records, 0.5 MB |
| up to 100 records for each place | 3971 (3163 to 4423) | 1.74 | 95,526 records, 4.6 MB |
| the same with loads, jumps and arithmetic | 4247 (3800 to 4603) | 1.86 | 774,744 records, 37.2 MB |
| every class | 4553 (4043 to 5240) | 2.00 | 822,314 records, 39.5 MB |

That is about 20 ns for each instruction watched.

**Everything in every process**, against the same kernel with nobody watching (`N test/apps.ts modes=off,all`), measured twice:

| | First | Second |
|---|---|---|
| Redis | 3.1 | 2.9 |
| etcd | 3.8 | 4.0 |
| SQLite | 4.5 | 3.2 |

Without a limit, etcd's decisions alone are 23 million distinct records for each seed, 1.1 GB.

**What the hook costs when nobody watches is not settled.** Four measurements of the same thing, with the hook against without:

| Command | Median | Middle half |
|---|---|---|
| `N test/cost.ts times=3` | 0.94 | |
| `N test/cost.ts times=5` | 1.16 | |
| `N test/off.ts pairs=16` | 1.04 | 0.93 to 1.22 |
| `N test/off.ts pairs=20 cores=2,3` | 0.94 | 0.86 to 1.11 |

The medians fall on both sides of 1. So no cost is shown, and one of up to about 15% can't be ruled out. A quiet computer or an instruction counter would settle it. These two scripts also need the machine's own kernel in `../machine/.cache`.

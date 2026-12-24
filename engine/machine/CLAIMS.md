# Claims

What this folder claims about the machine, how to check each claim, and what the check doesn't show. You can't prove by running it that something is deterministic. You can only try to make two runs differ, so most of these tests change something that must not matter and compare.

All numbers are from one x86-64 Linux computer with four cores that had other work to do, with Node 24.24.0 and the kernel `unkernel-exact.wasm`. "Workerd" is Cloudflare's open-source runtime, from npm, `workerd` 1.20261217.1, on that computer. **Nothing here has run on Cloudflare's network or on an ARM processor.**

"The same" means equal hashes of all guest memory, of every disk, queue and random stream on the host's side, and of the ordered list of everything that passed between guest and host, and equal virtual time and counts of instructions and network frames.

## What has to be built

| What | How | Time | Needed for |
|---|---|---|---|
| The test programs, `guest/build/test.cpio` and `data.img` | `ZIG="python3 -m ziglang" bash guest/build.sh`, after `pip install ziglang`; needs `mkfs.ext4` | half a minute | everything but claim 7 and the first part of 9 |
| The kernel with exact stops and a JIT, `.cache/unkernel-exact.wasm` | [KERNEL.md](KERNEL.md) | about 40 minutes | all numbers here. The tests also pass [with the downloaded kernel](#with-the-downloaded-kernel-only) |
| etcd, Redis and SQLite, `guest/build/apps.img` | `bash guest/build-apps.sh`, on Debian or Ubuntu with `apt`, `dpkg-deb`, `mkfs.ext4` and Ubuntu's archive key. It downloads packages and installs nothing | not measured | claim 5 and the speed table |
| workerd | `npm install workerd`, then its path in `WORKERD`, or on the PATH | seconds | claims 7 to 9 |

With Zig 0.17.1, `guest/build.sh` makes the files that were used here. Their SHA-256 sums are `c9a4b5bc73116554aea405cf3aa87a8be723f37f80fa56c4266387bc7f2d6660` for `test.cpio` and `4d4ec55d1188e13827b5a6894a68dfe0948379602467fa7d2fce080e4aff3e76` for `data.img`. Another compiler can make other programs, and then the counts differ.

Run the commands from this folder, with Node 24.20 or later. Don't edit `src/` meanwhile: each run is a process that reads it. Every test ends with 0 if what it checks holds, and with 1 if not.

## The table

"The test cluster" is three machines that run [`guest/mesh.c`](guest/mesh.c): threads that race each other, TCP between the machines over links that lose, repeat and delay frames, and `fsync` to an ext4 disk. The clock jumps at random instructions so that threads are interrupted anywhere.

| # | Claim | Command | Seeds | Result | What it doesn't show |
|---|---|---|---|---|---|
| 1 | The test cluster replays: three times over, with the machines run in the other order, and with either of V8's two WebAssembly compilers alone, beside two busy processes. Every run is a process of its own | `node test/replay.ts seeds=1-12 load=2` | 1-12 | 12 of 12 in each of 5 rows, and 12 different runs | other computers; runs longer than a few seconds of virtual time |
| 2 | A snapshot is the same when it is taken again from boot. Each branch goes the same way from the snapshot, from its file and from boot. Branches with other seeds differ | same | 1-12, branches a and b | 12 of 12 in each of 8 rows | |
| 3 | The same through a partition and a power cut that tears unflushed writes. A row of its own fails if a cut had nothing to lose | same | 1-12 | 12 of 12, also in the other order | many writes at once: each cut had 1 or 2 at stake |
| 4 | The comparison can fail. One clock read 1 ns late, one bit of a random number, one disk request 1 ns late or one flipped bit of memory, in one of three machines, shows in the events or in guest memory | same, or `node test/replay.ts plants` | 1 | 24 of 24 noticed; 4 of 4 that never happen change nothing | a fault that shows only later than the run ends |
| 5 | Claims 1 and 2 for Ubuntu 24.04's arm64 binaries: three nodes of etcd 3.4.30, Redis 7.0.15 with `appendfsync always`, SQLite 3.45.1 with several writers | `node test/replay.ts what=etcd seeds=1-2 n=6 snap=1500 load=0`; `node test/replay.ts what=redis seeds=1-4 snap=400 load=2`; `node test/replay.ts what=sqlite seeds=1-6 snap=80 load=2` | 1-2; 1-4; 1-6 | 2 of 2, 4 of 4, 6 of 6 in every row | that they do anything right; partitions and power cuts, which this test does to the cluster of claim 3 only |
| 6 | With the guest's JIT, the events, time, counts and output are the same as without | rows of 1, 3 and 5 | as there | all | that memory is the same. The emulator's own tables differ, and root in the guest can read them through `/dev/mem` |
| 7 | One machine in a Durable Object of workerd is the same as in Node after every step of 6 scenarios. In none of these steps, in either, is a clock, timer or source of random numbers called | `WORKERD=... node workerd/compare.ts matrix` | 1, 2, 3, `a-fourth` | 548 of 548 states in 24 runs; 9 of 9 machines that take turns in one process | Cloudflare's own servers, their limits and their processors |
| 8 | The test cluster is the same in Node, in one Durable Object, and with one object for each machine, run at the same time: from boot, through a power cut, from a snapshot kept in SQLite, and branched into new objects | `WORKERD=... node workerd/world.ts seeds=1-4` | 1-4 | 32 of 32 | as in 7 |
| 9 | A fault on workerd's side alone is noticed | `WORKERD=... node workerd/compare.ts --plant clock:500 boot`, also with `rand:1` and `mem:3000000`; for a world, at the end of 8 | 1 | 3 of 3, and 1 of 1. "Noticed" means that it prints FOUND: it ends with 1, as any failure does | |
| 10 | Where the caller stops changes nothing: a run chopped at random ends like the run in one go | `node test/stops.ts seeds=1-12` | 1-12 | machines 36 of 36, in 3,096 pieces; worlds 12 of 12, in 941 pieces | |
| 11 | In a lone machine an event comes at its nanosecond, and never early | same | 1-12 | 4,791 of 4,800 at the exact one. The others fell into work of the kernel, and came at most 49 ns late | that 49 ns is the limit: other programs can make it longer. What falls into a clock jump is late by design |
| 12 | For two runs that part, the first event that differs is named, with the system calls before it | `node bin/diverge.ts b=plant=blk:30@m0` | 1 | it names the disk request that comes 1 ns late | the cause, when that isn't an event |
| 13 | A restored world is the one that was captured: memory, devices, clocks, frames on their way, frames not read, writes not flushed, links, random streams, partitions. Branches don't touch the snapshot or each other | `node test/state.ts` | fixed in the test | 12 of 12, 6 of 6, 4 of 4 | that a restored machine equals the original that ran on. [It doesn't](README.md#snapshots) |
| 14 | A digest notices a change to any part of a snapshot or of a running world. A snapshot is refused on another disk image, and `test/edges.ts` checks the same of a snapshot that never left memory, with the kernel, files and settings of disks too | same | fixed | 40 of 40, 26 of 26, 3 of 3, and 19 of 19 in `edges.ts` | that it resists someone who wants two states with equal digests. It has 64 bits and no secret |
| 15 | A power cut comes at its nanosecond and finds the unflushed writes that the events before it say are there. What survives is the seed's choice | same | 1 | 16 of 16, 3 of 3 | that real disks lose writes in this way |
| 16 | Sampling a lone machine doesn't change its run: no samples, one every 100,000 and one every 7,919 instructions | same | 1-3, with and without faults | 12 of 12 | guest memory, which holds the samples themselves |
| 17 | A host that runs out of memory gives `HostFailure` and never a result. A guest's panic is a result | same | 1 | 13 of 13 | other ways for a host to fail |
| 18 | In a world, frames come on time and no machine runs past the end of its window | `node test/edges.ts` | 1, 2, without clock jumps | 3,465 frames, at most 42 ns late | as in 11 |
| 19 | Sampling all of a world or one of its machines changes nothing: frames, events, clocks, output and disks, through a power cut and a partition, with one of the runs compiled. Nor with clock jumps that overlap | same | 1-3; 1-4 | 9 of 9; 12 of 12 | |
| 20 | A power cut can come at any time, also while a snapshot is taken, and more than once. The machine that boots again has its own faults, clock settings, memory size and name. The cut takes what was inside and spares what comes from outside | same | 1, 2 | 21 of 21, 22 of 22, 32 of 32, 15 of 15, 3 of 3 | |
| 21 | A world whose host failed stays failed, whatever is asked of it | same | 1 | 46 of 46 | |
| 22 | Links, disks, input and telemetry do what the README says. The disk is compared with a plain array over 400 random writes | same | fixed | all | other sizes and patterns |

`test/state.ts` has 18 rows and takes about a minute, `test/edges.ts` has 21 and takes two. `only=<part of a row's name>` runs some of them. Claim 1 takes three minutes on a free computer, claim 5 eight, and the others about a minute or less.

## With the downloaded kernel only

If `.cache/` holds only `kernel.wasm`, from `./fetch.sh`, the tests use it. The seeds then give other runs. What we ran with it, on December 24, 2026:

| Command | Result |
|---|---|
| claims 1 to 4: `node test/replay.ts seeds=1-12 load=2` | 12 of 12 in every row, the JIT's included. All 24 planted drifts noticed |
| claim 5, the three commands of the table | 2 of 2, 4 of 4 and 6 of 6 in every row |
| `node test/state.ts` | 18 of 18 rows |
| `node test/edges.ts` | 21 of 21 rows |
| claims 10 and 11: `node test/stops.ts seeds=1-12` | machines 36 of 36, worlds 12 of 12. 4,792 of 4,800 events at the exact nanosecond, the others at most 47 ns late |
| claim 7: `KERNEL=release WORKERD=... node workerd/compare.ts matrix` | 548 of 548 |
| claim 8: `KERNEL=release WORKERD=... node workerd/world.ts seeds=1-4` | 32 of 32 |

`KERNEL=release` is only for the two scripts in `workerd/`. This was workerd 1.20261217.1.

## Would these tests notice a bug?

[`test/mutants.ts`](test/mutants.ts) puts 108 small bugs into the host, one at a time, and runs `edges.ts` and `state.ts` on each. For the few bugs in `workerd/` it runs claims 7 and 8 instead. 88 of the bugs were written to get past the tests, and 20 are mostly faults that this code really had. **101 of the 108 are noticed.**

The last 45 of those 88 were written when there were already tests, and those tests noticed 8 of them. Then the tests were improved with the list in view, and now 41 are noticed. So these gaps are closed, and nobody knows how many others there are.

The seven that aren't noticed:

| Bug | Why it gets past |
|---|---|
| a rebooted machine's frames from after the cut still go out (`n01`); two copies of a queue share its events (`e11`); SQLite rows are read without asking for an order (`w01`); the end of a window is an event of its own (`r18`) | we know of no run that they change |
| the wall clock starts up to 128 ns off (`e08`) | a small effect that no test looks for |
| after an exact stop, the CPU goes on stopping at the old interval (`r20`) | it only costs time |
| another object's snapshot is read without its last piece, if that is under 1 KiB (`n23`) | it is rare, and loud when it happens: the snapshot is refused as cut short |

One more weakness. Seven bugs are stopped only by the row that looks for the names of clocks, timers and random numbers in the text of `src/`. Without that row, four of them would get past `edges.ts` and `state.ts`. Three entries had a hint in `mutants.json` that named no row, and `mutants.ts` counted them as noticed before it had tested them. It doesn't any more, and all three are noticed.

`node test/mutants.ts check` only checks, in a moment, that all 108 still fit the source. The full run takes long, since each bug that isn't noticed costs three minutes and more. `only=<name>` picks some.

## Speed

A whole run, start included: `node bin/apps.ts run=etcd n=6`, `run=redis` or `run=sqlite`, with `jit` added for the last column. Seed 1, three runs of each, one after the other, in millions of guest instructions per second:

| | Instructions | Interpreted | With the JIT |
|---|---|---|---|
| etcd, 3 nodes | 634 million | 55-63 | 59-64 |
| Redis | 158 million | 50-54 | 50-56 |
| SQLite | 43 million | 42-48 | 38-41 |

**The JIT doesn't help these servers.** It helps long calculations: a loop over integers went from 183 to 2,311 million instructions a second, and md5sum of 98 MB from 196 to 953 million. Those two were single runs of a script that isn't in this repository, so you can't repeat them from here.

etcd's run covers 2.9 seconds of virtual time and takes about 10. Idle time costs almost nothing. The cost of determinism itself, against unkernel's own host with a real clock, hasn't been measured.

## Not proven

- **Cloudflare.** Only workerd on our own computer was tried. A Durable Object has at most 128 MB, and that is the limit of the process, which can hold several objects of one class. By the numbers, three machines don't fit, and etcd as set up here, with 192 MiB for each node, doesn't fit at all. A machine of 32 to 64 MiB in an object of its own may, if Cloudflare doesn't put two of them in one process. An object that is evicted loses its machine unless there is a snapshot.
- **ARM processors, and JavaScript engines other than V8.** Reading the code gives no reason why they should differ, and nobody has tried.
- **Long runs.** The tests in this folder run for seconds of virtual time, and at most hours when the machine is asleep.
- **Several CPUs in a guest.** There is one.
- **That what the guest computes is right.** Only that it is the same each time.
- **Agreement between versions.** Two kernels, or two versions of this folder, give different runs for the same seed.

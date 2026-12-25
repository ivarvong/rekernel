# What was checked on kernels that nobody has changed

Everything here ran on the machine that `kernels/build-machine.sh` makes, sha256 `ff17b9a82822f17b51da362e24220b51ff507f575738f13a217a571e5ad6b500`. None of it says anything about the shared machine (`4bd87fc0…`), and what was shown for that one, such as that it builds itself, isn't shown for this one.

Where: one x86-64 computer with 4 cores, Ubuntu, Node 24.24, on December 25, 2026, but for the table of costs, the comparison with the shared machine and stock Linux's own checks, which are from the 24th. `loadKernel` takes a folder only in Node, so these kernels don't run in a browser or on Workers. `$LINUX` and `$FREEBSD` are the folders that `kernels/linux/build.sh` and `kernels/freebsd/build.sh` make, and `$OWN` is the file of rekernel's own kernel. All commands start in `engine/library`. The tests ran on this tree. The replays, the examples, the attacks, the planted mistakes and the costs ran on the same work before rules, swap, the panel and Bloodline were joined to it.

## Tracing, profiling and fault injection, by system

What `test/kernels.test.ts` asks of each kernel. It is one file with nothing in it for one system but one test about FreeBSD's older calls. `REKERNEL_KERNEL=$LINUX node test/kernels.test.ts`: 27 of its 28 tests on Linux, where the test for FreeBSD doesn't apply, 28 of 28 on FreeBSD, and 24 on rekernel's own kernel, where four don't apply.

| | Linux 7.3.4 | FreeBSD 14.5 |
|---|---|---|
| **Tracing:** each system call with its data, time, process and thread; starts and exits; only the programs that were asked for | works | works |
| comparisons (`watch.compare`) | refused before the boot: `Unsupported` | the same |
| **Profiling:** a sample for each instruction gives the counts that were worked out by hand; samples are the same in a copy | works | works |
| **Fault injection:** a failed write reaches the program and isn't on the disk | works | works |
| a power cut: what a flush covered is there, `drop` forgets the rest, and the disk mounts after 6 cuts at any moment | works | works; `fsync()` itself doesn't flush |
| lost, doubled, late and corrupted frames, partitions | works | works |
| interruptions, which take as long as they say | works | works |
| **Snapshot, branch, going back, replay** | works | works |
| **Seeds:** another one gives other random bytes, ports and addresses, at the start, in a copy, and in a world that goes on | works | works |
| rules for system calls (`rules`), layers such as Bloodline (`watch.layer`), `jit`, programs compiled ahead of time (`compiled`) | refused before the boot: `Unsupported` | the same |

## Seeds, copies and faults

| Claim | Command | Linux 7.3.4 | FreeBSD 14.5 |
|---|---|---|---|
| The same seed gives the same run, from its recipe and from a snapshot in the middle, also through bytes. "The same" is all memory, disks, devices, time and path | `REKERNEL_KERNEL=… node kernels/replays.ts 1 20` | 20 of 20 replays, 40 of 40 copies, 20 different ends; 40 power cuts, 2,390 interruptions, no frame lost in these runs | 20 of 20 replays, 40 of 40 copies, 20 different ends; 40 power cuts, 5,254 interruptions, 12 frames lost |
| That check can fail | the same command replays each recipe with another seed | 20 of 20 refused | 20 of 20 refused |
| A line that was said to be safe is there after a power cut | `node examples/any-kernel.ts $LINUX $FREEBSD` | with `fsync`, 0 of 20 cuts lose one; without, 20 of 20 | with `fsync`, 15 of 20 lose one; without, 20 of 20. On a disk without a cache (`MODE=keep`), 0 of 20 with `fsync` |
| Three systems on one network: FreeBSD serves, Linux and rekernel's own Linux write. Frames are lost, and the server's power goes | `node examples/three-kernels.ts $LINUX $FREEBSD` | 40 of 40 confirmed writes on the disk, 16 frames lost, one power cut. In the replay the memory of all three is the same, and so are all 56,850 events | |

With `replays.ts` each run has a server with threads that race, a slow disk, a client, a network with 1 to 2% loss and doubled frames, interruptions, a planned and a sudden power cut, and a partition.

## The library's own tests

`node test/on.ts $LINUX`, and the same for FreeBSD. The tests were written for rekernel's own kernel. `test/known.ts` names each one that can't pass, with the reason, and `on.ts` fails if any other fails, or if one of these passes.

| | pass | can't, with the reason |
|---|---|---|
| Linux 7.3.4 | 166 | 12: four profiles of programs without frame pointers, three about comparisons, one about rules, one about `jit`, two that use the machine without the library, one about refused snapshots |
| FreeBSD 14.5 | 129 | 29: ten need BusyBox or a program for Linux, and so do the eight examples; one is about the files that Go makes for Linux; two about comparisons, two without the library, one about refused snapshots, four about `fsync()`, one about memory for files |
| rekernel's own Linux | 242 | none |

On rekernel's own kernel the runs that `test/runs.json` keeps are the same as before this work, byte for byte. The other tests pass too: the packages, the pages, the bundle for a browser (in Node), the Durable Object under a local `wrangler dev`, and all 46 for programs compiled ahead of time. For Linux 7.3.4 `runs-linux.json` keeps eight more runs. Five of them changed once, when a new seed began to renew the kernel's random numbers in every place where it keeps them.

## Do the tests notice mistakes?

`node tools/plants-kernels.ts $LINUX $FREEBSD`: 79 changes, one at a time: in the host of the machine, in the observer, in the library's side, and in the Rust source of the machine, which is then compiled. 76 are mistakes, and the tests notice all 76. Two change nothing, one only costs time, and with these no test fails.

## The machine

| Claim | Command | Result |
|---|---|---|
| The module is the shared source with `machine.patch`, by the same compiler (Rust 1.100.1) and the same command | `sh kernels/build-machine.sh OUT` | `ff17b9a8…`, 483,815 bytes, three times in different folders |
| The processor and the machine's own disk stand what `attack/run.sh` does | `ALPINE=vmlinuz-virt kernels/attack.sh $LINUX` | all 31 parts and Alpine's 6 checks: nothing wrong |
| So does the disk that the library serves | the same | parts 100, 101 and 110 to 123: nothing wrong |
| Random drivers can't reach outside the guest or stop the host | the same | 400,000 disks and cards, 262,137 of them asked for a reset, none did more |
| Instructions do what QEMU's do | the same, 20,000 of each kind, seed 71 | 79,999 of 80,000. The one is `stlxp w7, x29, xzr, [x30]` (`c827ffdd`) among others before it. By itself it does the same. The shared machine has the same difference with the same seed, so the patch didn't bring it |
| Without the added devices it runs as the shared machine does | in `engine/multi-os/linux`, with each module as `$LINUX_DIR/machine.wasm`: `node watched.mjs virt race 4`, `virt race 5`, `alpine race 3` | 3 of 3 the same time, count of instructions, path, console and memory with both modules |
| Stock Linux's own checks hold on it, too | there, `sh checks.sh OUT`, in the version before nginx was added | 40 of 40, 10 of 10 (Alpine's kernel) and 6 of 6 seeds (addresses hidden) the same in every byte, 4 of 4 forks on each kernel, processor tests fine, 4 of 4 sets of programs answer as in QEMU, one failed write reaches Redis. The web server's checks weren't run |
| One that asks for too much is stopped: writes that are under way take at most as much as the guest's memory, network frames 64 MiB, and a frame has 14 to 65,549 bytes | the same, parts 200 to 203 | 8 writes of 64 MB work, the other 56 fail; of 6 GB of frames 64 MiB leave; a read whose buffer moved writes nothing |
| A driver that does everything right gets what is right | `cargo test` in a copy with the patch | 6 of 6 |

## Made from nothing

| | Command | Result |
|---|---|---|
| FreeBSD's folder | `kernels/freebsd/build.sh OUT` in an empty place, downloads included | the six files of `SHA256SUMS`, byte for byte, twice |
| Linux's folder | `kernels/linux/build.sh OUT` | the four files of `SHA256SUMS`, byte for byte, from three builds in folders with different names. The third had `KCFLAGS`, `KCPPFLAGS`, `LOCALVERSION` and others set by the caller, which the script ignores, and took the source from the disk. The source is commit 7595a62d45ee, which the script checks. This computer can't reach git.kernel.org, so for the first two the commit came from its maintainer's copy on GitHub, by `LINUX_GIT` |

## What it costs

Milliseconds of this computer, with nothing else running, the least of 5 rounds: `ROUNDS=5 node kernels/cost.ts $OWN`, and the same for `$LINUX` and `$FREEBSD`.

| | start two machines | compute | 100 processes | 4,000 writes | 300 pings | snapshot | copy | a snapshot, MB |
|---|---|---|---|---|---|---|---|---|
| rekernel's own, not watched | 126 | 49 | 109 | 29 | 75 | 90 | 35 | 31 |
| rekernel's own, calls | 125 | 51 | 136 | 67 | 70 | 91 | 32 | 31 |
| rekernel's own, calls, profile | 127 | 97 | 151 | 79 | 83 | 92 | 29 | 31 |
| Linux 7.3.4, not watched | 1,976 | 127 | 701 | 261 | 347 | 329 | 47 | 85 |
| Linux 7.3.4, calls | 1,989 | 133 | 716 | 339 | 357 | 316 | 52 | 85 |
| Linux 7.3.4, calls, profile | 1,915 | 198 | 753 | 346 | 388 | 321 | 56 | 85 |
| FreeBSD 14.5-RELEASE, not watched | 4,817 | 231 | 2,179 | 574 | 453 | 289 | 48 | 97 |
| FreeBSD 14.5-RELEASE, calls | 4,381 | 247 | 2,477 | 791 | 529 | 266 | 60 | 97 |
| FreeBSD 14.5-RELEASE, calls, profile | 4,580 | 321 | 3,280 | 865 | 652 | 284 | 57 | 97 |

rekernel's own Linux stays the default because of this. Against it, stock Linux needs 16 times as long to start, under 3 times for computing, and 5 to 9 times for processes, writes and the network. FreeBSD needs 38 times as long to start, 5 times for computing, and 6 to 20 times for the rest. A snapshot takes 3 to 4 times as long, and a copy of it about 1.4 times. To start once and make copies from a snapshot saves most of that.

## What this doesn't show

- One computer, x86-64. No other processor, browser or Worker was tried.
- One CPU in each machine. Bugs that need two can't show, as with rekernel's own kernel.
- 20 seeds for each system, not thousands.
- The programs were small: a server in Go, shells, busybox, FreeBSD's tools. Redis and SQLite ran on these kernels in `engine/multi-os`, on the shared machine and without this library.
- illumos isn't here. `loadKernel` refuses it by name, and says where it would go.

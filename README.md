# rekernel

**Run unmodified arm64 Linux programs in WebAssembly, or boot whole systems: unmodified Linux and FreeBSD kernels, and the arm64 port of illumos.**

There are two machines here. Both run inside your process, without root, a container or a hypervisor:

- **The library** is a Linux kernel and an arm64 emulator in one WebAssembly module, and TypeScript that drives it. You give it a program, or a whole root file system. This kernel is patched, because it is itself compiled to WebAssembly.
- [**The whole computer**](#boot-another-system) is an arm64 processor, memory and a disk, in 180 KB of Rust, about 7,500 lines as `rustfmt` sets them. It boots FreeBSD 14.5 and Linux 7.3 without a patch, and illumos, the open-source Solaris, in Richard Lowe's arm64 port, whose kernel is built from its source without a change. It is new. For now you run it with the scripts in this repository, not through the library.

Whatever a program gets from outside, it gets from code that you control. So you can also watch what it does, change the conditions, and do the same run again.

What each of them does today:

| | The library | The whole computer |
|---|---|---|
| Kernel | Linux 7.3.4, patched | FreeBSD 14.5, Linux 7.3.4 and 7.3.11, all unmodified; illumos's arm64 port. DTrace on illumos needs our patch |
| Watch | system calls, comparisons, profiles | system calls and stacks, on FreeBSD and Linux |
| Break | timing, network, disk, power cuts | one failed disk write, on FreeBSD and Linux; power cuts, on FreeBSD |
| Network | between machines | inside one machine, on FreeBSD and Linux |
| C programs compiled ahead of time | yes | no |
| You use it from | TypeScript | scripts |

What you can do:

- [**Run**](#run-a-program) a Linux program inside a JavaScript process.
- [**Trace and profile**](#trace-a-program-that-you-cant-change) a program that you can't change.
- [**Break**](#break-a-program-and-do-it-again) a program with bad timing, lost packets and power cuts, and repeat what happened.
- [**Compile**](#compile-a-program-ahead-of-time) a C program ahead of time, when the emulator is too slow for it.
- [**Boot another system**](#boot-another-system) and use its own tools, such as DTrace on FreeBSD, and on illumos with our patch.

## Before you start

It is an experiment, and the API will change. What you should know first about the library ([the whole computer's limits](engine/multi-os/README.md#limits) are on its own page):

- **arm64 Linux programs only,** on one kernel, Linux 7.3. A program for x86-64 has to be built again for arm64.
- **Slow at computing.** On the same computer, loops in Perl took 50 to 160 times as long as with Perl itself, and gzip about 20 times ([the script](engine/library/tools/speed.ts)). C programs that you have the source of can be [compiled ahead of time](#compile-a-program-ahead-of-time). Waiting takes no time at all: an hour of `sleep` is over at once.
- **One CPU for each machine, and no way out to the real network.** Machines reach each other.
- **Where it has run:** Node 24 on x86-64 Linux, and `workerd`, the open-source runtime of Cloudflare Workers, on our own computer. Untested: browsers, Macs, any ARM processor, and Cloudflare's own network.
- **The library isn't on npm yet.** You make its two packages from this repository, with the kernel from our release ([the steps](engine/library/README.md#install)). You can also build that kernel, which takes about half an hour and 20 GB of disk on x86-64 Linux. [The build guide](kernel/README.md) explains how Linux runs in WebAssembly on the way, and rebuilds every part of this repository from public sources and our patches. The [SQLite demo](#break-a-program-and-do-it-again) runs right away.

[All limits](engine/library/LIMITS.md).

## Run a program

This and the next example run in the folder where you [installed the two packages](engine/library/README.md#install), with Node 24.20 or later. Ubuntu publishes its base system as an archive, 30 MB for arm64. If this file has moved, take the newest from [its folder](https://cdimage.ubuntu.com/ubuntu-base/releases/24.04/release/):

```sh
curl -o ubuntu.tar.gz https://cdimage.ubuntu.com/ubuntu-base/releases/24.04/release/ubuntu-base-24.04.5-base-arm64.tar.gz
```

```ts
// run.ts
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { boot } from "rekernel";

const root = gunzipSync(readFileSync("ubuntu.tar.gz"));
const world = await boot({ machines: { ubuntu: { root } } });
const { output } = await world.exec("ubuntu", `uname -srm; head -1 /etc/os-release; perl -e 'print "perl says ", 6 * 7, "\\n"'`);
console.log(output);
```

```sh
node run.ts
```

```text
Linux 7.3.4+ aarch64
PRETTY_NAME="Ubuntu 24.04.5 LTS"
perl says 42
```

That takes about a second, with the start of Linux, and about 700 MB of memory. A single static program needs much less, and no archive. [How to bring your own](engine/library/README.md#bring-your-own-program), also from a container image.

In a Durable Object, a snapshot of a machine that has already started can be kept in the object's SQLite, and each caller gets a copy: [example](engine/library/examples/durable-object/worker.ts). An object has 128 MB of memory, so by our numbers a machine of 48 MB should fit, and this Ubuntu doesn't. It hasn't been tried on Cloudflare.

## Trace a program that you can't change

The machine sees every system call. If you ask for it, it also reports the comparisons in a program's own code, with both values. The program needs no source, no symbols and no special build. Here Ubuntu's `gzip` gets a file that isn't compressed:

```ts
// trace.ts
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { boot, explain } from "rekernel";

const root = gunzipSync(readFileSync("ubuntu.tar.gz"));
const world = await boot({ machines: { ubuntu: { root } }, watch: { compare: ["/usr/bin/gzip"] } });
await world.exec("ubuntu", "echo hello > /tmp/x.gz; gzip -d /tmp/x.gz");

const he = 0x6568n; // "he", the first two bytes of the file
for (const e of world.events) if (e.type === "compare" && e.a === he) console.log(explain(e));
```

```sh
node trace.ts
```

```text
    2.086238 ms  ubuntu  gzip+0x7eb4  branch  0x6568 == 0x8b1f  no
    2.086238 ms  ubuntu  gzip+0x7ec0  branch  0x6568 == 0x9e1f  no
    2.086238 ms  ubuntu  gzip+0x7ecc  branch  0x6568 != 0x4b50  yes
    2.086238 ms  ubuntu  gzip+0x7ee4  branch  0x6568 == 0x1e1f  no
    2.086238 ms  ubuntu  gzip+0x7ef0  branch  0x6568 != 0x9d1f  yes
    2.086238 ms  ubuntu  gzip+0x887c  branch  0x6568 == 0xa01f  no
```

Those are the six formats that this `gzip` can open. `0x8b1f` is its own, and `0x4b50` is `PK`, the start of a zip file. The others are an older gzip, `pack`, `compress` and LZH.

Watching doesn't change the run: with and without it, the machine ends in the same state. It makes it slower. Comparisons are seen in the program's own file, not in its shared libraries or in code that a JIT makes. [What the events hold](engine/library/REFERENCE.md#events).

It can also profile: which functions a program spends its instructions in, with their callers, and the same answer each time. [An example](engine/library/examples/profile.ts).

## Break a program, and do it again

A run depends only on the image, a seed and what you put in. The seed decides when a program loses the CPU, how long a packet takes, and what a power cut leaves on the disk. With the same version of rekernel, the same seed gives the same run, to the byte.

This needs Node 24 and no building. It downloads 15 MB once and takes about 35 seconds:

```sh
git clone https://github.com/ivarvong/rekernel && cd rekernel
node demo/sqlite.ts
```

SQLite had [a race](https://www.sqlite.org/wal.html) that can lose rows after it has confirmed them (section 11 of that page), from 2010 until 3.51.3 of March 2026. The demo runs the `sqlite3` of Ubuntu 24.04, with one process that inserts and one that runs checkpoints, and takes the CPU away at moments that the seed picks:

```text
  seed 1   state b633c9468b975732  1000 rows confirmed. Afterwards: database disk image is malformed (11)
  seed 2   state 81fef53624933e99  1000 rows confirmed. Afterwards: database disk image is malformed (11)
  seed 3   state fccd8c883e175851  1000 rows confirmed. Afterwards: 1000 rows, integrity check: ok
  ...
Seed 1 again, in a new process:
  seed 1   state b633c9468b975732  1000 rows confirmed. Afterwards: database disk image is malformed (11)
  The same state.
```

Then it takes the same version of SQLite, built from source with a switch at the race, so the same seeds are other runs there. Each seed runs twice, with SQLite's own fix and without. The demo does this for 10 seeds. Of 100 (`node demo/sqlite.ts control to=100`), 66 reach the race. Without the fix 49 of those end with a damaged database, and with it none. It interrupts far more often than a normal computer does, so this says that the bug can happen, not how often it does. [The details](demo/README.md#sqlite).

For your own programs, the library tries many seeds, checks rules that you write, replays a failure and lets you go on from any moment of it: [find a run that fails](engine/library/README.md#find-a-run-that-fails).

## Compile a program ahead of time

An emulator is slow at computing. A C program whose source you have can be compiled to WebAssembly before the machine starts. It is still a process of the machine's Linux: it has a pid, makes system calls and is seen by the trace, and the run can still be repeated and copied.

```sh
sudo apt install clang-20 lld-20 llvm-20 make curl python3   # on Ubuntu 24.04
bash engine/aot/toolchain/build.sh ~/rk                      # the compiler and a C library, half a minute
~/rk/bin/rk-cc -O2 -o count.wasm engine/aot/example/count.c
```

With the library built, `boot` takes the result as `compiled: { "/bin/count": readFileSync("count.wasm") }`. `jq`, unchanged, ran 16 to 32 times as fast this way as in the emulator, and took 1.6 to 4.6 times as long as without a machine. It is for C, without threads, `fork`, signal handlers or shared memory that is written, and comparisons and profiles don't show such programs. [The page, with a whole example](engine/aot/README.md).

## Boot another system

The second machine emulates only hardware, so it runs a system's own kernel. The kernel is interpreted too: about 100 million instructions a second in all, and FreeBSD boots in 2 to 3 seconds. This downloads FreeBSD 14.5 (190 MB), builds the machine and boots it. You need Node 24.20 or later, and Rust with `rustup`:

```sh
sudo apt install curl python3 zstd device-tree-compiler genisoimage   # on Ubuntu 24.04
sh engine/multi-os/freebsd/setup.sh /tmp/w
export TRIAL=/tmp/w; cd engine/multi-os/machine
node freebsd.mjs 1 'uname -a; sh redis-test.sh'              # 1 is the seed
node freebsd.mjs 1 'kldload dtraceall; dtrace -l | wc -l'    # FreeBSD's own DTrace
```

- **Unmodified** means the kernel and the programs. FreeBSD's kernel and 883 of its files are as FreeBSD publishes them. Linux 7.3.4 is compiled by our script from the stable tree, without a patch, and 7.3.11 is Alpine's own binary. Our code takes the place of the boot loader and of the start-up scripts.
- **illumos** is the open-source continuation of Solaris. This is Richard Lowe's arm64 port of it, which isn't part of illumos itself yet. We build its kernel from unchanged source. Our own boot image and first process take the place of its loader and service manager, one file of its C library is changed so that a Linux compiler accepts it, and the debugging part of its dynamic linker is left out. The port has DTrace switched off: with our patch of 28 files it works, so that kernel is a modified one. [The page](engine/multi-os/illumos/README.md).
- **The same promise:** a seed gives the same bytes. On FreeBSD and Linux, system calls and stacks can be watched from outside, without changing the run. One disk write can fail, and FreeBSD's power can be cut.
- **It compiles itself:** the published Rust compiler runs in it, under Linux, and compiles this machine's source to the same module, [byte for byte](engine/multi-os/bootstrap/README.md). Rust's standard library comes ready-made.

[All of it](engine/multi-os/README.md), and [stock Linux](engine/multi-os/linux/README.md).

## How it works, and what was checked

A WebAssembly module has no clock, no random numbers and no threads of its own. The library's module gets them through functions that rekernel answers. WebAssembly itself also leaves a few things open, such as the bits of a NaN and how deep calls may go: [the audit](engine/machine/AUDIT.md) goes through them. The whole computer imports no function at all: it gets its files and a seed at the start, and what the host types. In both, time follows a count of instructions, and waiting is skipped. [More on the library's side](docs/runtime.md).

- **Repeating a run:** the SQLite demo, and one with three etcd machines, each end in the same states in 17 of 17 runs, 15 of them in changed surroundings, such as other compilers inside V8 or clocks that lie. etcd, Redis and SQLite as Ubuntu ships them repeat too. [All results, with the commands](docs/runtime.md#what-has-been-measured).
- **The whole computer** repeated stock Linux with 50 of 50 seeds and FreeBSD with its Redis with 6 of 6, and illumos with 10 of 10, on one x86-64 computer. On illumos a seed decides only when the clock jumps. [Commands](engine/multi-os/CLAIMS.md), [and Linux's](engine/multi-os/linux/CLAIMS.md).
- **What is still open:** for the library, [the audit](engine/machine/AUDIT.md#what-is-left) says where a difference could still come from. Nobody has reviewed either machine as a sandbox for hostile code.
- **How it was built:** I built this with Claude. [What went wrong, and what caught it](docs/how-it-was-built.md).
- **Others do parts of this, and some do them better:** [a comparison](docs/related.md) with Antithesis, rr, QEMU, v86 and more.

## In this repository

| | |
|---|---|
| [`engine/library/`](engine/library/) | the library |
| [`engine/machine/`](engine/machine/), [`engine/trace/`](engine/trace/) | the runtime under the library, and what records system calls and comparisons |
| [`engine/aot/`](engine/aot/) | the compiler for C programs, and what runs them |
| [`engine/multi-os/`](engine/multi-os/) | the whole computer: FreeBSD, stock Linux, illumos, and the machine that compiles itself |
| [`demo/`](demo/) | SQLite, a cluster of three etcd machines, and the check in changed surroundings |

Linux in WebAssembly is the work of [unkernel](https://github.com/pithings/unkernel) by Pooya Parsa and of [linux-wasm](https://github.com/joelseverin/linux-wasm) by Joel Severin, which unkernel credits. The library's kernel is the first one with [our patches](kernel/README.md#what-our-patches-do). The whole computer shares no code with them.

## License

MIT, except for the files that say otherwise: patches to Linux and unkernel are GPL, and those to illumos are CDDL. A compiled kernel carries the license of the code in it. See [THIRD-PARTY.md](THIRD-PARTY.md).

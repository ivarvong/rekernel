# Stock Linux in the machine

An unedited arm64 Linux boots in the same small WebAssembly module that boots FreeBSD, and runs programs as Alpine Linux ships them: a shell, SQLite, Redis. The same seed gives the same bytes. Commands, seeds and counts are in [CLAIMS.md](CLAIMS.md).

Two kernels, so that nobody has to take our word for "unedited":

| | What it is | What we did to it |
|---|---|---|
| `virt` | Linux 7.3.4 from the stable tree, built here with the kernel's own `make virtconfig` | nothing: no patch, no edited file, no option of ours |
| `alpine` | the kernel binary in Alpine 3.25's package `linux-virt`, 7.3.11 | nothing: taken out of its compressed wrapper, which a boot loader does as well |

This isn't the Linux that rekernel ships today. That one is compiled to WebAssembly with unkernel's port and is patched for it. It stays, because it is faster: see below.

## Build and run

    engine/multi-os/linux/build.sh /tmp/rekernel-linux      # about 15 minutes on 4 cores
    cd engine/multi-os/linux; export LINUX_DIR=/tmp/rekernel-linux
    node one.mjs virt redis            # boots, starts Redis, asks it things, powers off
    node replay.mjs virt 16            # 16 seeds twice, snapshots and forks, planted differences
    node strace.mjs virt redis 1 5003 /tmp/calls.txt     # every system call, and a stack each 5003 instructions
    sh qemu.sh virt check              # the same in QEMU, answers compared: apt install qemu-system-arm ipxe-qemu
    node disk.mjs virt                 # ext4 on a disk, a second boot from it, one failed write
    node date.mjs                      # nginx over TLS and a real certificate, on three dates
    node processor.mjs                 # is each process alone in its memory, do debuggers work

What each command printed for us is in [results/](results/), all but the speeds. `build.sh` starts with the tools it needs, and is silent while it compiles Linux, most of its time. Its inputs are pinned: a git commit for Linux, SHA-256 for Alpine's files. Alpine's servers keep only the newest build of a package, so save the folder `files`. [What happens when one is gone](../../../kernel/README.md#systems-that-we-didnt-change) is in the build guide: some have a second place, and `LATER=1` takes other builds of the rest.

Two builds of the kernel in two folders were the same but for two build IDs of 20 bytes, which debug information makes depend on the folder's name.

The first word of a command is the kernel, `virt` or `alpine`; the second is the script in `guest/` that runs.

## How it fits together

- **The computer** is `../machine`: one arm64 processor, memory, an interrupt controller, a timer, a serial port and a disk, in Rust, compiled to a module that imports nothing. `machine.dts` describes it to Linux. No device was added for Linux, and no instruction was missing.
- **The start** is what a boot loader does: the kernel's `Image` 2 MB into memory, the device tree's address in `x0`, the first file system as an initramfs just below that (`host.mjs`).
- **The file system** is Alpine's own archives laid over each other by `mkroot.py`, with one script as `/init`.
- **The date is made up.** The machine has no clock that knows it, so Linux itself starts in 1970, where certificates aren't valid yet and nginx dies if it logs an error in the first second. `guest/init` sets the clock to January 1, 2027, 00:00 UTC, before any program runs, the same in every run. Another date is `DATE=SECONDS` for the commands here, or `date` in `Machine.boot`'s image: seconds since 1970, which go in through the kernel's command line. `DATE=0` leaves the clock in 1970. A root with its own first program has to set the date itself.
- **Chance** comes in through the counter register, the `RNDR` instruction, and when the disk answers. All three are functions of the instruction count and the seed. So address layout, Redis's `run_id` and who wins a race follow from the seed.

## Looking inside, from outside

Nothing is added to the guest, and a watched run ends in the same bytes as an unwatched one.

- **System calls** are read at the processor's trap, with their texts and data. `trace.mjs` names them from the kernel's own table. If a signal's handler runs before the program gets a call's result, the line shows the signal's number instead (a shell's `wait4` often says 17, `SIGCHLD`), and the `rt_sigreturn` that ends the handler shows the result.
- **Processes**: the kernel's symbol table says where the running task is. Where a task keeps its name and number is found by looking at tasks 0 and 1, so no debug information is needed.
- **Stacks** follow frame pointers in the kernel, over the system call, and on into the program. A page of code is recognized by its contents, which gives the file and the function. One sample reads: `redis-server:main`, `aeMain`, `aeProcessEvents`, `beforeSleep`, `writeToClient`, musl's `write`, the kernel's `tcp_sendmsg`, `ip_queue_xmit`, `tcp_v4_rcv`, `tcp_ack`.

## Speed

`../machine/src/fast.rs` is new: it keeps decoded instructions and runs the common ones in one loop; the rest goes to `cpu.rs` unchanged. It takes the same path in about half the time.

| Seconds, the middle of 3 runs | Stock Linux here | The Linux that rekernel ships |
|---|---|---|
| awk, 20,000 square roots | 0.77 | 0.72 |
| SHA-256 of 8 MB | 4.28 | 3.66 |
| SQLite, 5,000 rows | 0.30 | 0.21 |
| start Redis | 0.37 | 0.19 |
| 200 programs started by a shell | 1.36 | 0.41 |
| Redis, 2,000 SETs and 2,000 GETs | 2.62 | 0.82 |

Computing takes about 5 to 20% longer here. SQLite takes 1.4 times as long. What lives in system calls takes 2 to 3.5 times as long, because here the kernel is interpreted too, while the shipped Linux has a compiled kernel. For speed alone, use the shipped one. This one is for a real kernel: its scheduler, page tables, network and ext4, as they are.

## A fault that was here

The first version of `fast.rs` let one process read another's memory. It came with a change of ours: translations of addresses are kept when Linux switches to another process, and each one carries a mark that says whose it is. The mark was chosen by bit 63 of the address. The architecture says bit 55, because arm64 lets programs put a tag in an address's top byte. A program that did so could be given another process's page. A separate Claude session that only [attacked the code](../../../docs/how-it-was-built.md#the-setup) found it on December 24, 2026, along with single steps, uprobes and hardware breakpoints, which didn't work. No check of ours had caught it: replay repeats a wrong answer as faithfully as a right one, and none of the programs in the comparison with QEMU tags its pointers.

`processor.mjs` now runs 240 processes that watch each other's memory while they fork, map, move, unmap and rewrite it, and the attacker's own test. It fails on that first version, which isn't in this repository, and passes on this one. QEMU passes the same program.

## Limits


- One processor, no network card (Redis is reached over loopback), one disk without a write cache of its own, so no power cut yet.
- `nokaslr` is on the command line. Without it a run of `virt` replays as well (6 of 6 seeds), but that kernel then hides its memory while programs run, and the trace loses process numbers. Alpine's kernel is built without random addresses, so nothing changes there.
- Alpine's kernel keeps its disk driver and ext4 in modules, which `guest/init` doesn't load. So `disk.mjs` is for `virt`.
- Stacks need frame pointers. The programs used here and both kernels have them. Function names in a program come from its exported symbols; the rest show as an offset.
- A changed clock reading of 1 ns often changes nothing that lasts, and then the replay check doesn't notice it either.
- The guest has 256 MB. 128 MB also works; at 96 MB Redis fails on `virt`, because the whole file system lives in memory, and still runs on Alpine's kernel.
- Tried in Node on x86-64 only: no browser, no Cloudflare.

## For those who work on `../machine`

- After any change to the processor: `processor.mjs` here, `sh ../machine/attack/run.sh` and `sh ../machine/fuzz/all.sh COUNT SEED`.
- `fast.rs`: `Cpu::plain` (PLAIN=1 for the native program) turns it off, to compare. A new device that writes into guest memory needs nothing special as long as the guest does its cache maintenance, which arm64 demands.
- A fault that was there: `TLBI` of one address in a 2 MB block dropped only one 4 KB page of it. The architecture says all of the block goes. Now it does.
- Translations now survive a switch between address spaces, until the guest's own `TLBI`. Replay can't notice a wrong translation, so `processor-check.diff` compares every one of them with a fresh look at the tables, in a build for tests.
- New for hosts: `reg(i)`, `whereis(address)`, `events_clear()`; for the native program: `INITRD=file`, `PLAIN=1`.

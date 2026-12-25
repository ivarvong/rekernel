# Other kernels

A whole arm64 computer in one WebAssembly module that imports nothing: a processor, memory, an interrupt controller, a timer, a serial port and a disk, in 180 KB of Rust, about 7,500 lines as `rustfmt` sets them. It boots unmodified FreeBSD and Linux kernels with unmodified programs, and illumos's arm64 port, whose programs are compiled here, with one changed file and some parts left out. Our own code takes the place of each system's boot loader and start-up scripts. The same seed gives the same bytes.

| | What boots | Its programs | Rebuild and run |
|---|---|---|---|
| FreeBSD | 14.5-RELEASE, the published `GENERIC` kernel | FreeBSD's own shell and tools, its DTrace, its package of Redis | [freebsd/](freebsd/README.md) |
| Linux | 7.3.4 from the stable tree, and Alpine's ready-made 7.3.11 | Alpine's shell, SQLite and Redis | [linux/](linux/README.md) |
| illumos | the arm64 port at a pinned commit, built from unchanged source. A second kernel has our patch for DTrace | its shell and tools, compiled here: one libc file changed, and the debugging part of its dynamic linker left out. Its DTrace with the patched kernel | [illumos/](illumos/README.md) |

The machine can also [compile itself](bootstrap/README.md): the Rust compiler runs in it, under Linux, and gives the module that it runs in, byte for byte. Rust's standard library comes ready-made.

This is another machine than the one that [`engine/library`](../library/README.md) uses by default. That one runs unkernel's Linux, which is compiled to WebAssembly and patched for it, and is faster for programs that live in system calls. Here the kernel is interpreted too. The library can also run [Linux and FreeBSD on this machine](../library/kernels/README.md), in a build with a network card and more faults. This page is about the scripts and the build without them.

## What you can do

- **Repeat a run:** a seed gives the same memory, output and order of events, in one go or in pieces, and a copy of a running machine goes on like the original.
- **Watch from outside:** system calls with their names, texts and data, and stacks that go from the program into the kernel. The run stays the same run.
- **Use the system's own tools:** DTrace works on FreeBSD, and on illumos with our patch. It runs inside the guest, so a run with probes is another run than one without, but it repeats as well.
- **Break it:** one failed disk write, chosen from a run before, or a power cut (FreeBSD so far).

## Limits

- One processor, no network card: programs talk over `127.0.0.1`, and on illumos there are no sockets at all. The disk has no write cache of its own, so what a power cut loses is what the system hadn't written yet.
- The processor is ARMv8.0 with CRC32 and random numbers. No AES, SHA or LSE atomics. [attack/run.sh](machine/attack/run.sh) holds it against the architecture and finds nothing wrong (it needs `gcc-aarch64-linux-gnu`, and about a minute). What a guest can still notice:
  - Its ID registers don't claim performance monitors, 16 KB and 64 KB pages, big-endian or 32 bit programs, and it has none of them. Breakpoints that match a context ID or are linked are missing too. One of the registers has to name at least one that matches a context ID, so a guest that sets it up gets one that never fires.
  - With the MMU off, an access that isn't aligned works, where hardware faults. QEMU does the same.
  - `IC IVAU` to an address without a mapping does nothing, where hardware may fault. `SMC` is answered like `HVC`.
  - A register that isn't known here is an undefined instruction for the guest, as on hardware. `odd_ptr()` lists them for the host.
- Nobody has reviewed it as a sandbox for hostile code.
- Tried in Node on x86-64 only. No browser, no Cloudflare, no Mac.
- About 100 million instructions a second, the kernel's own included.

## The files that it needs

[`pinned.py`](pinned.py) has the address and the SHA-256 of every published file that the builds for FreeBSD, Linux and the machine that compiles itself use, and says what to do when one has gone from its server. The scripts call it. The sources of Linux and illumos come from git, each at a commit that its `build.sh` names. [The build guide](../../kernel/README.md#systems-that-we-didnt-change) has the details.

## The module

`sh build-machine.sh FOLDER` compiles it, with Rust 1.100.1. The same compiler gives the same bytes in any folder: `machine.wasm`, 383,979 bytes, SHA-256 `4bd87fc01426fcae74271b5314218dc41d716291296184765428eba3c107b56b`. Another version of Rust, or `cargo`, gives other bytes that do the same. `cargo` is still what builds the native program for some tests.

Commands, seeds and counts: [CLAIMS.md](CLAIMS.md) for the machine and FreeBSD, [linux/CLAIMS.md](linux/CLAIMS.md) for Linux, [illumos/CLAIMS.md](illumos/CLAIMS.md) for illumos.

## Licences

The machine is MIT. Kernels and programs are files that it loads. They are downloaded or built from downloaded source. Only our patches to illumos are kept here, under the CDDL. An inventory, not legal advice: FreeBSD is mostly under BSD licences, and its DTrace is under the CDDL, as most of illumos is. Linux and BusyBox are GPL-2.0. Redis 8 is offered under RSALv2, SSPLv1 or AGPLv3. `freebsd/freebsd-14.5.json` holds names and numbers of system calls, read from FreeBSD's source.

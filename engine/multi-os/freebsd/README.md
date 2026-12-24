# FreeBSD in the machine

FreeBSD 14.5's **unmodified kernel and programs, started by our own scripts**, and its Redis package, in a WebAssembly module that imports nothing. There is no patch, and nothing of FreeBSD is compiled here.

## Rebuild it

Needs Python 3, `tar`, `zstd`, `dtc`, `genisoimage`, Node 24.20 or later, and Rust 1.100.1 with `wasm32-unknown-unknown`, which `rustup` fetches by itself. It downloads 190 MB and takes about a minute after that.

```sh
cd engine/multi-os
sh freebsd/setup.sh /tmp/w                       # downloads by SHA-256, builds the machine, makes the disk
export TRIAL=/tmp/w; cd machine
node freebsd.mjs 1 'uname -a; sh redis-test.sh'  # seed 1, and a command for FreeBSD's shell
```

The commands below also run in `machine/`, with `TRIAL` set to the folder of the setup. When a download has gone from FreeBSD's servers, the script says so, and [the build guide](../../../kernel/README.md#systems-that-we-didnt-change) what to do.

What it does:

1. Fetches `kernel.txz` and `base.txz` of 14.5-RELEASE for arm64, and FreeBSD's package of Redis 8.10.3, each checked by SHA-256.
2. Compiles the machine (`machine/`, 180 KB of Rust without dependencies).
3. Puts 883 of FreeBSD's files (177 of them links) on an ISO image, starts FreeBSD from it in the machine, and lets FreeBSD make its own root disk with its own `newfs`, `pax` and `mtree`. Two runs gave the same disk, byte for byte.

Two things take the place of FreeBSD's own: `machine/src/boot.rs` does the job of its boot loader (memory layout, symbols, kernel environment), and [`rc`](rc) replaces its start-up scripts, which wait for hardware and daemons. `/root` has our test scripts. The kernel, `init`, the shell and all else are FreeBSD's, and `kernel.txz` and `base.txz` have the checksums that FreeBSD publishes in the `MANIFEST` of 14.5-RELEASE.

## What you can do with it

```sh
node replay-freebsd.mjs 'sh redis-test.sh' 6     # the same seed twice, snapshots, planted differences
node watch.mjs calls 1 'cat /etc/hosts'          # system calls with names, text and errors, from outside
node watch.mjs profile 1 'sh redis-test.sh'      # whole stacks, program and kernel in one, from outside; a program without symbols shows as ?
node faults-freebsd.mjs cut always 4             # the power goes; what is left after a reboot?
node faults-freebsd.mjs write 30                 # one disk write fails, chosen from a run before
node freebsd.mjs 1 'kldload dtraceall; dtrace -l | wc -l'
```

**DTrace** is FreeBSD's own. [`guest/fsync.d`](guest/fsync.d) shows what the kernel does inside each `fsync` of Redis, down to the stack behind every disk write. It runs inside the guest, so a run with probes is another run: in one test, two scripts took 5% and 7% more instructions, and the four clients came in another order. The same script and seed still give the same bytes. Watching from outside changes nothing: same instructions, same memory.

The tables for watching (`freebsd-14.5.json`) come from FreeBSD's `syscalls.master` and the kernel's debug file: `python3 freebsd/tables.py SYS kernel.debug`. `SYS` is `usr/src/sys` from `src.txz`, and the debug file `usr/lib/debug/boot/kernel/kernel.debug` from `kernel-dbg.txz`, both in the folder of 14.5-RELEASE that `kernel.txz` comes from. It also needs `gdb-multiarch`. You only need this for another version of FreeBSD.

## A failed write, on FreeBSD's own file system

`faults-freebsd.mjs write 30` runs Redis once, sees which disk write stands behind the 30th `fsync`, and runs it again with the next write to that place failing. FreeBSD 14.5 stops the whole system when its root file system (UFS) loses a write: `panic: UFS: root fs would be forcibly unmounted`. Redis had confirmed 1, and after the reboot it has 1. Nothing that was confirmed is lost.

**A side note on power cuts.** On FreeBSD 14.5's UFS, `fdatasync` doesn't save a file's new size, so what a program has just added to a file and synced can be gone after a power cut. `node ../freebsd/datasync.mjs` shows it with FreeBSD's own `dd`: lost in 6 of 6 cuts, and in 0 of 6 with `fsync`. SQLite relies on `fdatasync` too. The fault is in FreeBSD: its code looks for the mark of a new size in the wrong field. The `main` and `stable/15` branches already have it corrected, 14.5 and 15.1 don't (checked December 24, 2026).

## Limits

- One CPU, no network card (programs talk over `127.0.0.1`), a disk without a write cache of its own.
- The processor is ARMv8.0 with CRC32 and random numbers: no AES, SHA or LSE atomics. FreeBSD and its packages don't need them.
- The machine has no clock with a date, so FreeBSD would start in 1970. `rc` sets January 15, 2027 at every start.
- About 100 million instructions a second. Boot takes 2 to 3 seconds, and the Redis test 4.

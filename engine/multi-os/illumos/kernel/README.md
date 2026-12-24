# illumos's arm64 kernel, built on Linux and started without a loader

State (Dec 24, 2026): `unix`, `genunix` and the modules of modules.txt build with GNU tools on x86-64 Linux, boot in QEMU, mount a root,
run a static `/sbin/init` in user mode (raw system calls, fork, wait, mmap, sleep) and power off, in 1.3 s.
**No illumos source file is changed.** (Its DTrace is another matter: ../dtrace.)

Source: github richlowe/illumos-gate, branch arm64-gate, c94a72e9617b6b820f36fafadabec28b2571a9a3, never written to.

## Commands

`../build.sh` does all of this. By hand, with G=GATE/usr/src (the pinned source) and any output folder:

    hosttools/build.sh $G out                # vtfontcvt for this machine (console fonts), once
    python3 build.py $G out -j 3             # everything in modules.txt: under 2 minutes from nothing, 12 s when nothing changed
    python3 deps.py out                      # modules that others name and that are not built (prints nothing when all are there)
    dtc -I dts -O dtb -o out/machine.dtb machine.dts
    init/build.sh out/init                   # a test program without libraries: out/init/sbin/init
    GATE=$G ./mkroot.sh out out/init         # out/root.iso; each extra directory is laid over the root
    ./go.sh out 128 60 "" -s 4               # MiB, seconds, boot flags ("-v" says more), options of mkboot.py -- options of QEMU
    ./trace.sh out/boot.img 128 out/t $G     # what the boot uses, from QEMU's logs; the result for this boot is boot-uses.txt

## Adding a module or changing a source file

- A module: add its directory below `uts` (such as `aarch64/fbt`) as a line of modules.txt, or name it: `build.py $G out -j 3 aarch64/fbt`.
  Its Makefile decides the files, the flags, the dependencies (`-N`), where it goes and its second names. If make has no rule for a file, build.py says which.
- A change: `OVERLAY=dir1:dir2` names directories of changed files at `<path below usr/src>`. They replace the files in out/tree, which is
  a hard-linked copy of the source. Never edit out/tree or the source.
- A driver also needs a major number: mketc.py takes the driver lines from pkg/manifests, for the drivers that are in out/root.
- Debug information stays in out/obj/<unit>/<module>.debug (unix: out/obj/armv8/unix/unix.debug), not in the root.

## How it works

- `build.py`: asks illumos's own Makefiles (GNU make, `-n`) for each compile command and runs it with gcc 14.
  `mkfix.py` first rewrites, in the copy, two things that dmake does and GNU make does not (conditional macros; the first of equal pattern rules wins).
  Compiler flags left out: `-msave-args` (only in illumos's gcc); `-fno-clone-functions` becomes `-fno-ipa-sra -fno-partial-inlining`.
  assym.h, which illumos makes with ctfconvert and genoffsets, comes from a small C file compiled to constants.
- Modules: `ld -r`, then a `.dynamic` section with the needed modules, which illumos's ld would write.
- `unix.py`: dboot and unix with a linker script. unix keeps relocations for krtld where it uses genunix, with nothing in the places
  they fill (krtld adds to what is there), and has the symbol table and hash counts that krtld reads.
- `$x`/`$d`: GNU as marks code and data with thousands of symbols of these two names. krtld's hash table takes time in the square of
  equal names: the boot took 5.6 s with them and 1.3 s without.
- `mkiso.py`: the root is an ISO 9660 image. illumos mounts an hsfs root without Rock Ridge (`hsfs_mountroot` passes flag 1), so the image also
  has ISO 9660:1999 names. **No symbolic links and no file modes there**: everything is owned by root and readable and executable.
- `mkboot.py`: puts a 40-byte shim, unix, the device tree, the environment, a UEFI system table that offers nothing, the root, scratch memory and
  FreeBSD-style module records in one file for 0x40200000. The first instruction is the entry: x0 is the module records, then a jump into dboot, MMU off, EL1.
- `fixfdt.py`: gives every device tree node a phandle and adds /chosen, /options and /alias, as loader64.efi does; the kernel panics without them.
- Environment that matters: `bcons.uart.mmio_base=0x9000000`, `bcons.uart.type=0xe`, `console=ttya`, and
  `motherboard-serial-ports-pa=0x9000000` (without it the serial port has no letter and /dev/console writes to nowhere).
- /etc/system (in mkroot.sh) turns fsflush and pageout's speed test off: the arm64 port counts each writable mapping as a change, and hsfs then prints
  "dirty HSFS page" for each page.

## A user program

`init/init.c`: the system call number is the immediate of `svc`, arguments in x0 to x5, carry set means an error with its number in x9,
second result in x1. The console is /devices/pseudo/cn@0:console. A writable segment needs some contents in the file: with none, and a start in
mid-page, it stayed unmapped. uadmin(1, 6) powers off without writing back; uadmin(2, 6) also works and prints the hsfs lines.

## Memory

| MiB | powered off as it should | otherwise |
|---|---|---|
| 128, 72, 68 | 20 of 20 each | |
| 64 | 15 of 20 | panics: `hsfs_putpage: bad v_count` 2, assertion `vp->v_count > 0` 2, `mutex_enter: bad mutex` 1 |
| 60 | 17 of 20 | assertion `vp->v_count > 0` 3 |
| 56 | 16 of 20 | `hsfs_putpage: bad v_count` 3, assertion `vp->v_count > 0` 1 |
| 52 | 0 of 20 | data abort early |

(One processor, `-s 3`, before mkroot.sh turned pageout's speed test off; 14.6 MiB of the memory is the root image.) Use 72 or more. The cause of the panics is **not established**: they come only when
memory is short and look like pages whose vnode is already gone, so the same fault may show at any size once a program fills the memory.
After a panic QEMU does not exit; run.sh's time limit stops it.

## What the boot uses

Full list: `boot-uses.txt` (from QEMU's log of all translated code and of all device accesses).

- **Devices, three only:** GICv2 (0x8000000, 0x8010000, and 0x8011000 for GICC_DIR: EOImode is 1), PL011 (0x9000000), the virtual timer
  (interrupt 27; the PL011 is 33). No RTC, virtio, PCI or firmware service is touched: machine.dts doesn't name any.
- **PSCI by hvc, three calls:** PSCI_VERSION, PSCI_FEATURES(SMCCC_VERSION), SYSTEM_OFF.
- **MMU:** 4 KiB pages, 48-bit addresses in both halves, 16-bit ASIDs from TTBR0. TCR 0x12b5103510, MAIR 0x844bbff0400, SCTLR 0x34d0d805.
  It relies on **access flag faults** (status 0xb, about 1,250 of them) and on permission faults, not on hardware management of either.
- **System registers:** 47 names, all in boot-uses.txt; the less common are PAR_EL1 with `at s1e1r`, CNTKCTL, MDSCR, OSLAR, REVIDR, CCSIDR/CSSELR, all ID_AA64*.
- **TLB and caches:** tlbi vmalle1is, vae1is, vaae1is, aside1is; dc cvau, civac, cisw; ic ivau, iallu.
- **Instructions:** about 155,700 addresses run, 105 different instructions. Exclusives (ldaxr/stlxr in all sizes), no LSE atomics, ldtr/sttr for user memory,
  `wfi` in the idle loop. SIMD only as 16 `ldp`/`stp` of q registers that save a program's state.
- **Length:** the virtual counter stands at 55 to 100 million (62.5 MHz) at the end in 20 runs, 0.9 to 1.6 s of host time; that is not a count of instructions.

Two things for a slow machine:

- `pc_gethrestime()` keeps the time since power-on in an int until the clock starts. If the counter is between 2.1 and 4.3 s when `fm_init` asks for the time,
  the kernel spins until 4.3 s. So let the counter run slowly, or from zero at the kernel's start.
- `-icount shift=0` works in QEMU; with `sleep=off` QEMU itself stops answering just after the banner. Not looked into.

## Versions and hashes

gcc 14.2.0 (Ubuntu 14.2.0-4ubuntu2~24.04.2), binutils 2.42, GNU Make 4.3, mawk 1.3.4, Python 3.13.18, rpcgen 1.4.2, QEMU 8.2.2. Builds from
nothing in different folders gave the same bytes for every file of the root:

    5608dab5bf90d0fa0247a8b23fc4f6054d19fe2b14943f702d2a91e164a08871  unix
    62e13b6841534882721206fcab7a21bea9a459eb362a11295bae88cd214552b3  genunix

## Not done

SMP, a disk or network. Programs with libc are in ../user, DTrace in ../dtrace (its modules are off in uts/aarch64/Makefile.aarch64).
modules.txt leaves out `aarch64/idmap` (needs a generated idmap_xdr.c). Module signatures are not made; type data (CTF) only for the image with DTrace, by ../build.sh.

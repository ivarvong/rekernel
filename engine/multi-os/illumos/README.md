# illumos in the machine

illumos is the open-source continuation of Solaris. Its arm64 kernel boots here to its own shell, in the same WebAssembly module as FreeBSD and Linux, and replays from a seed. On illumos a seed decides only one thing: when the clock jumps, as if the machine had been held up. illumos's own `dtrace` command runs in it too, on a kernel with our patch.

- **`plain.img`:** no source file of the kernel is changed. We build it our way, with GCC 14 and GNU ld on Linux.
- **`dtrace.img`:** the same kernel with [our patch of 28 files](dtrace/README.md). The arm64 port has DTrace switched off, because the kernel's side of it was missing. The command and its libraries are illumos's.

This is [Richard Lowe's arm64 port](https://github.com/richlowe/illumos-gate/tree/arm64-gate) at one pinned commit. It isn't part of illumos itself yet.

    cd engine/multi-os/illumos
    JOBS=4 ./build.sh WORK                                                   # from nothing: 5 to 9 minutes on 4 cores, 4 GB of disk. WORK is a full path
    export ILLUMOS=WORK                                                      # Node 22 or later
    node run/one.mjs plain 'ls /; uname -a'                                  # boots, types the line, prints the console
    node run/one.mjs dtrace 'dtrace -s /scripts/latency.d -c "ls /"'
    node run/one.mjs dtrace 'dtrace -s /scripts/path.d -c "ls /"'            # every kernel function on the way of one call
    node run/replay.mjs dtrace 'dtrace -s /scripts/latency.d -c "ls /"' 3    # 3 seeds, each twice; snapshots; planted differences
    sh run/as-qemu.sh dtrace 'dtrace -s /scripts/calls.d -c "ls /"'         # the same as in QEMU? (apt install qemu-system-arm ipxe-qemu)

The replay should say `3 of 3 seeds the same twice`, and the comparison `the same, 40 lines`.

What was checked, with commands and counts: [CLAIMS.md](CLAIMS.md).

| | |
|---|---|
| build.sh | from nothing: the pinned source, both kernels, the programs, both images, the machine, and their hashes |
| kernel/ | builds illumos's kernel on Linux by asking its own Makefiles, and puts it into memory as its loader would. [README](kernel/README.md) |
| dtrace/ | dtrace-arm64.patch and its tests. [README](dtrace/README.md) |
| user/ | libc, ld.so.1, sh, dtrace and a few commands, built on Linux; one source file changed. [README](user/README.md) |
| run/ | the host's side: one run, replays, QEMU beside it, and what goes over the root (/etc/rc, D scripts) |

## What is ours and not illumos's

- The build: GNU tools and GCC 14 in place of illumos's own linker and compiler. No illumos system was used. illumos's own loader and compiled packages aren't used either.
- Two makefile idioms that GNU make reads differently are rewritten in the build's copy (kernel/mkfix.py), and one C file of libc is changed to
  compile with a GCC for Linux (user/user.patch).
- The loader's part (kernel/mkboot.py), the device tree, and the first process: /sbin/init, with uadmin and mount (user/src). illumos has its service manager there.
- Four settings in the root's /etc/system that turn off what writes back to disk, since the root can't be written to.
- 118 debugging entry points of ld.so.1 answer 0 (user/README.md).
- The DTrace parts of the patch. Upstream's arm64 port has the seven modules switched off.

## Hashes

Two builds from empty folders on December 24, 2026, in different places, with this script and in one go, gave the same three files. One takes 5 minutes on 4 cores with JOBS=4:

    4bd87fc01426fcae74271b5314218dc41d716291296184765428eba3c107b56b  machine.wasm   (../build-machine.sh, Rust 1.100.1: the one module for every system here)
    61f01dd733936c06e650464c4c7a68825b74dfe04236a0156f98bfd83b87ae92  plain.img
    2a5681f0f7fca21fdc2d4cfc6f5db519475e9cad8da426488a46a9be73dd264c  dtrace.img

Ubuntu 24.04 on x86-64, gcc 14.2.0, binutils 2.42. Other versions of these may give other bytes.

## Limits

- One processor, a read-only root in memory, no disk, and no sockets of any kind.
- A kernel with about 135 of its modules, a shell and some 20 commands. No service manager, no users, no package system.
- Give DTrace 128 MiB or more. With less, this kernel can panic when it runs out of memory ([CLAIMS.md](CLAIMS.md)).
- The whole module takes 150 MB (plain) or 186 MB (dtrace), more than the 128 MB of one Durable Object.
- Tried in Node on x86-64 only.
- The DTrace patch is ours and new. Nobody from illumos has reviewed it, and it hasn't run on real hardware. Two of its faults show with common commands, `pid` probes on `main` and on all of libc: [its page](dtrace/README.md#limits) has them, and the way round the second.

Licences: the scripts are MIT unless a file says otherwise; run/root is MIT too; user/ and dtrace/ are under the [CDDL](../../../LICENSES/CDDL-1.0.txt), as illumos is. An image holds illumos binaries, so whoever
passes one on has to offer its CDDL source: the pinned commit and the two patches here. No closed illumos binary is in them. Not legal advice.

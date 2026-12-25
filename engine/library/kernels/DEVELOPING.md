# Working on these kernels

How the folders are made, what they run on, and how to test a change. To use them, see [README.md](README.md).

## What is in a folder

Linux gets its first programs (busybox and a small shell script as init) from rekernel's own kernel, which is why it asks for that. Its configuration is the kernel's own `make virtconfig`. FreeBSD makes its two disks itself, inside the machine, with its own `newfs`. `/etc/rc` on the root disk is ours and starts nothing but what the library needs; the kernel and all programs are FreeBSD's.

`kernel.json` tells the library where a few functions and fields of the kernel are, so that it can see processes and calls from outside. The scripts take it from the kernel's own symbols and headers.

## The machine

There are two builds of our computer, from the same source, compiler and command:

| | sha256 | bytes | what it is |
|---|---|---|---|
| `engine/multi-os/build-machine.sh` | `4bd87fc0…` | 383,979 | the shared machine, which also builds itself |
| `kernels/build-machine.sh` | `ff17b9a8…` | 483,815 | the same with `kernels/machine.patch`: a disk and a network card that the library serves, and the places where it looks at the kernel from outside |

There are two because the self-build holds for the first source only, so that one stays as it is until the patch is merged into it. **A result of one isn't a result of the other.** The kernels here run on the second. What ran on it is in [CLAIMS.md](CLAIMS.md).

## Tests

```sh
bash test/build.sh                        # first, and once: the small Go programs that the tests run
node test/kernels.test.ts                 # with REKERNEL_KERNEL: what every kernel has to do, the same file for all
node test/on.ts out/freebsd               # all of the library's tests on a kernel, against the list in test/known.ts
node kernels/replays.ts 1 20              # with REKERNEL_KERNEL: 20 seeds with every fault, each replayed, and copied twice
node tools/plants-kernels.ts out/linux out/freebsd   # mistakes put into our code on purpose: do the tests notice?
kernels/attack.sh                         # the machine's own attack tests, on this build
```

`test/known.ts` names each test that asks for something a kernel doesn't have, with the reason. `test/on.ts` fails if any other one fails, and also if one of these passes.

## Add a system

illumos isn't supported yet. A new system needs:

1. A folder with `kernel.json` (`KernelJson` in `src/kernels.ts`).
2. An entry in `GUESTS` (`src/kernels.ts`): its init, how it mounts its disk and hears of the network. See `FREEBSD` in `src/guest.ts`.
3. An entry in `LOOKS` (`engine/trace/src/outside.ts`): how to find the thread that runs, its process, its files and its program in memory. And a table of its system calls, as `engine/trace/src/freebsd.ts`.
4. `test/kernels.test.ts` passes, and `test/known.ts` says what the others can't.

# How the runtime works, and what has been measured

## How it works

- **A WebAssembly module can only learn what it is told.** It has no clock, no random numbers and no threads. What it wants to know, it has to ask for through a function it imports. The kernel is [unkernel](https://github.com/pithings/unkernel) with [our patches](../kernel/README.md): Linux compiled to WebAssembly, with an arm64 emulator for programs. It imports 94 functions (the machine's older one 89). The machine answers 25 of them without letting anything of the host show, says "no such device" to 10, and stops with an error if the kernel calls any other. [The audit](../engine/machine/AUDIT.md) goes through them, and through what WebAssembly itself leaves open, such as the bits of a NaN.
- **Time is a count of instructions.** Each instruction of a program takes one nanosecond, most work of the kernel takes none, and waiting jumps straight to the next event. An hour of `sleep` costs next to nothing.
- **Everything that can vary comes from the seed:** how long a packet or a disk write takes, what gets lost, where a thread is interrupted, what `/dev/urandom` says.
- **Three machines are one function, too.** They run one after the other for at most as long as a packet needs from one to the next, so no order between them can matter.
- **A snapshot is plain data.** The whole cluster can be captured, and continued from there with other seeds, to see what else could have happened.

## What has been measured

All of it on x86-64 Linux with V8. There are two kernels: one that the demos download and the library runs on, and an older one [that you build](../engine/machine/KERNEL.md) in about 40 minutes, from which the machine's own numbers come. The same seed is another run on each. The trace has [checks of its own](../engine/trace/CLAIMS.md).

| Claim | Result | Kernel | Check it |
|---|---|---|---|
| The demos end in the same states with other compilers inside V8, without AVX, with clocks and random numbers that lie, with the process frozen at random, and so on | 17 of 17 runs for each demo, 15 of them in changed surroundings | downloaded | `node demo/hosts.ts`, and with `etcd`; a minute each |
| That check notices a difference: one answer to "what time is it?" is 1 ns off | noticed | downloaded | the same |
| Three machines with racing threads, packet loss, a partition and a torn disk write replay, and so do branches from a snapshot | 12 of 12 seeds | both | [claims 1 to 3](../engine/machine/CLAIMS.md) |
| etcd, Redis and SQLite as Ubuntu ships them replay | 2, 4 and 6 seeds, all | both | [claim 5](../engine/machine/CLAIMS.md) |
| Node and `workerd` agree at every step of six scenarios on one machine | 548 of 548 states | both | [claim 7](../engine/machine/CLAIMS.md) |
| Bugs planted in the runtime that its tests notice, after the tests were improved with that list in view | 101 of 108 | built | [the seven others](../engine/machine/CLAIMS.md) |

**On ARM there is one indirect result.** Node's arm64 build, run by QEMU's emulator on an x86-64 computer, printed the same states for both demos as Node's x86-64 build ([how](../demo/README.md#try-to-break-it)). So V8's code generator for ARM agrees with the one for x86-64. No run was made on an ARM processor or a Mac.

# Audit: what of the host can reach the guest?

The machine is meant to be a function of its image, its seed and its inputs. A WebAssembly module can only learn what it finds in its memory and what its imported functions tell it. So there is a finite list of ways in, and this page goes through all of them: what the kernel asks for, what an ordinary host would answer, and what [`src/machine.ts`](src/machine.ts) answers.

The result: **we know of no way in which the host changes the run of a guest**, with the exceptions under [What is left](#what-is-left). That is what reading and testing gave, and no proof.

The kernel is unkernel with [our patches](../../kernel/README.md#what-our-patches-do) ([KERNEL.md](KERNEL.md)). "The ordinary host" is unkernel's own, which runs Linux in a browser with a real clock. File names in the tables are from its repository: `js/core/` is the ordinary host, `src/` is kwemu, the emulator for arm64 programs, and `arch/wasm/` is in its patches to Linux.

## How it was checked

**Reading.** The kernel that `fetch.sh` downloads imports 94 functions. 25 of them are the machine's devices, clock and random numbers. 10 say "no such device", and 46 end the run with an error if they are ever called. Three are for the JIT. Five are for native code, which run programs that were [compiled ahead of time](../aot/README.md), and answer "none" if the image has none. What such a program can learn is in that page, not in this one. The last five tell an observer, for the [trace](../trace/), what the CPU is about to do. Without one they do nothing. The kernel of CLAIMS.md imports the same but for those five.

**Tests in this repository.** You can run each of these.

| What it changes or looks for | Where |
|---|---|
| 17 runs, 15 of them in changed surroundings, for a cluster of three etcd nodes: V8's compilers one at a time, no AVX, other garbage collection, a small stack, clocks and random numbers that lie, another time zone and language, every core busy, the process frozen again and again | [`demo/hosts.ts`](../../demo/hosts.ts)` etcd` |
| V8's two WebAssembly compilers, the order of the machines, busy processes beside it, with snapshots, partitions and power cuts | [`test/replay.ts`](test/replay.ts) |
| Node against workerd. It also counts calls of `Date`, `performance.now`, `Math.random`, `crypto.getRandomValues`, `crypto.randomUUID`, `setTimeout` and `setInterval` while the machine runs, and fails if there is one | [`workerd/compare.ts`](workerd/compare.ts) |
| where the caller stops, and whether events are on time | [`test/stops.ts`](test/stops.ts) |
| buffers that the caller uses again, patterns with a memory, calls at the wrong time, times that aren't whole numbers, sampling, hosts that run out of memory | [`test/state.ts`](test/state.ts), [`test/edges.ts`](test/edges.ts) |
| names of clocks, timers and random numbers in the text of `src/` | the last row of [`test/edges.ts`](test/edges.ts) |

[CLAIMS.md](CLAIMS.md) has the results.

**Scripts that weren't kept.** The following was done once, and you can't repeat it from here. The tables below say "once" where a line rests on this alone.

- One machine with a guest made for the purpose (`/proc`, 4,000 rounds of floating-point instructions, four racing threads, 20 TCP connections, 80 disk requests) ran under 19 settings of V8, among them no SSE4 and stacks of 300 and 3,000 KiB. It also ran in Node 24.24, 25.9 and 26.15, and in six threads of one process at once. All runs were equal.
- 150,000 rounds of 43 floating-point and SIMD instructions on random operands, one in four of them a NaN, an infinity or a zero, with V8's two compilers and without AVX and SSE4.1. All results and exception flags were equal. This was without the guest's JIT.
- The kernel module was disassembled, to see which functions call each import and which contain floating-point instructions.
- One run of 25.7 billion instructions, and one past 2^53 ns of virtual time.
- A native library that changes the processor's floating-point mode was loaded into Node. The guest's results changed, which is why the machine now checks that mode when it starts. No test in the tree covers the check.

## Time

| What the kernel asks | The ordinary host | Here |
|---|---|---|
| The time since boot: `clock_time_get` (`arch/wasm/kernel/wasi.c`) | `performance.now()` (`wasi.ts`) | instructions so far, plus 50 ns for each time it was asked, plus jumps |
| The date: `clock_time_get` | `Date.now()` | `epoch` from the image, plus virtual time |
| The time of a telemetry record: `wasm_tel_clock` | `performance.now()` (`kernel.ts`) | virtual time. |
| Wait until a timer or an event: `poll_oneoff` | `setTimeout`, `Atomics.waitAsync` (`wasi.ts`) | the clock jumps there |
| Let the host do something: `sched_yield`, every 20 ms | a turn of the event loop | nothing happens |
| The arm64 counter `CNTVCT_EL0`, read by programs | instructions so far | the same |

Virtual time is a double-precision number of nanoseconds, so it is exact for 104 days. Inputs at a later time are refused.

## Random numbers

| What the kernel asks | The ordinary host | Here |
|---|---|---|
| Random bytes: `random_get`, at boot and after a restore | `crypto.getRandomValues` | a stream of its own, from the seed |
| Jitter that the kernel collects itself, from its interrupts | the real clock | virtual time |

## Interrupts and devices

| What | The ordinary host | Here |
|---|---|---|
| The interrupt word in guest memory, `wasm_host_irqs` | set from any timer or promise | written only inside a call by the guest, or while the machine is stopped |
| Where a program is interrupted | the wall clock at the end of a time slice | an exact instruction, chosen by the queue of events. |
| Disk: `wasm_driver_block_*` | done whenever the storage is done | takes a time drawn from the seed. The bytes are copied when a write is submitted and when a read completes |
| Network: `wasm_driver_net_*` | a TCP/IP stack in JavaScript with random sequence numbers and real timers (`net.ts`) | frames are inputs, with a time. The caller's buffer is copied |
| Console input: `fd_read` | when somebody types | an input, with a time |
| Console output: `fd_write` | | goes out, and nothing comes back |
| Size of the console | the window's | 0, which means unknown |
| Command line and initial files: `args_*`, `path_open`, `fd_*` | options | part of the image |
| Framebuffer, input, sound, camera, serial, USB, Bluetooth, vsock, shared memory, virtio | real devices and timers | "no such device". Any other call of these drivers ends the run |
| Compiled code for programs: `kw_host_jit_*` | compiles or declines, by what the engine can do and by timing (`jit.ts`) | always compiles, or ends the run ([`src/jit.ts`](src/jit.ts)). Without `jit`, there is none |

## Memory, stacks and the end

| What | The ordinary host | Here |
|---|---|---|
| Size of memory | less, if the host was short | the image's, or `HostFailure` |
| Growing memory | | the module has no such instruction (seen once) |
| Switching tasks: `wasm_switch_to` | other work of the host could run in between | only one stack can go on at a time |
| The host's own stack trace: `wasm_dump_stacktrace` | written into guest memory | an empty text |
| Snapshot: `wasm_snapshot_point` | waits for storage, and the clock steps | asking for one is an input. The machine stands still meanwhile |
| Restore: `kw_resume` | new clock, new random numbers, old interrupts dropped | queue, interrupts and streams go on |
| End: `proc_exit` | | goes out |
| The module's exports | the JIT and a profiler write to them | three functions are called: `_start`, `kw_resume`, `ret_from_fork`. The function table is written only by the JIT |

## Floating point

An emulator that computes with the host's processor inherits its habits. The dangerous one is NaN, "not a number": there are many bit patterns for it, and which one comes out of an operation isn't fixed. V8 isn't even consistent with itself. Adding two different NaNs gave the first in its baseline compiler and the second in its optimizing one, so a guest could depend on when V8 decides to optimize.

kwemu never gives NaNs to the host's processor. It looks for them first and computes the result as arm64 defines it (`src/a64/fparith.zig`), and it uses a result of the host only if that is an ordinary number well inside the range. The module uses no SIMD, no relaxed SIMD and no threads of WebAssembly itself (seen once).

The host's floating-point mode is a second way in. A native addon that was built with `-ffast-math` can switch the whole thread to rounding tiny numbers to zero, and V8 doesn't switch back. So the machine does four small calculations when it boots or is restored, and refuses to start if tiny numbers are lost or if results are rounded up or down. **It misses one mode:** rounding toward zero passes the check and gives other results. Nothing in Node sets that mode by itself. It doesn't look again later.

## The host's own code

| What could differ | Why it doesn't |
|---|---|
| When V8 compiles, optimizes or collects garbage | nothing here asks |
| Two events at the same nanosecond | they go in the order in which they were scheduled |
| The order of keys in maps and objects | sorted before anything is hashed |
| `Math` functions, which engines may compute differently | only `floor`, `ceil`, `min`, `max` and `imul` |
| State shared by machines in one process | caches of hashes, by content that never changes |
| What the caller does while the guest runs | input is refused then, except from a callback |
| The caller's buffers and patterns | copied |
| Settings that a snapshot was taken with | they are in the snapshot and its digest |
| An error's text, with paths of the host | in `exit.message` only, in no digest |

Hashing is written for processors that store the low byte first, as x86-64 and ARM do.

## What is left

- **How deep calls may nest** is up to the engine. If the kernel ran out of stack, the run would end with an error, and at another depth in another engine. It doesn't happen quietly. Boot, network, disk and threads needed less than 12 KiB of the 984 KiB that V8 gives (measured once). We found nothing that nests deeper, and haven't shown that nothing does.
- **Characters cut in two by a snapshot.** If a snapshot falls between the bytes of one character on the console, the text that you see has a replacement character there. Only `console` on the host is wrong, and it is wrong in the same way each time. But `run({ console })` looks at that text.

## Not covered

- ARM and other processors. Reading the code gives no reason for a difference, and nobody has tried.
- JavaScript engines other than V8.
- The floating-point test with the guest's JIT on. The JIT makes its own floating-point code, with checks of its own. Only the comparisons in CLAIMS.md cover it, and none was written to look for this.
- That results are *right*. This page is only about whether they are the same.

# Trace: what every decision in a program compared

This records each decision that an unmodified arm64 Linux program makes while it runs in [the machine](../machine/): where in the program it is, both values it compared, and which way it went. It can also record each system call with the data that went in and out. Watching happens from outside the guest, so the run is the same as without it, down to the last byte of guest memory.

**It needs the kernel of our release in this folder** ([one command](KERNEL.md)).

## Why you might want it

Code coverage says that a branch was reached. This says how far it was from going the other way. That is useful for:

- **Finding the input that takes the other branch.** If a branch compares 21 with 44, you know what to try next.
- **Reading a program without its source.** Limits, magic numbers and hash constants show up as one side of a comparison.
- **Comparing two runs** at the level of decisions. The machine replays, so you can run something that went wrong once more, from the same seed on the same kernel, and trace it.

It is no proven way to find bugs. We tried to guide a search with it, by rare events and by how close comparisons came, and found no gain on bugs that the search wasn't tuned for. That experiment isn't in this repository.

## What it shows

Five lines of the test program [`guest/branches.c`](guest/branches.c), and what a trace of its stripped binary says about them the first time they run:

```c
if (x == 48611) return 1; if (x < 777) return 2; if ((int)x > 1999993) return 3;
return x == 31337 ? 5 : x + 1;
return a == 9241 && b > 5113;
return x % 6421 == 77;
if (x & 0x4000) return 1; return !(x & 0x30080) ? 2 : 0;
```

```text
$ node bin/trace.ts prog=guest/build/branches args="7 200" limit=1
prog+0x1720  select  0x15907 > 0x1e8479  no
prog+0x1728  select  0x15907 <u 0x309  no
prog+0x1730  select  0x15907 == 0xbde3  no
prog+0x1744  select  0x15907 == 0x7a69  no
prog+0x175c  ccmp  0x674 == 0x2419  no
prog+0x1760  select  an earlier condition of the chain failed : ls  yes
prog+0x1784  select  0x4ec81052 >=u 0xa34de  yes
prog+0x179c  select  0x15907 & 0x30080 : eq  no
prog+0x17a4  select  0x15907 & 0x4000 : eq  no
```

`0xbde3` is 48611 and `0x2419` is 9241. The compiler made none of these a branch: `select` is a conditional move and `ccmp` a chained comparison, and a tool that watches branches alone would see nothing here. The seventh record is `x % 6421 == 77`, which the compiler turned into a multiplication and a comparison with 2³²/6421.

It works on real programs too. [`test/redis.ts`](test/redis.ts) runs Ubuntu's stripped `redis-server`, stores values of 23, 29 and 37 bytes, and looks for places that compare all three lengths with one fixed number. It finds 14 numbers. Then it tries the eight between 2 and 5,000 from outside, with Redis's own `OBJECT ENCODING` command, and one of them is where Redis changes how it stores a string:

```text
redis-server+0x919d0 branch hi 44: length 43 embstr, 44 embstr, 45 raw
redis-server+0x9c44c branch ls 44: length 43 embstr, 44 embstr, 45 raw
```

System calls look like this, here a few of the test program [`guest/calls.c`](guest/calls.c). The columns are: instruction count, thread, name, arguments in hex, result, file, and how many bytes were recorded.

```text
$ node test/calls.ts seeds=1 verbose
219375 27 counter 1011ea0 = 219375n
220356 27 getrandom ffffd0611d38 28 0 0 = 40n   40
256720 27 openat ffffffffffffff9c 10003e7 20242 1a4 = 3n /run/d/a
631777 27 write 3 103a300 493e0 0 = 300000n /run/d/a 300000
631900 27 fsync 3 0 0 0 = 0n /run/d/a
631955 27 renameat ffffffffffffff9c 10003e7 ffffffffffffff9c 10003dc = 0n /run/d/a /run/d/b
```

## Run it

You need Node 24.20 or later (24.0 to 24.19 need `--experimental-wasm-jspi`), the kernel from [KERNEL.md](KERNEL.md), and a static arm64 Linux program.

```sh
bash setup.sh                                     # puts a copy of ../machine in .machine/
node bin/trace.ts prog=./hello args="1 200"       # one line per decision
node bin/trace.ts prog=./hello sites              # one line per place: how often it ran, how often it was true, how close it came
```

| Option | |
|---|---|
| `classes=branch,load` | what to record, from the table below |
| `code=all` | libraries too |
| `limit=1` | at most one record for each place |
| `every` | repeats too. Without it, a record is left out if the same place gave the same values before |
| `seed=2`, `jit`, `raw`, `stats` | another run; the emulator's compiler on; records in hex; only the counts |

To build the test programs, run `guest/build.sh`. It needs Zig 0.16.0 (`pip install ziglang==0.16.0`) and `aarch64-linux-gnu-gcc`. The tests on etcd, Redis and SQLite also need the machine's [guest images](../machine/guest/). [CLAIMS.md](CLAIMS.md) has every test, what it printed and what it leaves open.

## Use it from TypeScript

A complete example, which watches the shell that the kernel boots into:

```ts
import { Machine } from "./.machine/src/machine.ts";
import { loadImage } from "./.machine/src/node.ts";
import { explain, Observer } from "./src/observer.ts";
import { loadRecorder, OBSERVER_KERNEL } from "./src/node.ts";

const rec = new Observer({ recorder: loadRecorder(), programs: ["/bin/busybox"], calls: true, limit: 1 });
const image = { ...loadImage({ kernel: OBSERVER_KERNEL }), exact: true };
const m = await Machine.boot({ image, seed: 1, observer: rec });
await m.run({ until: 1e9 });                                   // one second of guest time
rec.finish();
for (const r of rec.records()) console.log(explain(r));        // busybox+0x45bc  branch  0x33 >u 0x1f  yes
for (const c of rec.calls()) console.log(c.at, c.name, c.files[0], c.ret);
console.log(rec.stats(), rec.callStats());
```

For a cluster (`World`), give each node `observer: () => new Observer(...)`. It is a function because a machine that loses power needs a new observer.

**What can be recorded** (`classes`). The first five are the default.

| Class | Instructions |
|---|---|
| `branch` | conditional branches |
| `select` | conditional moves, which compilers use for a small `if` |
| `chain` | chained comparisons, as in `a && b`. `d` holds the constant of the next one, even if the program never got to it |
| `vector` | SIMD comparisons, as in `strlen` |
| `cas` | compare-and-swap |
| `diff` | XOR and subtraction without flags, as in `strcmp` |
| `load` | address, index and value of a load |
| `jump` | jumps through a register |
| `arith` | division, multiply-add, AND. A modulus or a hash is here |

Some decisions aren't comparisons at all in the machine code. `x % 6421 == 77` became a multiplication by the inverse of 6421, `b > 5113` became `(b >> 1) > 2556`, and a `switch` can become a table. [`test/hidden.ts`](test/hidden.ts) goes through 16 such cases.

**Other options** are documented in [`src/observer.ts`](src/observer.ts). `programs` and `code` choose what to watch. `onRecords`, `onCall` and `onProcess` take records, calls, and starts and ends of programs as they come, so that they needn't be kept. `flush()` hands over the records that still wait, `catchUp()` reads what the kernel has said about programs, for a machine that is stopped, and `waiting` has the calls that haven't ended.

**A record** has the file and offset of the instruction, which don't change with address randomization, both values, the outcome, the thread, and `at`: how many user instructions the machine had executed before it. System calls have the same count, so both lists can be merged. `compared` says where the comparison was if that is another instruction.

**`sites()`** has one entry for each place and is complete even with `limit: 1`: how often the decision was made, how often it was true, and `near`, the closest the two values ever came to going the other way.

**A record takes 48 bytes.** etcd's decisions with every distinct value are 23 million records for one run, so use `limit` or `onRecords`.

## System calls

With `calls: true` you get the arguments, the result, paths and what they or the file descriptor stand for, and data in both directions, for calls of any length. Clock reads and random bytes are ordinary calls here. Two entries aren't calls:

- `counter` is a read of the CPU's counter register, the only clock-like thing that a program on this kernel can read without a system call. It counts instructions and stands still while the machine waits.
- `start` is what a new program finds on its stack: arguments, environment and the 16 random bytes that seed its libc.

With `classes: []` only the calls are recorded, and the program isn't slowed down by watching each instruction.

**What isn't there is marked.** A call with `noData` moved data that isn't in the trace, or filled in a structure that isn't. Its arguments and result are there. That is so for `sendfile`, `splice`, `tee`, `vmsplice`, `copy_file_range`, `ptrace` and most `ioctl` requests, for `sendmsg` and `recvmsg` with an address, control data (passed descriptors, for example) or a message that was cut short, and for a few rare calls. If a program copies a file with `sendfile` or `copy_file_range`, as `cp` can, a file rebuilt from the recorded writes lacks it.

`callStats()` counts these (`noData`), calls it doesn't know at all (`unknown`), and those with buffers that it couldn't read or that were over `maxData` (`cut`). If all three are 0, then all that a call took from the program's memory or put there is in the trace, but for the lists of buffers themselves. Two tests check that: [`test/pointers.ts`](test/pointers.ts) goes through every pointer in the kernel's declarations, and [`test/written.ts`](test/written.ts) compares the program's memory before and after calls.

Three things are outside of that, since no single call does them: memory shared with other processes or with a file, `futex` words, and what the kernel puts into a thread's registered memory on its own (`rseq`, `set_tid_address`).

## How it works

[A patch](../../kernel/patches/unkernel/0003-kwemu-an-instruction-observer.patch) adds one call to the emulator's loop, before each instruction, with its address and its code. The emulator asks once for each stay in user code whether anyone wants this, and stores nothing about the answer.

The call goes to [`recorder.wasm`](wasm/recorder.c), a second WebAssembly module with a memory of its own, which imports the guest's memory too. It decodes the instruction, reads the registers, remembers the last comparison of the thread and writes a record when something uses it. It works out for itself which flags that comparison should give. If they differ from the CPU's, it records the flags without values.

**It can't write to the guest.** [`recorder.sh`](wasm/recorder.sh), which builds the module, disassembles the result and fails if anything but a load touches the guest's memory.

System calls are read the same way in [`src/calls.ts`](src/calls.ts): the registers when a thread leaves user code and when it comes back, and the buffers through the program's page table.

**Profiles.** [`src/profile.ts`](src/profile.ts) puts a third module, [`sampler.wasm`](wasm/sampler.wat), in front of the recorder. It counts instructions and calls the host at one in every so many. The host then reads who called whom from the list of open calls that the emulator keeps for each thread. For a Go program it reads the stack itself, with the table of frame sizes that every Go program has. We compared the callers with those that frame pointers give, up to where Go changes stacks. In a small C program they are the same wherever it has frame pointers. They differ in 24 of 211,186 samples of a small Go program and in 36 of 7,149 of Ubuntu's etcd, all of them in Go's runtime or in C code.

With `jit: true`, watched programs are interpreted anyway. The run has the same events, time and output. The emulator's own tables in guest memory differ, as they do between `jit` on and off.

Watching each instruction costs about 20 ns for each one watched, which makes Redis 1.6 to 2 times slower. Whether the hook costs anything when nobody watches [isn't settled](CLAIMS.md#cost).

## Limits

- **`gaps`, `wrongWay`, `lost` and `missed` in `stats()` must be 0, and that is not enough.** They compare what the recorder saw with what the CPU counted while a thread was watched, and each branch with the next instruction. `missed` counts bytes of the kernel's event buffer that were overwritten before the observer read them. If it isn't 0, a program that started or ended then can be missing or have another's name. None of the four notices a thread that isn't watched for another reason, or a wrong value beside a right outcome. Both have happened: [`test/faults.ts`](test/faults.ts) has a program for each fault that was found and fixed. `kept + dropped = seen` for each place that was recorded.
- **Restored machines need help.** An observer isn't part of a snapshot. Watch the original from boot (`programs: []` if you want nothing yet), take `known: rec.known()` right after you take the snapshot, before the original runs on, and give it to the observer of each copy. Without it, programs that already ran are called `?` and have raw addresses. The start of a program just before the snapshot can also be missing from the copy's records, and nothing says so: `missed` stays 0. A call that was under way at the snapshot isn't in the copy's list.
- **Code made at run time isn't recorded.** A JIT's code in anonymous memory only shows in `stats().outside`, together with code you didn't ask for. If a program changes code that was mapped from a file, or puts other code in its place, a changed instruction isn't recorded once the first one was, and `stats().changed` counts it. If the first was never recorded, the record has the file's name and the new instruction.
- **Some loads are missing:** vector loads of the `LD1` kind, and `CASP`. `stats().unseen` counts them. If a load or a compare-and-swap throws the value it found away, that value isn't known: `op` is 1, and `b` says 0.
- **Data that goes through shared writable mappings isn't seen.** `callStats().sharedMaps` counts the mappings. `io_uring` isn't followed either, and counts as an `unknown` call.
- `unknownFlags` counts decisions that the recorder couldn't match to a comparison, for example when a signal came in between, when the program set the flags itself (`MSR NZCV`, which Go's runtime does after it interrupts a goroutine), or right after `rec.on` was false. They are recorded with kind `flags` and no values.
- File names of descriptors are the names they were opened by, without following symbolic links.
- arm64 programs only, one CPU, and all of the machine's [own limits](../machine/README.md). It has run on x86-64 Linux, in Node and in local `workerd`, never on Cloudflare or on an ARM host.

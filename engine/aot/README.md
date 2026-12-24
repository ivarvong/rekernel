# Programs compiled ahead of time

A machine runs arm64 programs in an emulator, at about 100 million instructions a second. A C program whose source you have can be compiled to WebAssembly instead, before the machine starts. Then the JavaScript engine turns it into code for your processor, and `jq` ran 16 to 32 times as fast, and 1.6 to 4.6 times slower than without a machine ([below](#speed)). It is still a process of the machine's Linux: it has a pid, its system calls go to the same kernel, signals end it, and pipes connect it with arm64 programs. The run can still be repeated exactly, stopped, copied and watched.

This is for programs compiled from their source with our C library. It isn't a way to make an existing arm64 program faster.

## Build and run one

The compiler is clang 20 with musl, a C library, whose system calls are a function that the machine provides. On Ubuntu 24.04, in half a minute:

```sh
sudo apt install clang-20 lld-20 llvm-20 make curl python3
bash engine/aot/toolchain/build.sh ~/rk
~/rk/bin/rk-cc -O2 -o count.wasm engine/aot/example/count.c
```

[count.c](example/count.c) counts words, writes the number to a file and calls `fsync`. This runs it. It needs the library, which [you install first](../library/README.md#install). Save it as `run.ts` beside `count.wasm`, and `node run.ts`:

```ts
import { readFileSync } from "node:fs";
import { boot, replay } from "rekernel";

const spec = {
	machines: {
		m: {
			compiled: { "/bin/count": readFileSync("count.wasm") }, // made by rk-cc
			files: { "/words": "all work and no play\n" },
			disk: true,
			faults: { interrupt: { every: "50us" } }, // it can be interrupted at any loop or call
		},
	},
} as const;
const world = await boot({ ...spec, seed: 7 });
console.log((await world.exec("m", "count /data/n < /words")).output); // 5 words

// It is seen like any other program, and the run can be made again.
for (const e of world.events) if (e.type === "call" && e.program === "/bin/count" && e.file === "/data/n") console.log(e.name, e.ret);
const again = await replay(await world.recipe(), spec);
console.log((await again.digest()) === (await world.digest())); // true

// A copy goes on from here, and its power is cut. The number was on the disk.
const copy = await world.branch({ seed: "other" });
await copy.powerCut("m");
console.log((await copy.exec("m", "cat /data/n")).output); // 5
```

`compiled` takes programs by their path in the machine: the bytes that `rk-cc` made, or `{ program, memory }`, where `memory` is how much the program may have, in MiB (1024 by default). It is apart from the memory of the machine.

A larger program is built as its own instructions say, with another compiler. `jq` 1.8.1, unchanged, which our tests use ([test/build.sh](test/build.sh) does this, and checks the sums of what it downloads):

```sh
export PATH=~/rk/bin:$PATH
CC=rk-cc AR=rk-ar RANLIB=rk-ranlib CFLAGS=-O2 LDFLAGS=-s ./configure --host=aarch64-linux-musl --with-oniguruma=builtin --disable-shared --enable-static --disable-docs --disable-maintainer-mode
make
```

A Cloudflare Worker can't compile WebAssembly while it runs. Run `npx rekernel prepare count.wasm out.wasm` before, import `out.wasm` as a module, and put that into `compiled`.

## How it works

**The kernel** needs no change. When it starts a program, it asks the host for the program's build id, which is a feature of unkernel. rekernel puts a small arm64 file with that id at the path, and answers with the WebAssembly module.

**Before it runs**, [prepare.ts](src/prepare.ts) rewrites the module once, in about a quarter of a second for `jq`:
- **Time.** Each stretch of code takes what it costs from a counter: one instruction, one nanosecond. Moves and constants are free. When the counter runs out, at a loop or a call, the program lets the machine go on. So timers, interruptions and `timeout` work, also for a loop without end.
- **NaN.** Which bits a NaN has is up to the engine, and V8's two compilers differ. Every NaN that a program could look at is made the same one.
- **Limits.** How deep calls may go, and how much memory a program can have, are counted in numbers that don't depend on the engine.

**While it runs**, [native.ts](src/native.ts) stands between it and the kernel. It keeps what the kernel told the program: the results of its calls, and what was written into its memory.

**A snapshot** can't hold the stack of a WebAssembly program, since no engine shows it. So a copy runs the program again from its start, gives it the kept answers, and brings it to the same instruction. Then its memory must have the same hash, or the copy fails with an error. Its local variables can't be looked at, so a difference that is only there isn't noticed.

The idea of such modules as tasks of the kernel, and most of the C library's port, come from [unkernel](https://github.com/pithings/unkernel) and [unkernel-worker](https://github.com/ivarvong/unkernel-worker). The counters, exact replay, snapshots and events are new here. unkernel-worker also tried to translate arm64 code ahead of time. It was no faster there, so we didn't.

## Speed

One cloud computer (Xeon at 2.1 GHz), Node 24.24.0, `node test/speed.ts`: the median of 5 runs, in milliseconds. "Emulated" is the same source as an arm64 program in the same machine. "Native" is the same source as an x86-64 program on the computer itself.

| | compiled ahead of time | emulated | native |
|---|---|---|---|
| `jq .` on 0.9 MB of JSON | 106 | 2,288 | 64 |
| `jq '[.. \| numbers] \| add'` on it | 215 | 4,627 | 82 |
| `jq`: the sum of 300,000 sines | 257 | 4,566 | 92 |
| 100 million steps of a loop in C | 261 | 1,743 | 34 |
| 200,000 system calls | 553 | 821 | 34 |
| starting a program 200 times | 314 | 225 | 158 |

The computer is shared, so other runs gave other numbers: over all of them, `jq` was between 16 and 32 times as fast as emulated, and between 1.6 and 4.6 times slower than native. System calls and starting a program cost about as much as in the emulator, so a program that mostly waits or calls the kernel gains little.

## What it can't do

- **C only, from source.** C++ and Rust haven't been tried. There is no dynamic linking.
- **No threads and no `fork`**: `pthread_create` fails with EAGAIN, `fork` with ENOSYS. `posix_spawn`, `popen` and `system` work.
- **Signal handlers don't run.** A signal does what it does without one, so SIGTERM ends the program. Ignoring a signal works.
- **No shared memory that is written**: `mmap` with `MAP_SHARED` and `PROT_WRITE` fails with ENODEV, and `shmat` with ENOSYS. SQLite's WAL mode needs that, for example. Other file mappings are copies, read when they are made.
- **Memory is one block.** `mremap` always fails with ENOMEM. `madvise(MADV_DONTNEED)`, which should leave zeros behind, fails with EINVAL. `mprotect` does nothing, so a guard page doesn't guard. `O_DIRECT` and `vmsplice` fail with EFAULT, since the kernel can't have the pages themselves.
- **An `int` where C expects a `long`, in a call with a variable number of arguments.** Such an `int` takes 4 bytes here and 8 on arm64. For `syscall`, `prctl`, `ioctl`, `fcntl`, `ptrace` and the `execl` family, macros in our headers make each a `long`. They don't help a call through a pointer, or a function that you declare yourself instead of including the header. A structure written as `(struct x){a, b}` among their arguments needs parentheses around it, or it doesn't compile. `semctl` needs the union that POSIX asks for: with a plain number it sets 0. And `printf("%ld", 1)`, a mistake that arm64 forgives, can print a wrong number here. `-Wall` finds that one.
- **No SIMD.** Modules that use it, or threads, tail calls or the newer exceptions, are refused.
- **Some crashes differ.** Writing to address 0 works. Dividing an integer by zero ends the program with SIGILL (on arm64 the result is 0). The stack holds roughly 900 KB.
- **Some numbers differ.** `char` is signed, and on arm64 it isn't: compile with `-funsigned-char` if the program counts on that. The last bit of a `double` can differ, since arm64 multiplies and adds in one step. There is no floating-point environment (`fenv.h` has no rounding modes and no exceptions). `mmap` gives other errors for a directory and for a file that is open for writing only.
- **Compile with `-O1` or more.** Without it, V8 needs gigabytes for a very large function: more than 4 GB for a `switch` with 4,000 cases, and 0.5 GB with `-O2`.
- **Time isn't that of the arm64 program.** One WebAssembly instruction counts as one nanosecond. For `jq` this came to between 0.6 and 1.2 times the arm64 program's virtual time. An interruption comes at a loop, a function or a call, and not between any two instructions.
- **Not everything is seen.** Its system calls, crashes and signals are events like those of others. Its comparisons aren't (`watch.compare` refuses such a program), and profiles leave it out.
- **Snapshots get slow after much computing,** since a copy computes everything again. What the kernel answered to the compiled programs of a machine may take 64 MiB together. Beyond that the machine refuses to be copied (`SnapshotRefused`), until the program with the most has ended. Each call counts 64 bytes, and what the kernel wrote for it counts too, with 32 more. So a program gets there with 64 MiB of input, and also with about a million calls, or 700,000 questions for the time.
- **`/proc/self/exe`** is the small arm64 file.
- **musl isn't glibc.** One of the 522 tests in `jq`'s main test file fails for that reason: musl's `strptime` has no `%F`.
- **Only run modules that you trust.** `prepare` can't tell a module that somebody else made look prepared, and such a module can hold your thread for ever.
- **Tested on one kind of computer:** x86-64, in Node 24 and in `workerd`, Cloudflare's runtime, on the same computer. Not in a browser, not on ARM, not on Cloudflare's network, and not in another JavaScript engine than V8.

[CLAIMS.md](CLAIMS.md) has each claim with the command that checks it.

# Claims

What this folder claims, how to check it, and what the check doesn't show. All numbers are from Dec 24, 2026, from one x86-64 cloud computer with four cores (Xeon at 2.1 GHz), Node 24.24.0, and the kernel with the SHA-256 `634cd676…` ([../trace/KERNEL.md](../trace/KERNEL.md)). "The same" means equal hashes of each machine's memory, devices, and everything that passed between it and the host, equal virtual time, and equal counts of instructions.

## Before

```sh
apt install clang-20 lld-20 llvm-20            # Ubuntu 24.04; 20.1.2 was used
bash toolchain/build.sh ~/rk                   # half a minute; downloads musl 1.2.5 and compiler-rt 20.1.2, and checks their SHA-256
bash test/build.sh ~/rk                        # half a minute; downloads jq 1.8.1, and checks its SHA-256
```

`MUSL_TARBALL`, `COMPILER_RT_TARBALL` and the second argument of `test/build.sh` take files that you have already. We couldn't reach musl.libc.org from our computer, so ours was a copy of musl's archive with that sum. Run the commands from this folder, with [the kernel](../../kernel/README.md#the-short-way)'s path in the environment: `export REKERNEL_KERNEL=$PWD/../trace/.cache/unkernel-observer.wasm`.

"The story" ([test/story.ts](test/story.ts)) is two machines whose programs are compiled ahead of time: TCP over a network that loses, repeats and delays frames, interruptions, a slow disk with `fsync`, `jq`, children started with `posix_spawn`, `longjmp`, a stack overflow, a crash, NaN arithmetic, and a power cut.

| # | Claim | Command | Result | What it doesn't show |
|---|---|---|---|---|
| 1 | The same seed gives the same story, and another seed another one. Stopping it at 12 places, and not watching it, changes nothing. A copy made at its end goes on as the original does | `node test/many.ts 40` | seeds 1 to 40: 40 different ends, 0 differences | other programs |
| 2 | It ends the same with either of V8's compilers alone, without AVX, while code is thrown away, and with one thread, each in a process of its own; from its recipe; and as it did when [test/runs.json](test/runs.json) was written | `node --test test/runs.test.ts` | 16 of 16 | another processor, or another engine |
| 3 | A copy goes on as the original does: at 6 moments of the story, 12 in the middle of computing, and between a `posix_spawn` and the start of its child. A copy whose memory differs is refused: one byte or one call of what is kept was changed, and it was noticed. After 64 MiB of input, a snapshot is refused with a reason | `node --test test/copies.test.ts` | 7 of 7 | a difference in local variables alone: no engine shows them |
| 4 | Calls, data, exits, waits and interruptions show as events, also while other programs run beside it: what the events say was written is what the files hold; integers in calls with a variable number of arguments reach the kernel as they do on arm64 ([args.c](test/guest/args.c), with the arm64 program's output beside it); crashes are signals; loops without end can be ended; memory and stack have limits; what can't run is refused with a reason | `node --test test/programs.test.ts` | 20 of 20 | |
| 5 | The planted difference: Without `prepare`, 1,000 modules that compute with NaNs give 3 different results under 4 settings of V8. With it they give one | `for f in "" --liftoff-only --no-liftoff "--no-enable-avx --liftoff-only"; do for w in raw prepared; do node $f test/floats.ts 1000 $w \| sha256sum; done; done` | raw 3, prepared 1 | |
| 6 | `prepare` doesn't change what a module does | `node test/fuzz.ts 100000 8000`, and from 108000, 116000 and 124000 | 32,000 random modules, 0 differences | modules that the generator doesn't make: it was written for control flow, calls, exceptions and memory |
| 7 | The count of the stack runs out before V8's stack does, whatever a function looks like | `node --liftoff-only test/frames.ts`, `node --no-liftoff test/frames.ts 200` | 537 and 429 shapes of functions. The closest overflowed at a count of 953,328, and programs may use 900,000 | |
| 8 | The tests notice mistakes | `node test/plants.ts` | 43 mistakes of 43, and nothing where nothing was changed | mistakes of other kinds |
| 9 | In `workerd` the story ends as in Node | `WRANGLER=<a folder with node_modules/wrangler> node --test test/worker.test.ts` | seeds 7, 8 and 9 | Cloudflare's network |
| 10 | `jq` 1.8.1 does what it should | `node test/jq-suite.ts <the folder tests of jq's source archive>` | 521 of 522 in `jq.test`. The other needs `%F` in `strptime`, which musl lacks. In 6 other files, 314 of 316: the same two fail natively, since they need `PAGER` to be set | |
| 11 | The build gives the same bytes in another folder | the three commands above, twice, and `sha256sum test/guest/*.wasm` | t.wasm `54d6a675…`, jq.wasm `a4f313e4…` | another version of clang |
| 12 | Machines without such programs run as before | in ../library, after its `test/build.sh`, which needs Go: `node --test test/runs.test.ts test/same.test.ts`, and all others there | all pass, among them the runs that were recorded before this was written | |
| 13 | Speed | `node test/speed.ts <folder> 5` | the table in [README.md](README.md#speed) | other programs |

For 13, the folder has `jq.arm64`, `t.arm64`, `jq.native` and `t.native`: the same sources, linked statically by Ubuntu's `aarch64-linux-gnu-gcc` and `gcc` with `-O2`.

## What an attack found

Before the release, a separate Claude session, which hadn't written the code, tried to break it with programs of its own. It found ten mistakes, and all are changed: a file mapping made before the first `malloc` was overwritten; a program that was larger than its limit at the start had none; functions with more than 15 parameters could overflow the engine's stack, which ended the world and not the program; a wild `memset` took 36 years of virtual time; bad pointers for `posix_spawn` ended the world; arguments that aren't UTF-8 were changed; a module's own limit of memory wasn't kept; a module that only says that it is prepared was believed (one that is made to look prepared still is, see the README); what ended programs had read counted against snapshots; and `munmap` forgot ranges after the first 1,024. Its scripts for these were run again afterwards. The tests above now cover them.

What it tried and couldn't break: 29,500 other random modules, 4,000 with NaNs, 14 groups of C programs at 5 levels of optimisation, 969 copies at odd moments, 71 runs of several processes under four settings, 50 runs with three power cuts each, and the events of 82 calls beside those of the same program for arm64. That was before the changes.

Then the project's red team attacked the version after that, with programs compiled for both and compared. It found two mistakes that mattered. While a compiled program computed and another ran, events gave wrong calls and data for both, though the run itself was right. And an `int` in `syscall()` or `prctl()` took the place of half a `long`, so `syscall(SYS_ftruncate, fd, 100)` emptied the file and said that it had worked. Both are changed, and tests cover them. So are `madvise(MADV_DONTNEED)`, which left the old data and said it had worked; `shmat`, which said it had worked where the program couldn't look; and modules made by hand, not by `rk-cc`, whose exports had the wrong types and ended the world. The rest of what it found is in the README under [what it can't do](README.md#what-it-cant-do). About 400 other checks of system calls beside arm64, 272 copies and 100 runs of `mmap` and `malloc` in random order gave no difference.

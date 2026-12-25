# What was measured, and how to check it

Set up as in [README.md](README.md), then, once (about 5 minutes):

```sh
. ~/bloodline-inputs/env.sh
tools/build-tests.sh ~/bloodline-programs
export BLOODLINE_PROGRAMS=~/bloodline-programs
```

All tests: `node --test test/*.test.ts` (46, about a minute and a half on 4 cores). One of them needs `qemu-aarch64-static` (apt: qemu-user-static), one LLVM's `llvm-symbolizer`, and one reads the pprof files with `go tool pprof` if there is Go.

Run on December 24 and 25, 2026: x86-64 Linux, 4 cores, Node 24.24, kernel 634cd676…, Blood 0.0.22. Four programs: Blood's own to-do server and `bjq`, its jq, both from Blood's repository and unchanged, and two written for this: `test/known`, whose allocations are known, and `test/known/self.c`, which starts itself again, forks, and jumps out of functions. Seeds are the runs' own, so the numbers come out the same again, but for times.

| # | Claim | Test | Result |
|---|---|---|---|
| 1 | Looking doesn't change the run | `run.test.ts` | the to-do server with nobody there, with the layer, looked at from the start, and attached to in the middle and left again: the same digest of the machine and the same events. A program with 5 threads that are stopped every 25 us: the same digest for 6 of 6 seeds. That the lens has no store in it is checked each time that it is built |
| 2 | It attaches to a program that runs already | `heap.test.ts`, `run.test.ts` | the server after its first requests: the program's own counters and what was seen agree, 287 of 287 allocations |
| 3 | A part of a run is exactly that part | `run.test.ts` | made again from its record, a part has the same samples, callers and allocations as the look at the whole has between the two times. 13 parts here, some of them within a loop that only computes, and 48 of 48 in the attack |
| 4 | Every allocation is seen, with its size | `heap.test.ts`, `own.test.ts` | the program's own counters agree in every run here, to the byte. `known`: number, size, function and what stays, as written in its source, in each of its 11 parts |
| 5 | Each is given the right block | `heap.test.ts` | the memory at the address of each of 9,600 blocks, in two builds, holds what the program wrote into that one |
| 6 | No write that matters is missed | `audit.test.ts` | after each of 14.1 million instructions, with threads stopped anywhere, what Bloodline believes of the free lists and of one slab was compared with memory: 0 differences |
| 7 | It agrees with Blood's own profiler | `own.test.ts` | in the same run of the same program. `bjq`, four programs: allocations, bytes and the most held at once are the same, and 117 of 118 places. The known one with threads, 3 seeds: the same totals and the same most held (1,597,888 bytes), and 13 of 15 places. The others are the same allocations under another name, as `<std.rt>` there and with their caller here. **Two exceptions:** a thread of the runtime's never hands in its count, so Blood's record doesn't have what it allocates, and here it does. And that profiler stays off in static musl programs, so the test links 3 lines of C to it (`tools/one-thread.c`) |
| 8 | Samples are right | `run.test.ts` | the same instructions and callers as rekernel's own profiler. With `cpu: 1` there are as many samples as instructions |
| 9 | So are the counts of functions | `qemu.test.ts` | `bjq` in QEMU 8.2.2, counted instruction by instruction: 1,630,509 there and 1,632,785 here. 498 of 534 functions have the same count, and the rest differ by 4,258 instructions together (0.26%; a few more or less with the length of your folders' names). The largest are the runtime's look at the machine that it runs on, and texts of the arguments, which aren't the same in both |
| 10 | So are names and lines | `elf.test.ts` | 3,000 places in each of the three programs, with the functions put into others: 0 differ from `llvm-symbolizer` |
| 11 | Lines of the release build | `elf.test.ts` | all functions found again in the `--symbols` build. Of the calls, 2 of 4,421, 42 of 32,037 and 10 of 61,170 go to another function, so up to 0.13% of places may have a wrong line |
| 12 | Other tools read the files | `run.test.ts` | `go tool pprof` gives the same sums. The folded stacks and the trace are checked for form only: not opened in speedscope or Perfetto |
| 13 | A program's output can't become part of the page | `run.test.ts` | markup in what it prints and in its names stays text |
| 14 | Copies of a program at once, a child of fork(), and a program that starts itself again are runs of their own | `run.test.ts`, `self.test.ts` | each has all of its calls and blocks |
| 15 | A call ends where it ends | `self.test.ts`, `run.test.ts` | also if the function's last act is a jump to another, or something jumps out of it. Its instructions are its own thread's |
| 16 | The tests notice mistakes | `node tools/plants.ts` | 48 of 48 planted mistakes are noticed, and the tests pass without one. About 10 minutes |

## What looking costs

`node tools/cost.ts`, 5 minutes: real time for the same part of the same run. These are the lowest of 22 runs (5 for every instruction), because other work on the computer made the same run up to 1.7 times slower. The server's 61 requests are 7.5 million instructions of the program and 2,826 allocations, `bjq` over 4,000 rows is 20.6 million and 8,130. The server's time has what `wget` and the kernel do in it.

| | to-do server | bjq |
|---|---|---|
| nobody there | 297 ms | 225 ms |
| the layer is there, nobody attached | 1.02x | 1.02x |
| processor, 1 instruction in 1,000 | 1.24x | 1.67x |
| calls of its own functions | 1.27x | 2.24x |
| memory, every allocation | 1.42x | 1.83x |
| all three together | 1.60x | 2.67x |
| processor, every instruction | 20x | 65x |
| *rekernel's own profiler, 1 in 10,000* | *1.26x* | *1.56x* |

This is the cost on top of rekernel, which is itself an emulator and much slower than a real processor. In the program's own time, looking costs nothing: its clock counts instructions.

## Found along the way

- Blood 0.0.22 builds for arm64 Linux with the dot product instructions by default, as its documentation says. rekernel's emulator doesn't have them, and says so, so such a program stops with an illegal instruction when it starts its thread pool. `BLOOD_CPU=generic`, from the same documentation, avoids it.
- About 30% of the to-do server's instructions are `memcpy`. For each request, 20 requests in the middle of the run, 11 copies of 19.6 KB are 87% of that. They come from the SQL pool: the channel that hands out a connection moves it by value (`sql.sqlite.recv_pool_channel` alone is 15% of all instructions). These are instructions. In time it will be less, since a copy's instructions are cheap.
- Two builds of one source at once: the first gives up ("superseded by a newer owner"). The scripts build one after the other.

## What the attack found

Somebody else attacked the first version (48450b9). Looking had never changed a run, in 84 comparisons of 14 seeds. With one copy of a program, 56,772 blocks in 10 runs all had the right address, size, function and end. But these answers were wrong, and nothing said so. All are fixed, with a test for each:

- With two copies of a program at once, or a parent that went on beside its forked child, the older one lost calls (300 of 1,200 in one run) and blocks.
- A part of a run began and ended where a thread next got the processor, up to 200,000 instructions late.
- Functions that end with a jump never returned: 672 of 24,099 calls in the to-do server.
- `calls: ["malloc"]` or `["*"]` beside `heap: true` broke the memory profile.
- A program that starts itself again in the same process was one run.
- Blocks that weren't found counted as held for ever in the page, and the bytes held in `trace.json` could be old for up to 30 us.

## Not checked

- The page in a real browser: it was drawn on a canvas in Node and looked at. Its script has no test here. In the attack, 160 of 160 dragged parts had the right sums.
- Another version of Blood, a Mac or ARM computer, workerd, Cloudflare, a browser as host.
- Programs with regions (`std.mem.Arena`), with C libraries of their own, or that start child processes with `posix_spawn` (in the attack these worked, and show first as a short run of the parent's program).

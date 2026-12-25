# Bloodline

Bloodline shows what a running [Blood](https://github.com/anomalyco/blood) program does: its calls, where its instructions go, and who holds its memory. The program runs unchanged in [rekernel](../library/README.md). You can attach at any moment, and the run stays the same to the last byte.

Blood's own `blood profile` starts the program itself (0.0.22). Use Bloodline to look into one that already runs, or at one moment of it.

It only works in rekernel, not on a Blood program on your computer or a server. It counts instructions, not time.

## Try it

On x86-64 Ubuntu 24.04, with Node 24.20 or later and [rekernel's kernel](../library/README.md#install):

```sh
apt install clang lld git curl libgcc-13-dev-arm64-cross
cd engine/bloodline
export REKERNEL_KERNEL=$PWD/../trace/.cache/unkernel-observer.wasm
tools/setup.sh ~/bloodline-inputs             # Blood 0.0.22, its source, and musl for arm64
. ~/bloodline-inputs/env.sh
build=$PWD/tools/build-blood.sh
(cd "$BLOOD_SOURCE" && $build bench.everyday.todobackend.main /tmp/todo)
node src/cli.ts examples/todo.ts
```

This builds Blood's own to-do server, which takes 2 to 4 minutes, sends it 21 requests and looks into it:

```text
/bin/todo, process 38 on m: looked at from 1.213132 ms to 7.331932 ms, 3,425,879 instructions
   27.4%  memcpy
    4.7%  memset
    2.3%  bsqlite.lex_at_inner  pkg/bsqlite/sql/lexer.blood
    ...
  1,382 allocations of 950,656 bytes, each of them seen. At most 312,749 bytes held, at 7.004281 ms; 309,005 at the end
      118840 bytes in 27 held  sql.sqlite.open_and_configure_writer_until pkg/sql/sqlite/pool.blood:170
    ...
bloodline-out/index.html shows it on one timeline
```

Open `bloodline-out/index.html` and drag over a part of the timeline to see the functions and the memory of that part. The folder also has files for flame graph tools (`*.folded`), `go tool pprof` (`*.pb`) and ui.perfetto.dev (`trace.json`).

The page gives you a command that makes the same run again and counts every instruction of the part that you chose:

```sh
node src/cli.ts examples/todo.ts --run bloodline-out/run.json --from 5ms --until 5.05ms --cpu 1 --out closer
```

## In code

```ts
import { boot } from "../library/src/node.ts";
import { bloodline, cpu, functions, growth, sites } from "./src/index.ts";

const blood = bloodline({ "/bin/server": { file, names, lines } });      // by its path in the machine
const world = await boot({ machines, watch: { layer: blood.layer } });
await world.run({ for: "10s" });

const line = blood.on(world).attach({ cpu: 1000, heap: true, calls: ["shop.*"] });
await world.run({ for: "1s" });
line.detach();

const run = line.runs[0];                          // one for each start of the program
functions(run, cpu(run));                          // instructions by function
sites(run, growth(run, "10.2s", "10.8s"));         // allocated between the two and still held at the second
run.spans;                                         // each call of shop.*: when, how long, registers, result
```

- `blood.again(world, look, { from, until })` makes the same run in a new world and looks into that one. The first stays as it is, so you can see what happened before you attached.
- `line.memory(run, address, size)` reads the program's memory while the world stands still.
- `run.heap.agrees()` says whether every allocation was seen, by the program's own count. It doesn't say that each got the right block. `run.heap.unplaced()` is the number of blocks that weren't found.

## Names and lines

`blood build` strips a release. [`tools/build-blood.sh`](tools/build-blood.sh) makes three files: the program as `blood build` makes it, `.names` with its symbols, and `.lines`, a `--symbols` build of the same source. Bloodline refuses names whose code isn't the same byte for byte. Lines are found by comparing the two builds function by function, and about 1 in 1,000 is wrong.

The script sets `BLOOD_CPU=generic`, because rekernel's emulator doesn't have the dot product instructions that Blood uses by default on arm64. Blood links with the newest clang in your path, and that one has to find the cross compiler's files. Clang 18 does, clang 20 didn't.

## How it works

rekernel's emulator can call out before each instruction. [`wasm/lens.wat`](wasm/lens.wat) stands there and only reads: its build fails if it contains a single store.

- **Processor:** one instruction in every so many, with its callers from the emulator's list of open calls.
- **Memory:** Blood adds the size of each allocation to a counter of the thread. Each change of that counter is an allocation. Which block it was, and when it is freed, follows from Blood's lists of free blocks. [`src/heap.ts`](src/heap.ts) has the rules, which are those of Blood 0.0.22. With another version they can be wrong without `agrees()` noticing.
- **Calls:** it stops at the start of each function that you name, and where that returns to.

## Limits

- Static arm64 programs for musl only, not ones that rekernel compiled ahead of time. One processor, tested with Blood 0.0.22 on x86-64 Linux in Node.
- Caches, waiting and the kernel's work aren't counted.
- Functions that the compiler put into their callers show in the profile, but their calls can't be followed.
- If you attach late, blocks from before have no origin. `run.heap.before` counts only those of their frees that go straight to the C library.
- Memory of regions (`std.mem.Arena`) isn't seen.
- A child of `fork()` begins with an empty account. A program started with `posix_spawn` shows first as a short run of its parent's.
- Of a stack, the innermost 128 calls are kept.
- Nobody has opened the page in a real browser yet.

A watched to-do server takes 1.2 to 1.6 times as long as an unwatched one, and a program that only computes up to 2.7 times. Counting every instruction is 20 to 65 times slower. [CLAIMS.md](CLAIMS.md) has the measurements, how each was checked, and what wasn't.

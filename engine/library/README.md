# rekernel, as a library

Run arm64 Linux programs, unmodified, in a machine that your code controls. You see what they do as one stream of events: every system call with its data, every packet, disk request and line of output. You decide the seed, the time, the faults. The same seed gives the same run, to the last byte, so you can make a run again, look closer, go back to any moment of it, and try what else could have happened from there.

The machine is [unkernel](https://github.com/pithings/unkernel)'s Linux, compiled to WebAssembly, with [our patches](https://github.com/ivarvong/rekernel/blob/main/kernel/README.md#what-our-patches-do). It runs inside your Node process or a Durable Object, with no root, no hypervisor and no container.

**Status:** version 0.1, not on npm yet. Tested on x86-64 Linux with Node 24. Never run on Cloudflare's network, only in `workerd` on our own computer. [In a browser](#in-a-browser) it is new, and nobody has opened it in one yet.

## Install

You need **Node 24.20 or later**. It isn't on npm yet, so you make the two packages in this folder first. That takes the kernel, which our release has as a file of 11 MB, and TypeScript's compiler with the types of Node:

```sh
../machine/fetch.sh && mkdir -p ../trace/.cache && cp ../machine/.cache/kernel.wasm ../trace/.cache/unkernel-observer.wasm
npm install --no-save typescript@6 @types/node@24
node tools/build.ts              # makes out/rekernel-kernel-7.3.4-1.tgz and out/rekernel-0.1.0.tgz
```

You can also [build the kernel](../../kernel/README.md#the-short-way), in about half an hour on x86-64 Linux: the bytes are the same. If yours has other bytes than the one we test with, the script says so and makes the packages all the same. Recipes, snapshots and digests don't carry over between two kernels.

Copy the two files to where you want to use them:

```sh
npm pkg set type=module          # in a new folder, after npm init -y
npm install ./rekernel-kernel-7.3.4-1.tgz ./rekernel-0.1.0.tgz
```

That is 11 MB on disk and has no other dependencies. Node runs TypeScript files as they are, but it doesn't check them: have `tsc` or your editor do that.

## Look at what a program does

```ts
// look.ts
import { boot, explain } from "rekernel";

const world = await boot({ machines: { m: {} } });
const { output } = await world.exec("m", "echo hello > /tmp/x; sleep 3600; cat /tmp/x", { for: "2h" });
console.log(output);
for (const e of world.events) if (e.type === "call" && e.file === "/tmp/x") console.log(explain(e));
```

```sh
node look.ts
```

```text
hello

    1.352817 ms  m  busybox[39] openat(/tmp/x) = 3
    1.352982 ms  m  busybox[39] dup3(/tmp/x) = 1
    1.353023 ms  m  busybox[39] close(/tmp/x) = 0
    1.353486 ms  m  busybox[39] write(/tmp/x, "hello\n") = 6
3600.001459832 s  m  busybox[39] openat(/tmp/x) = 3
3600.001459970 s  m  busybox[39] close(/tmp/x) = 0
```

The first column is virtual time. The hour of sleep took none of yours. A machine without anything of yours has busybox, so there is a shell to try things in.

## Six things to do with it

| | Start from |
|---|---|
| **Run** a program where there is no Linux | [run.ts](examples/run.ts) runs one from your disk in Node, [browser/](examples/browser/) in a page, [durable-object/](examples/durable-object/worker.ts) in a Worker |
| **Trace** a program that you can't change | [trace.ts](examples/trace.ts): its system calls, and every branch in its own code, with the two values it compared. `gunzip` gives away what a gzip file begins with |
| **Profile** it, the same way each time | [profile.ts](examples/profile.ts): which functions its instructions go to, and a file that flame graph tools open |
| **Limit** what it may ask the kernel for, or lie to it | [rules.ts](examples/rules.ts): no network, a file that isn't there, a disk that lies |
| **Break** it, and make the failure again | [counter.ts](examples/counter.ts) and [look-back.ts](examples/look-back.ts), then [crash.ts](examples/crash.ts) for power cuts, [flaky.ts](examples/flaky.ts) for a test that fails now and then, and [redis.ts](examples/redis.ts) for a whole Docker image. [node-ci/](examples/node-ci/) runs the tests of a Node project, in Node, a Durable Object or a page |
| **Copy** a machine that has already started | [tailwind/](examples/tailwind/) builds each page in a copy of a machine in which Tailwind waits |

They are one machine and one API, so what you trace or break is the program that you run. Each example runs in our tests. Copy one into your own folder to run it, since Node doesn't run TypeScript inside `node_modules`.

## Bring your own program

**Programs must be built for arm64 Linux.** An x86-64 or macOS program is refused with an error that says so. A statically linked one is a file that you add:

```ts
machines: { m: { files: { "/bin/app": readFileSync("app") }, run: "app --port 8080" } }
```

| | |
|---|---|
| Go | `CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -o app .` |
| Go tests | `CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go test -c -o app.test .` |
| Rust | `CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld cargo build --release --target aarch64-unknown-linux-musl`, after `rustup target add aarch64-unknown-linux-musl` |
| C | `zig cc -target aarch64-linux-musl -static -o app app.c` |

A C program that computes a lot can be [compiled ahead of time](https://github.com/ivarvong/rekernel/tree/main/engine/aot) instead: `compiled: { "/bin/app": readFileSync("app.wasm") }`. It needs the source and our compiler, and some things don't work, such as threads. `jq` ran 16 to 32 times as fast.

Anything else, such as Python, or a program with shared libraries, comes with its whole root file system, as a container image:

```sh
docker pull --platform linux/arm64 python:3.13-slim
docker export $(docker create --platform linux/arm64 python:3.13-slim) > root.tar
```

```ts
machines: { m: { root: readFileSync("root.tar"), run: "python3 -c 'print(1)'" } }
```

`docker export` runs nothing, so this works on any computer. The root lives in the machine's memory: one of 100 MB makes a machine of 250 MB. [examples/redis.ts](examples/redis.ts) takes Redis from its image like this and cuts the power of the machine: by default Redis loses writes that it has confirmed, as its documentation says, and with `appendfsync always` it doesn't.

## Find a run that fails

Two programs add to the same counter, ten times each. If one is interrupted between reading and writing, an addition gets lost.

```ts
// counter.ts
import { defineScenario } from "rekernel";

const add = "for i in $(seq 10); do read n < /tmp/count; echo $((n + 1)) > /tmp/count; done";

export default defineScenario({
	machines: { m: { files: { "/add.sh": add }, faults: { interrupt: { every: "1ms", upTo: "5ms" } } } },
	async test(world) {
		const { output } = await world.exec("m", "echo 0 > /tmp/count; sh /add.sh & sh /add.sh & wait; cat /tmp/count");
		if (output !== "20\n") throw new Error(`counted to ${output.trim()} and not to 20`);
	},
});
```

`explore` runs the test once for each seed, on all cores. `interrupt` takes the CPU away about once in a virtual millisecond, for up to 5 ms, at an instruction that the seed picks:

```sh
npx rekernel explore counter.ts --seeds 100
```

```text
failed        seed 30         5.209329 ms  counted to 10 and not to 20
failed        seed 36         3.901297 ms  counted to 10 and not to 20
failed        seed 41         6.756826 ms  counted to 10 and not to 20
failed        seed 53         9.857209 ms  counted to 10 and not to 20
failed        seed 73         7.452727 ms  counted to 10 and not to 20
failed        seed 87         3.947211 ms  counted to 10 and not to 20
failed        seed 97         6.786415 ms  counted to 10 and not to 20

FAILED: 100 runs, 93 passed, 7 failed, 0 inconclusive, in 3.9 s on 4 threads. They share the boot and the setup, the first 189.819 us.
Not shown by any event: /bin/busybox: data moved by sendfile (up to 2 times in a run)
See what happened: npx rekernel show counter.ts 30
```

`show` makes one of those runs again and prints what happened:

```sh
npx rekernel show counter.ts 30 --type read,write,interrupt --file /tmp/count
```

```text
...
    1.722546 ms  m  busybox[41] read(/tmp/count) = 1 "6"
    1.722691 ms  m  busybox[41] read(/tmp/count) = 1 "\n"
    1.730959 ms  m  busybox[41] interrupted for 2.260355 ms
    4.005209 ms  m  busybox[42] read(/tmp/count) = 0
    4.013893 ms  m  busybox[42] write(/tmp/count, "1\n") = 2
...
    4.619004 ms  m  busybox[42] write(/tmp/count, "10\n") = 3
    4.622261 ms  m  busybox[41] write(/tmp/count, "7\n") = 2
...
```

The shell empties the file before it writes the new number. Process 41 loses the CPU just between the two. Process 42 finds an empty file and counts from 1 to 10, and then 41 goes on with 7. That is worse than one lost addition, and not what we had in mind when we wrote the test. You will get these same lines, to the nanosecond.

## Say what must always hold

A test looks at the end of a run. A property looks at every event on the way, so it finds a mistake in runs that end well. This one says that a server flushes a write to its disk before it confirms it. `writes()` keeps track of what is flushed:

```ts
export default defineScenario({
	machines: { server: { files: { "/bin/app": app }, run: "app /data/log", disk: true }, client: { files: { "/load.sh": load }, run: "sh /load.sh" } },
	network: { latency: "200us", jitter: "300us", loss: 0.002 },
	properties: [
		always("a write is flushed before it is confirmed", { log: writes() }, (e, state) => {
			seeWrites(state.log, e);
			// This server takes one write at a time. If yours takes several, look for the one that it confirms: examples/crash.ts does.
			if (e.machine === "server" && sent(e)?.text === "ok\n") return unflushed(state.log, "server", "/data/log").length ? "it said ok too early" : true;
		}),
		sometimes("a power cut finds a write that isn't flushed", { log: writes() }, (e, state) => {
			const open = e.type === "power" && unflushed(state.log, "server", "/data/log").length > 0;
			seeWrites(state.log, e);
			return open;
		}),
	],
	async test(world) {
		await world.waitFor(printed(/^confirmed/, "client"));
		await world.powerCut("server", { at: world.t + world.random(50_000_000) });
		await world.waitFor((e) => e.type === "power");
		await world.waitFor(printed("ready", "server"), { orFail: "the server didn't come back" });
		// and now ask it for everything that it confirmed
	},
});
```

The function answers with a text if the property is broken, `true` if it held, and nothing if the event doesn't matter to it. A run in which an `always` never judged anything is **inconclusive**, and `explore` doesn't count it as a pass. The same goes for a run in which `waitFor` waited in vain, and for runs in which a `sometimes` never happened.

**Aim the faults.** A cut at a random moment rarely hits a window of a millisecond. Wait for an event just before the window that you suspect, such as the rename of a log, and cut within the next few milliseconds. `sometimes` tells whether you hit it, and the report says in how many runs.

[examples/crash.ts](examples/crash.ts) is a whole test of this kind, with a small Go server that has the bug.

## Go back, and try another future

```ts
// look-back.ts
import { explore, replay } from "rekernel";
import counter from "./counter.ts";

const report = await explore(counter, { seeds: 100, maxFailures: 1 });
const run = await replay(report.failed[0]!.recipe!, counter);      // the same run again

for (const seed of [1, 2, 3, 4, 5]) {
	const other = await run.rewind("1.730ms");                       // just before the interruption
	await other.reseed(seed);                                        // the same past, and new luck from here on
	await other.run({ for: "100ms" });
	console.log((await other.exec("m", "cat /tmp/count")).output.trim());
}
```

```sh
node look-back.ts
```

```text
20
20
20
20
20
```

A `recipe` is a few hundred bytes of JSON: keep it with a bug report. `replay()` checks at the end that it got to the same state.

## Start once, go on many times

A snapshot is a moment of a world as data. Any number of worlds can go on from it, here or in another process:

```ts
const ready = await world.snapshot();
await using copy = await ready.branch({ seed: 2 });               // about 25 ms
const bytes = ready.encode();                                     // for a file or a database; loadSnapshot() reads it
```

In a Durable Object this gives every caller a Linux machine that has already started. (With `seed`, the kernel's random numbers are new in each. What a running program has already drawn, and the date, are the same.) [examples/durable-object](examples/durable-object/worker.ts) does that, with snapshots in the object's SQLite. Try it with `npx wrangler dev`. A Worker has 128 MB of memory, which objects in the same process share as far as we know, so give the machine `memory: 48` and don't count on two at a time: to go back, `dispose()` of the world first, and `replay()` its recipe up to the moment you want. A snapshot of an empty machine takes 2.5 MB in the store.

## In a browser

`rekernel` has an entry for browsers, which bundlers find by themselves (tried with Vite 8). Use it in a Web Worker, since a machine that computes holds up its thread. It is the same API without `explore()` and `defineScenario()`, which need Node's threads. [examples/browser](examples/browser/) is a page with a command line that runs each command twice and compares the states:

```
cp -r node_modules/rekernel/examples/browser/* .
node serve.ts                    # then open http://localhost:8080
```

- The page loads 11 MB for the kernel, 4 MB if your server compresses it, and 0.2 MB of JavaScript.
- It needs no special headers: there is no shared memory.
- The browser must be able to pause WebAssembly (JSPI). [By caniuse.com](https://caniuse.com/wf-wasm-jspi) that is Chrome and Edge from 137, Firefox from 153 and Safari from 27.
- **Tested:** the page's worker, loaded over HTTP in Node with Node's own interfaces taken away, ends in the same state as in Node. **Not tested:** a real browser. We had none to try.

## What it costs

On one core of a cloud server (Xeon at 2.1 GHz), with `node tools/measure.ts`:

| | |
|---|---|
| Boot a machine and run a command | 0.07 s, after 0.1 s to start Node and load the kernel |
| Memory of the process | 160 MB with one machine, about 100 more for each other. `explore` needs two to three times that for each of its threads, and begins no more of them than your memory is enough for. With an image of 140 MB, such as that of Redis, a thread takes 2 GB |
| Snapshot of a running Go server | 0.1 s, 22 MB |
| Branch from it | 25 ms |
| Speed of programs | about 100 million instructions a second. A real core does billions, so a virtual second of computing takes about ten of yours. Waiting takes none |
| Watching system calls, network and disk (on by default) | a busy server takes 1.3 times as long |
| A profile of all programs, one sample in 10,000 instructions (`watch.profile`) | 1.3 times as long for the busy server, and 2.2 times for a program that only computes |
| Watching every comparison of a program (`watch.compare`) | 2.7 times as long, or 6 times with `repeats` |
| Runs of the counter above | 29,000 an hour on one core |
| Runs of the crash test, two machines and a power cut | 5,000 an hour on one core |

Virtual time isn't affected by any of that: how closely you watch never changes what happens.

## More

- [REFERENCE.md](REFERENCE.md): everything that the package exports
- [Unmodified Linux and FreeBSD kernels](https://github.com/ivarvong/rekernel/tree/main/engine/library/kernels) with the same library
- [LIMITS.md](LIMITS.md): what it can't do and doesn't see. Read it before you trust a pass
- [STABILITY.md](STABILITY.md): what stays the same between versions

The library is under the MIT licence. The kernel in `rekernel-kernel` is Linux, under GPL-2.0.

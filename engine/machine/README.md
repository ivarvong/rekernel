# The machine

A whole Linux machine that is a function of its image, its seed and its inputs. Give it the same three and you get the same bytes: every instruction, every packet, all of its memory, its disks. You can stop it anywhere, take a snapshot, and continue from there as often as you like, with the same luck or with other luck. Several machines on a simulated network are one such function too.

It is 2,000 lines of TypeScript around one WebAssembly module, [unkernel](https://github.com/pithings/unkernel)'s, with [our patches](../../kernel/README.md#what-our-patches-do). It holds the Linux kernel and an emulator for arm64 programs. Unchanged arm64 binaries run in it. It is meant for finding, repeating and taking apart failures that depend on timing, lost packets and power cuts.

- [First example](#first-example)
- [Two machines, a bad network and a power cut](#two-machines-a-bad-network-and-a-power-cut)
- [Two kernels](#two-kernels)
- [How it works](#how-it-works)
- [The API](#the-api): images, machines, worlds, faults, power cuts, snapshots, telemetry
- [What to know](#what-to-know)
- [Limits](#limits)
- [How determinism bugs hide](#how-determinism-bugs-hide)

Three more pages: [CLAIMS.md](CLAIMS.md) has what was tested, with commands and counts. [AUDIT.md](AUDIT.md) goes through every way in which the host could reach the guest. [KERNEL.md](KERNEL.md) says which kernels there are and how to build one.

## First example

You need Node 24.20 or later, `curl` and `sha256sum`. Node 24.0 to 24.19 work with `node --experimental-wasm-jspi`. Node 22 doesn't work.

```sh
cd engine/machine
./fetch.sh          # downloads the kernel, 11 MB, once, and checks its SHA-256
```

Save this in that folder as `first.ts`:

```ts
import { Machine } from "./src/machine.ts";
import { loadImage } from "./src/node.ts";

// The kernel, with the small busybox system that comes with it: a shell on the console.
const image = loadImage({ cmdline: "console=hvc0 quiet rdinit=/init kw.root=base" });

/** Types a command, waits for the next prompt, and returns what was printed. */
async function sh(m: Machine, command: string): Promise<string> {
	const from = m.console.length;
	m.consoleMark();                          // look for the prompt only in what comes now
	m.input(`${command}\n`);
	await m.run({ console: /# $/ });
	return m.console.slice(from).split("\r\n").slice(1, -1).join(" | ");
}

const m = await Machine.boot({ image, seed: 1 });
await m.run({ console: /# $/ });
console.log(await sh(m, "uname -srm; sleep 3600; date; head -c 8 /dev/urandom | od -An -tx1"));

const snapshot = await m.snapshot();
for (const seed of ["a", "b", "a"]) {
	const branch = await Machine.restore(snapshot, { image, seed });
	console.log(seed, await sh(branch, "head -c 8 /dev/urandom | od -An -tx1"), " memory", branch.digest().mem);
}
```

`node first.ts` takes about a second, the hour of `sleep` included. This is what it prints with the downloaded kernel, and your computer should print the same:

```text
Linux 7.3.4+ aarch64 | Fri Jan 15 09:00:00 UTC 2027 |  c2 bc 1f ab 83 c2 80 f8
a  91 52 96 d7 21 f4 6a 03  memory f1bb1706fd77bb84
b  af ae cc 9d 7a 30 5e 58  memory a7129a9ce83319d1
a  91 52 96 d7 21 f4 6a 03  memory f1bb1706fd77bb84
```

The machine's clock starts at a date in January 2027 because the image says so (`epoch`). Its random bytes come from the seed. The two branches called `a` agree in every byte of memory, and `b` went another way.

## Two machines, a bad network and a power cut

A `World` is a set of machines on one simulated switch. Save this as `two.ts`. It loses one frame in five, and later cuts the power of machine `a`:

```ts
import { loadImage } from "./src/node.ts";
import { World } from "./src/world.ts";

const image = loadImage({ cmdline: "console=hvc0 quiet rdinit=/init kw.root=base", memoryMiB: 64, disks: [{ base: new Uint8Array(0), size: 16 << 20 }] });
const w = await World.boot({
	seed: 1,
	nodes: ["a", "b"].map((name) => ({ name, image })),
	link: { latencyNs: 300_000, jitterNs: 400_000, lossPpm: 200_000 },
});
/** Types a command on one machine, and runs both for `ms` of their time. */
async function type(name: string, command: string, ms = 100): Promise<void> {
	w.nodes.get(name)!.input(`${command}\n`, w.now(name));
	await w.run({ until: w.t + ms * 1e6 });
}

await w.run({ until: 100e6 });
await type("a", "ip addr add 10.0.0.1/24 dev eth0; ip link set eth0 up");
await type("b", "ip addr add 10.0.0.2/24 dev eth0; ip link set eth0 up");
await type("a", "ping -c 5 10.0.0.2 | grep loss", 6000);

const show = "head -c 65536 /dev/wda | tr -d '\\0'";
await type("a", `echo flushed | dd of=/dev/wda conv=fsync 2>/dev/null; echo cached | dd of=/dev/wda seek=100 2>/dev/null; ${show}`);
await w.crash("a");                       // the power goes, and the machine boots again
await w.run({ until: w.t + 100e6 });
await type("a", show);

console.log(w.state.get("a")!.console.replace(/\x1b\[\d*[mn]/g, ""));     // without the escape codes
console.log(w.crashes[0], (await w.digest()).hash);
```

Its output, shortened:

```text
base ~ # ping -c 5 10.0.0.2 | grep loss
5 packets transmitted, 4 packets received, 20% packet loss
base ~ # echo flushed | dd of=/dev/wda conv=fsync ...
flushed
cached
base ~ # unkernel base shell (base-244d9d9a4fba2896): kw.root=base on the kernel command line
base ~ # head -c 65536 /dev/wda | tr -d '\0'
flushed
...
{ name: 'a', at: 6400000000, mode: 'torn', unflushed: 1, bytes: 4096, underWay: 0 } 357df1a85257b0aa
```

The second `dd` didn't ask for a flush, so its write was only in the disk's cache when the power went. Whether it survives is up to the seed: with seed 1 it is lost, with seed 3 it is still there.

Larger examples: [`demo/etcd.ts`](../../demo/etcd.ts) runs a cluster of three etcd nodes on the downloaded kernel. [`bin/mesh.ts`](bin/mesh.ts) and [`bin/apps.ts`](bin/apps.ts) are what the tests run: racing threads, disk, network and faults in the first, and Ubuntu's etcd, Redis and SQLite in the second. Both need [guests that you build](CLAIMS.md#what-has-to-be-built).

## Two kernels

`loadImage()` takes `unkernel-exact.wasm` from `.cache/` if it is there, and else the downloaded `kernel.wasm`. Both stop a program at the very instruction at which an event is due, and both have a just-in-time compiler for guest code (`jit`).

| | Downloaded | Built by you |
|---|---|---|
| File | `kernel.wasm` | `unkernel-exact.wasm` |
| Time to get it | seconds, or half an hour if you build it, too | about 40 minutes, once ([KERNEL.md](KERNEL.md)) |
| Also runs | the [demos](../../demo/), the [library](../library/) and the [trace](../trace/) | |
| A hook before each instruction, for the trace | yes | no |
| What it's for | everything | getting the numbers of [CLAIMS.md](CLAIMS.md) again |

Runs on one can't be compared with runs on the other: the same seed gives different bytes. CLAIMS.md also has [what we ran on the downloaded one](CLAIMS.md#with-the-downloaded-kernel-only).

## How it works

- **What can get in.** A WebAssembly module knows only its own memory and what the functions it imports tell it. [`src/machine.ts`](src/machine.ts) is all of those functions. None looks at a clock, a timer or a source of random numbers.
- **Time.** A machine has its own clock, in nanoseconds, called virtual time here. Each instruction of a program takes 1 ns, and each time the kernel reads its clock takes 50 ns more. When the machine is idle, the clock jumps to the next thing that happens. Other work of the kernel isn't counted.
- **Events.** Finished disk requests, network frames, console input and faults wait in one queue, ordered by virtual time. When one is due, the CPU is stopped at that very instruction and gets an interrupt.
- **Luck.** Everything random is drawn from streams that depend on the seed and on what they are for, so that more traffic on one link doesn't change the luck of another.
- **Several machines.** They run in turns, in windows that are no longer than the shortest latency of a link after the first thing that can happen. A frame sent in a window can't arrive in the same window, so the order in which the machines run can't matter.

## The API

To test software with this, start with the [library](../library/README.md) on top of it. It adds events, properties, commands on a machine, going back, and a runner for many seeds.

`src/` needs nothing but [`../aot/src`](../aot/), for programs compiled ahead of time, and runs in Node and in workerd, Cloudflare's runtime. Only `src/node.ts`, which reads files, is for Node alone. The comments in the source are the full reference.

### Images

`loadImage()` returns an `Image`: everything about a machine that is neither seed nor input. Share one image between as many machines as you like.

| Option | Meaning | Default |
|---|---|---|
| `kernel` | path of a kernel file | the ones in `.cache/`, or in the folder that `DETVM_CACHE` names |
| `initrdExtra` | cpio archives whose files are laid over the kernel's own root | none |
| `cmdline` | the kernel's command line | `console=hvc0 rdinit=/init` |
| `memoryMiB` | memory of the machine | 128 |
| `disks` | `/dev/wda`, `/dev/wdb`, ...: `base` (the bytes, never written to), `size`, `readOnly`, `cacheBytes` | none |
| `epoch` | the date at power-on, in seconds since 1970 | 1,800,000,000 |
| `nsPerInsn`, `nsPerClockRead` | what an instruction and a clock read cost | 1, 50 |

To put files of your own in, make an archive. It can hold programs, or an `/init` that replaces the shell:

```sh
node guest/mkcpio.ts files.cpio opt/hello=path/to/hello:755        # then loadImage({ initrdExtra: ["files.cpio"], ... })
```

Link the program statically: `aarch64-linux-gnu-gcc -static` for C, `CGO_ENABLED=0 GOARCH=arm64` for Go. A program that needs shared libraries needs them in the archive too, with the loader, `lib/ld-linux-aarch64.so.1`. Without them the shell says only `not found`. [`demo/sqlite.ts`](../../demo/sqlite.ts) puts them in.

[`guest/test-init`](guest/test-init) is an example of an `/init` that reads from the kernel's command line what to run.

### Machine

| Call | What it does |
|---|---|
| `Machine.boot({ image, seed, faults, net, telemetry, jit, onConsole })` | a machine that is about to execute its first instruction |
| `run({ until, insns, console, quiet })` | runs to a virtual time in ns, to a count of instructions, until the console matches a pattern, or until nothing happens for that many ns; answers `"time"`, `"insns"`, `"console"`, `"quiescent"` or `"exit"` |
| `input(text, at)`, `receive(frame, at)` | console input, and a frame on `eth0` |
| `jump(ns, at)` | moves the clock ahead at an instruction of your choice, which takes the CPU from the running thread |
| `powerCut(at, mode)`, `reboot(at, mode)` | ends the machine there; the machine that comes back, on what the disks kept |
| `snapshot()`, `Machine.restore(snapshot, { image, seed })` | see [Snapshots](#snapshots) |
| `digest()` | hashes of all memory (`mem`), of the host's side of the devices (`dev`) and of every event so far (`trace`), with the time and the count of instructions |
| `vtime`, `icount`, `console`, `exit`, `trace` | the present time, instructions so far, all output, how the machine ended, the log of events |
| `reseed(seed)` | new luck from here on, without the stop that a snapshot is |
| `onDevice`, `observer` (options of `boot` and `restore`) | hear of each disk request, clock jump and power cut as it happens; watch every instruction or call, with [`engine/trace`](../trace/README.md) |
| `stopSoon()` | from a callback: `run()` returns at the guest's next import call |
| `dispose()` | frees its memory |

Without `at`, a call means the present.

### World

| Call | What it does |
|---|---|
| `World.boot({ seed, nodes, link, links })` | `nodes`: a `name`, an `image` and `faults` for each. `link`: settings for every link. `links`: other settings for some, by `"from>to"` |
| `run({ until, stop })` | runs all machines. It looks at both limits between windows, so it may stop up to one link latency past `until` |
| `partition(["a"], ["b", "c"])`, `heal()` | cuts links, both ways or one way (third argument `true`), and mends them all |
| `crash(name, mode)`, `await crashAt(name, at, mode)` | see [Power cuts](#power-cuts). `crashAt` runs the world up to that time |
| `reseed(seed)` | new luck for every machine and link from here on |
| `snapshot()`, `World.restore(snapshot, { nodes, seed })` | the same for all machines together, with the frames on their way |
| `digest()` | `hash` is of everything |
| `t`, `now(name)`, `nodes`, `state`, `crashes`, `frames` | time all machines have reached, time one of them is at, the machines, their console output and end, the power cuts so far, the count of frames |

Each machine has an `eth0` with the address `02:00:00:00:00:` and its number, starting at 1. The guest gives itself an IP address.

A machine of a world can live somewhere else: `place` decides where. [`workerd/worker.ts`](workerd/worker.ts) gives each a Durable Object, runs them at the same time, and keeps their snapshots in SQLite.

### Faults

All faults are drawn from the seed, and all are off unless you ask for them. Rates are in parts per million.

| Where | Settings |
|---|---|
| `faults.disk` | time of a request (`readNs`, `writeNs`, `flushNs`, `jitterNs`), slow requests (`slowPpm`, `slowNs`), I/O errors (`eioPpm`) |
| `faults.preempt` | about every `everyNs`, the clock jumps by up to `maxNs` at some instruction and the running thread loses the CPU. This is how races between threads come about |
| `link` | `latencyNs`, `jitterNs` (more than the time between frames reorders them), `lossPpm`, `dupPpm`, `delayPpm` with `delayNs`, `corruptPpm` |

The guest leaves checksums and cutting into packets to its network card. So a frame can hold 64 KiB, and a bit flipped by `corruptPpm` reaches the program. Real networks drop nearly all of these: use `lossPpm` for that.

### Power cuts

A disk has a write cache, as real ones do. What a completed flush covers is safe. For each other write that had completed, `mode` decides: `"drop"` loses it, `"keep"` keeps it, and `"torn"`, the default, lets the seed choose between all of it, nothing, and some of its 512-byte sectors. A write that was still under way is lost whole. `whole` names ranges that are never torn, as the superblocks of a file system. The cache holds 64 MiB (`cacheBytes`), and past that the oldest writes become safe unasked.

The machine boots again at once, with its own settings and faults and new luck. A cut takes what was inside: memory, writes under way, frames that hadn't been read. Frames on their way and input still to come arrive as they would have, at the machine that is there then.

`crash()` cuts the power now, between two windows. A machine is often idle then, with nothing to lose. To hunt for lost writes use `crashAt()` with random times from `w.now(name)` on. It cuts in the middle of whatever the machine does at that nanosecond. `w.crashes` says how many unflushed writes each cut found. If it is 0, that cut tested nothing.

### Snapshots

- **What is in one.** All of a machine: memory, disks, clock, queue, random streams, faults. A world's snapshot also holds the settings of its links, its partitions and the frames on their way. The images of disks aren't in it, and a snapshot is refused on another kernel, other files, another command line or other disks: another image, size, cache size or number of them. The memory size and the settings of the clock come from the snapshot, whatever the image says.
- **Branches.** Without a `seed`, a restored machine goes on with the original's luck. With one, everything drawn from here on is new. A branch's luck depends on its own seed, the original's seed and the time of the snapshot.
- **A snapshot is an input.** To take one, every task in the guest is parked. That interrupts waiting system calls once, as SIGSTOP and SIGCONT would. Afterwards you can let the original run on, but a restored machine isn't the same as the original that ran on, because Linux refreshes its random pool when it is restored. To compare two continuations, restore both.
- **When it can't be taken.** If a task doesn't park within 2 s of virtual time, for example because of a disk request that never ends, or because `SIGSTOP` has stopped it, `snapshot()` throws ("did not park") and the machine goes on.
- **As bytes.** [`src/codec.ts`](src/codec.ts) has `encodeSnapshot()`, `decodeSnapshot()`, `encodeWorld()` and `decodeWorld()`. Decoding checks the digest.
- **Versions.** A snapshot has a version, now 4. The number goes up when the format changes, and any other version is refused. There is no conversion. A change to this folder can also change what a seed leads to without changing the format, so keep the commit with a seed that you want to repeat.

### Telemetry

`telemetry: { onRecords }` gives you the kernel's own records: every system call, task switch, exec, page fault, disk request and socket call. With `samplePeriod: n` it adds the program's stack every `n` instructions, and with `dataCap: n` the first `n` bytes of what sockets read and wrote. The layout is in `asm/kwtel.h` of unkernel's kwtel patch. [`bin/diverge.ts`](bin/diverge.ts) reads system calls from it.

Watching doesn't change the run on the built kernel. There are three exceptions:

- A lone `run({ until })` stops a little sooner when the guest is sampled. So give input a time of its own, or stop with `exact: true`.
- A program that rewrites its own code without telling the CPU, which real programs can't rely on, may run the old code for longer or shorter.
- `telemetry: false` turns off what makes events exact. They then wait for the kernel's next look at its clock, so the run is another one.

Sampling and `dataCap` do change `digest()`, though the run is the same: the records are in the guest's memory, and the host's reads of them are counted and are in the trace, as events of kind `tel`. `onRecords` alone doesn't change it. To check it yourself, compare the console, the time, the count of instructions and all other events, as [`test/state.ts`](test/state.ts) does.

### Finding where two runs part

`Trace.diverge(x.trace, y.trace)` gives the number of the first event that differs. `bin/diverge.ts` runs the test cluster twice and prints it, with the system calls just before. Here the 30th disk request of `m0` completes 1 ns late in the second run:

```sh
node bin/diverge.ts b=plant=blk:30@m0          # needs the built guests; 5 seconds
```

## What to know

### Inputs and stops

Where you stop doesn't matter: `run()` to 1 s and then to 2 s is the same as `run()` to 2 s. You can stop, look and hash as often as you like.

`input()`, `receive()`, `jump()`, `schedule()`, `powerCut()` and `snapshot()` do matter. They belong to what must be equal for a replay. Call them only while the machine is stopped, or from one of its callbacks. While it runs they throw, since "now" would depend on when your own code gets its turn. `run({ exact: true })` counts as an input too: it stops at the very nanosecond, and leaves a record in the guest's telemetry.

In a world, a machine can stand some milliseconds ahead of `w.t`, because of a clock jump, and an idle one can stand behind it. Give input a time: `machine.input(text, w.now(name))`.

### When the host fails

If your computer runs out of memory, `run()` rejects with `HostFailure`. It says nothing about the software in the guest: do the run again. A world that has failed stays failed, and so does one in which a callback of yours threw.

How the guest itself ended is in `exit`: `halt`, `panic`, or `trap` if it crashed the WebAssembly module.

### Speed and memory

An interpreter runs the programs, at about 50 million instructions a second. `jit: true` compiles hot code on the built kernel, in Node only. It helps long calculations and doesn't help servers such as etcd, Redis and SQLite ([numbers](CLAIMS.md#speed)). With and without it, events, time, instructions and output are the same. The emulator's own tables in memory differ, so compare `mem` and digests of snapshots only between runs with the same setting.

The log of events takes 56 bytes for each. `trace: false` keeps only its hash.

### With an early Node 24

Node 24.0 to 24.19 need `--experimental-wasm-jspi`, and say so if it is missing. `test/replay.ts` and `test/mutants.ts` start other processes without that flag, so they need 24.20.

## Limits

- **One CPU in each machine.** Two threads never run at the same moment. Bugs that need two cores or weak memory ordering can't show.
- **The CPU's counter register isn't a clock.** `CNTVCT_EL0` counts instructions and stands still while the machine waits. A program that times itself with it, and not with `clock_gettime`, sees sleeps that take no time.
- **arm64 Linux programs**, on this one kernel, version 7.3.4. No graphics, sound, USB or vsock: the kernel has the drivers and finds no device.
- **Kernel time is a rough guess.** Only instructions of programs and clock reads are counted, so timings inside the machine aren't those of real hardware.
- **A guest can hang your process.** A guest that overwrites its own kernel can loop in there without ever calling the host. `run()` then never returns, and nothing in the same thread can stop it. Run guests that you don't trust in a worker or a process that you can end.
- **Tried on x86-64 only**, and with V8 only. Nothing has run on Cloudflare's network. See [what isn't proven](CLAIMS.md#not-proven).

## How determinism bugs hide

Running something twice and comparing is the obvious test. This code or its tests had each of the following faults at some time, and passed that test all the same. They are fixed, and [`test/mutants.ts`](test/mutants.ts) puts several of them back to see whether the tests notice.

- **Stopping left a trace.** When the caller stopped a machine during an idle wait, the host wrote the distance to the next event into the kernel's memory once more than in a run without a stop. Eight bytes differed. What finds this: chop a run into random pieces and compare it with the run in one go (`test/stops.ts`).
- **Watching changed the run.** Reading the clock moves time without executing an instruction. The host didn't take that into account when it chose where to stop the CPU next, so an event came up to 3 microseconds late, by how long ago the CPU had last stopped. A sampled guest stops more often, so its events came earlier. The same fault had a second home, at the ends of a world's windows. What finds this: sample at two very different rates, and compare all three runs.
- **A regular expression remembered.** A `RegExp` with the `g` flag keeps the position of its last match. Two machines that waited for the same pattern object affected each other.
- **A copy that wasn't one.** `slice()` copies a `Uint8Array`, but on Node's `Buffer` it gives a view of the same bytes. A caller that used its buffer again changed a frame that was already on its way.
- **The test had nothing to lose.** The power cut in our own test always came when no write was unflushed. Torn writes were "tested" and never happened. The test now counts what was at stake, and fails if it was nothing.
- **Two broken runs agree.** Two guests that crash at the same place are equal in every byte. Every comparison must also ask whether the runs reached their end.
- **The alarm was wrong.** A digest contained the text of a JavaScript error, with its file paths. Equal runs in two folders looked different.

In nearly all of these cases, both runs shared the fault. So change something that must not matter (the order of the machines, the compiler, the stops, the sampling), and check now and then that the comparison can still fail.

## License

MIT. The kernel is another matter: Linux is GPL-2.0, and unkernel is GPL-2.0-or-later. See [THIRD-PARTY.md](../../THIRD-PARTY.md).

# Reference

What `rekernel` exports, and how it behaves. The types in the package have every field, in the editor: `World`, `Event`, `EventOf<"call">`, `Report` and so on. Times are virtual: nanoseconds as a number, or a text such as `"250us"`, `"5ms"`, `"2h"`.

- [boot and the machines](#boot) · [running](#running) · [events](#events) · [profiles](#profiles) · [changing conditions](#changing-conditions) · [rules for system calls](#rules-for-system-calls) · [moments](#moments) · [properties](#properties) · [scenarios and explore](#scenarios) · [the command](#the-command) · [errors](#errors) · [Durable Objects](#durable-objects)

## boot

`boot(options): Promise<World>` makes one or more machines on one clock. Nothing has run yet when it returns.

```ts
const world = await boot({
	seed: 7,
	machines: {
		server: { files: { "/bin/app": bytes }, run: "app /data", disk: true },
		client: { run: "sh /load.sh", files: { "/load.sh": "..." } },
	},
	network: { latency: "200us", loss: 0.01 },
	properties: [always(...), sometimes(...)],      // see Properties
	watch: { data: 1000 },
});
```

This page is about rekernel's own kernel, a patched Linux. In Node you can also run unmodified Linux and FreeBSD: `kernel: await loadKernel("path/to/folder")`, or `REKERNEL_KERNEL`. [How to make the folders](https://github.com/ivarvong/rekernel/tree/main/engine/library/kernels). `kernel.lacks` lists what such a kernel doesn't support, and asking for it throws `Unsupported`. `kernel.differs` lists what works in another way.

| `machines.<name>` | |
|---|---|
| `files` | by absolute path: bytes, or a string with **the text of the file** (not its name). Executable, unless you write `{ data, mode }` |
| `compiled` | programs compiled ahead of time, by absolute path: what `rk-cc` made ([engine/aot](https://github.com/ivarvong/rekernel/tree/main/engine/aot)) as bytes, or what `rekernel prepare` made as a `WebAssembly.Module`, or `{ program, memory }` with the most memory it may have, in MiB, apart from the machine's (`memory` is optional, 1024) |
| `root` | a whole arm64 root file system as an uncompressed tar archive, from `docker export`. Without it: busybox and your files |
| `run` | a shell command to start at boot, and again after a power cut. What it prints becomes `output` events |
| `env` | environment variables, for `run` and `exec` |
| `disk` | `true`: an empty ext4 file system of 1 GiB at `/data`. Or the bytes of an ext4 image, or `{ length, id, read(offset, into) }`, which is asked for them as they are needed (`Paged`; `id` is a hash of them that you vouch for: it stands for the disk in the world's identity, and what `read` gives isn't checked against it). With `scratch: { put(block), get(key, into), drop(key) }` in it, the blocks of 4096 bytes that the machine writes go there, and not into memory (`Scratch`; it changes no run and no digest). Only this survives a power cut |
| `jit` | `true`: compile hot code of the programs. Loops take about half as long, and a start no less. Not in Workers. Digests are equal only between runs with the same setting |
| `memory` | in MiB. Default 96, or more if the files need it. All files are in memory |
| `faults` | see below |
| `rules` | what its programs may ask the kernel for, and what they are told instead: [below](#rules-for-system-calls) |
| `kernel` | the kernel of this machine, if it isn't that of the others |

A setting that doesn't exist is an error. So is one that can't do anything: the network of a single machine, or faults of a disk that isn't there.

The name of a machine is its host name. The others reach it by that name. There is no other network, and no way out to yours.

| `faults` | |
|---|---|
| `interrupt: { every, upTo }` | about every `every` of virtual time, also while the machine only waits, whoever has the CPU loses it for up to `upTo` (default `"8ms"`), at an instruction that the seed picks. This is how races between threads or processes show. A stretch that takes the time L is hit with a chance of about L divided by `every`: for a race of 2 us, `"100us"` finds it in 2 of 100 passes. If a program is interrupted too often, it gets nowhere |
| `disk: { read, write, flush, jitter, error, slow }` | how long requests take (defaults 60 us, 40 us and 400 us, and up to 20 us more); `error`: the probability that one fails with EIO; `slow: { chance, upTo }` |

| `network` | probabilities are from 0 to 1, for each frame |
|---|---|
| `latency`, `jitter` | one way: `"200us"` and 0 by default. Jitter reorders frames |
| `loss`, `duplicate`, `corrupt` | `corrupt` flips a bit that no checksum catches, so the program gets it. Real networks drop nearly all such frames: use `loss` for that |
| `slow: { chance, upTo }` | now and then one takes longer |
| `links` | other settings for some links: `{ "client>server": { loss: 0.2 } }` |

| `watch` | what to report. It never changes a run |
|---|---|
| `calls` | system calls. Default `true` |
| `data` | at most so many bytes of each buffer. Default 4096 |
| `programs` | only calls and samples of these programs, by absolute path. Links are followed: events have the path that `/usr/bin/redis-server` leads to. For the commands of a machine without a `root` it is `/bin/busybox` |
| `compare` | programs of which to report every decision, with both values that it compared. Slow. Only of the program's own file, so link statically to see `memcmp` and its like. The same place with the same values is reported once in a world, whichever process it was: set `repeats: true` if you look at one process |
| `repeats` | the same comparison with the same values again, too |
| `profile` | look where the programs are once in every so many instructions of a machine, for `world.profile()`. 10,000 is a good start. Off by default |
| `layer` | something of yours between each machine and what watches it, closer to the programs than events are: [Bloodline](../bloodline/README.md) uses it. It may only read, and it depends on the kernel's insides. Not together with `profile`. Type `Layer` |
| `keep` | how many of the newest events stay in `world.events`. Default 100,000. `world.dropped` counts the others |

`defineWorld(spec)` answers with its argument. It gives a spec in a file of its own its type.

## Running

**`world.run({ for | until, stop, signal })`** lets the machines run. A limit is required, because a machine can wait for ever. It answers why it stopped: `{ why: "time" }`, `{ why: "event", event }` when `stop(event)` said so, `{ why: "violation", violation }` when a property broke, `{ why: "ended" }` when all machines have ended. Where you stop never changes what happens. **All limits are in virtual time**, and a second of computing takes about ten of yours. `signal` is for giving up by your computer's clock: with `AbortSignal.timeout(30_000)`, `run` rejects with a `TimeoutError`, and the world can go on. The world stands at `until`, or later: in a stretch in which programs only compute, at its end.

**`world.waitFor(what, { for, orFail })`** runs until an event that the test needs, and answers with it. `what` is a function, or `printed("ready")`. It sees only what happens from now on. If it doesn't come within `for` (default 10 s), it throws `NotReached`, which makes the run inconclusive. If that would be the software's fault, give `orFail: "the server didn't come back"`, and the run fails.

**`world.exec(machine, command, { for })`** runs a shell command and answers `{ code, output }`, with standard output and errors together. It waits until the machine is up. Default limit 60 s, which is virtual: an endless loop takes ten minutes of yours to reach it, so give a `signal` too if the command isn't yours. The output is taken for UTF-8. It throws `ExecFailed` if the command doesn't end in time: for its output so far, let it write to a file, and read that with another `exec`. A command has at most 2,900 bytes: put longer scripts into `files`. Each command starts a shell of its own. A world does one thing at a time: await each call before the next. For several commands at once, use `&` and `wait` in one.

`world.t` is the virtual time: every machine has got there, and some can be a little ahead. `world.seed` is the seed it was given last, by `boot`, `branch` or `reseed`: in `test`, that of the run. `world.random(n)` draws a whole number below `n` (at most 2 ** 53) from the seed, for a test that makes choices of its own. `await world.dispose()`, or `await using world = ...`, frees the memory.

## Events

`world.events` has the newest, oldest first. A branch, and so each run of `explore`, starts with none: what happened in `setup` isn't there. `world.on(type, f)` calls `f` for each from now on (`"all"` for all types), and answers with a function that ends that. `explain(event)` is an event as a line of text. Every event has `t` and `machine`, and:

| `type` | |
|---|---|
| `call` | a system call that has ended. `name`, `program` (the file: `/usr/bin/redis-server` can show as `redis-check-rdb`, if it is a link to that), `pid`, `tid`, `began`, `args` (the registers, as bigints: `e.args[0] === 3n`), `ret` (a number, negative for an error, and missing for a call that never returns, such as `exit_group`), `error` (`"ENOENT"`), `file` (of its first descriptor or path, by the name it was opened with, even if it was renamed since) and `files` (for `accept` and `socket` also the new one), `paths`, `given` and `got` (the bytes that went in and out), `address` (`"10.0.0.1:8080"`, of a connect, bind, accept, sendto or recvfrom), `cut` (bytes that are missing there), `noData` (it moved data that isn't here), `rule` (the kernel never saw the call: this rule answered) |
| `start`, `exit` | a program: `program`, `pid`, `parent` (the process that started it), `argv`, `env`; `code`, `signal`. If a signal ended it, `code` is 128 + signal |
| `output` | a line that `run` printed, or anything else on the console: `text`. What has no newline at its end waits for one. What a command of `exec` prints is in its answer, and not here, also if it goes on in the background |
| `disk` | a request, when it is submitted and when it is done: `state`, `op`, `offset`, `bytes`, `data`, `error`, `inCache` (writes in the disk's own cache, which a power cut could lose from now on) |
| `frame` | a frame leaves: `to`, `arrives` (at the network card: a machine that is interrupted or stopped then sees it later), `fate` (`ok`, `lost`, `cut`), `copies`, `corrupt`, `bytes` |
| `interrupt` | from `faults.interrupt`: `ns`, and `program`, `pid`, `tid` of the thread that ran last |
| `power` | a power cut: `mode`, `inCache`, `underWay`. These count requests to the disk. What the kernel still held in memory is lost too, and isn't in them: use `writes()` |
| `end` | the machine has ended: `kind` (`halt`, `panic`, ...), `message` |
| `compare` | a decision of a program, from `watch.compare`: `program`, `pid`, `tid`, `file`, `offset` (in the file, not the address in memory: `readelf -lW` shows how they relate), `a`, `b`, `taken`. All comparisons between two other events have the time at which that stretch began. The same one with the same values is reported once, unless `watch.repeats` |

Events come in the order of their times, over all machines. `JSON.stringify` refuses the bigints in `args`: give it a function that turns them into texts.

Helpers: `text(bytes)`; `printed(line or RegExp, machine?)`; `sent(event)` and `received(event)`, which answer `{ socket, text }` if the event is a call that wrote to or read from a socket; `ns("5ms")` and `show(5e6)`.

`writes()`, `seeWrites(state, event)`, `unflushed(state, machine, file)` and `written(state, machine, file)` follow which writes to a file are safe from a power cut. They know `fsync`, `fdatasync`, `O_SYNC`, `O_DSYNC`, group commits and flushes that failed. Only files under `/data` can be safe: all others are in the machine's memory. After a rename, nothing in the file counts as flushed until the directory is. They don't see writes through shared mappings, `sendfile` or `io_uring`, hard links, nor whether the directory of a *new* file was flushed.

## Profiles

With `watch: { profile: 10_000 }`, **`world.profile()`** answers `{ every, samples }`: which functions the programs were in, at one instruction of every 10,000. A sample has `machine`, `program`, `count` and `stack`, the outermost function first, each with `file`, `offset` (in the file, of the call or of the instruction that ran) and `name`, if the file says it. **`folded(profile)`** is the same as text, one line for each stack (`app;main;parse;read_int 412`), which flamegraph.pl, inferno and [speedscope.app](https://www.speedscope.app) open.

- **It counts instructions of programs, and not time.** What the kernel does for them isn't in it, nor waiting, nor that some instructions take a real computer longer than others.
- It changes nothing in a run, so the same seed gives the same profile, and `replay(recipe, spec, { watch: { profile: 1000 } })` profiles a run that has already failed. Which instruction of a stretch is looked at follows from a fixed formula, so a loop can't hide between two samples.
- A profile is of what happened in this world since it was made. That of a branch starts empty, which is how to profile one part of a run: take a snapshot, branch, run. A world from `rewind()` has all of the run up to there.
- Names come from the symbol table of the program and its libraries, and for Go from the table that also a stripped program has. Without either, a function shows as its file in brackets, `[busybox]`. Names of C++ and Rust are as they are in the file: `c++filt` and `rustfilt` make them readable.
- Callers need no frame pointers and no debug information. Functions that the compiler has put into others don't show. Deeper than 128 calls (512 in Go), some are left out, and `[left out]` stands there. The child of a `fork()` shows below the calls that led to it, and so does that of a `vfork()` until it starts another program or its parent is killed. If it makes a child with `fork()` itself, that one shows without the calls before the `vfork()`. What Go's runtime does on a stack of its own, such as growing the heap or a stack, or collecting garbage, hangs below `runtime.mstart`, `runtime.mcall` or `runtime.morestack` and not below the function that needed it. C code in a Go program (cgo) shows without its callers. For other programs that switch stacks by themselves, with coroutines say, the callers can be wrong. So they can in a function that has caught a `longjmp()` or an exception and then makes its stack larger, with `alloca()` say: the calls that are over can come back.

## Changing conditions

| | |
|---|---|
| `world.powerCut(machine, { at, mode })` | now, or at a time to come. To go on without it, or to move it, `rewind()` to the moment at which you called this (keep `world.t`). Memory is lost, and the machine boots again. `mode` says what becomes of writes that weren't flushed: `"torn"` (default: each survives, is lost or is torn, by the seed), `"drop"` or `"keep"` |
| `world.partition(a, b, { oneWay })`, `world.heal()` | cut the network between machines or groups, and mend it |
| `world.reseed(seed)` | new luck from here on: interruptions, network, disk, `random()`. `/dev/urandom` keeps its state (on [unmodified kernels](https://github.com/ivarvong/rekernel/tree/main/engine/library/kernels) it is new, too). What programs have drawn before stays as well |

## Rules for system calls

A rule says which calls it is about, and what the program is told instead. It is looked at outside of the machine, before the kernel sees the call. The program and its kernel stay as they are.

```ts
rules: [
	{ program: "/bin/app", children: true, call: CALLS.network, error: "EPERM" },   // no network, for the app and all that it starts
	{ file: "/etc/app.conf", error: "ENOENT" },                                     // that file doesn't exist, whichever call asks
	{ name: "bad disk", call: CALLS.sync, file: "/data/**", chance: 0.01, error: "EIO" },
	{ call: "clock_gettime", args: [0], data: new Uint8Array(16) },                 // it is 1970
]
```

The first rule whose conditions all hold decides. A call that no rule is about goes to the kernel.

| Condition | |
|---|---|
| `program`, `children` | the program's path, as in `watch.programs`. With `children: true` also all that it starts, whatever it turns into. Without `program`: all programs. A script is an error here: the program is the one after its `#!` |
| `call` | names, such as `"openat"`, or `"call_123"`. All that arm64 Linux 7.3 has are known. `CALLS` has groups: `network`, `sync`, `exec`, `fork` and `around`, which are ways to do things without the usual calls. `io_submit` can flush too, so refuse `CALLS.around` when you test a bad disk |
| `file` | the name that a program uses for a file, or opened it with: absolute, with `.` and `..` resolved, **links not followed**. `*` stands for a part of a name, `**` for any path. If a call has two files, one is enough. An `allow` needs all to fit |
| `address` | an IPv4 address that the call names: `"10.0.0.1:80"`, `"10.0.0.1:*"`, `"*:53"`, or `"*"` for whatever address there is |
| `args` | by position, `[, 2]` is about the second: a number, or `{ mask, is, not, from, to }`. Flags usually have more bits than you think of, so use `mask`. A number of 32 bits is compared with the lower half too, as the kernel does |
| `skip`, `times`, `chance` | let the first so many pass, answer only so many, or with this probability, by the seed. A call that a rule lets pass this way goes on to the next rule |

| Answer | |
|---|---|
| `allow: true` | to the kernel, whatever the later rules say. With a last rule that has no conditions, `{ error: "EPERM" }`, that makes a list of what is allowed |
| `error: "EIO"` | it fails |
| `returns: 0` | it returns this, and nothing has happened: `{ call: CALLS.sync, returns: 0 }` is a disk that lies. `unflushed()` still counts the writes |
| `data` | a text or bytes for the call's buffer, and their length as the result. For calls that answer in one buffer: `read`, `recvfrom`, `getrandom`, `clock_gettime`, `uname` and others. A structure is filled up with zeros, and left alone if the program gave no address for it. `read` gives the same again each time: add `times: 1`, and a second rule with `returns: 0` for the end of the file. Programs also read with `readv`, `mmap` and `sendfile` |
| `end: 77` | the process ends with this exit code. No handler runs, what it hasn't written yet is lost, and its children go on |

`exit`, `exit_group`, `rt_sigreturn` and `restart_syscall` can't have a rule, so that a program can always end and come back from a signal.

- An event that a rule answered has its name in `rule`. **`world.rules(machine)`** says how often each held when no rule before it had decided (`seen`), and how often it decided (`applied`). One that was never applied has tested nothing.
- **`world.setRules(machine, rules)`** and `branch({ rules: { server: [...] } })` replace the rules from there on, and the counts start anew. A call that already waits isn't ended. The machine must have been booted with `rules`, if only with an empty list. That changes nothing in a run.
- Rules and their counts are a part of the world: of `digest()`, snapshots and recipes. Runs without rules are what they were.
- **This isn't a sandbox.** [What a rule doesn't catch](LIMITS.md) is a list of its own.

## Moments

| | |
|---|---|
| `world.rewind(t, { watch })` | a new world that stands where this one stood at `t`, or shortly before, never after: a program can only be stopped where it asks the kernel for something. In a stretch of pure computing that can be milliseconds. `world.t` says where it is. This one stays. It is made by running again, from the last snapshot before `t` or from the start. What you did to the world at `t` or later hasn't happened there |
| `world.snapshot()` | a `Snapshot`: this moment as data. `snapshot.branch({ seed, network, faults, watch })` is a world that goes on from it, and without options it does exactly what the original does, watched in the same way. `rules` are those of [above](#rules-for-system-calls). If the original didn't watch calls and the branch does, the names of files that were open already are missing, `world.unseen` says so, and `rewind()` finds them |
| `world.branch(options)` | the same in one call. `network` and a machine's `faults` and `rules` take the place of all that was there: what you leave out has its default. For many branches of one moment, take one snapshot. `into`: a world of the same machines that you are done with. It ends, and the branch takes its memory, where there is no room for two. In a Durable Object, give it only a world that the same object ran: `workerd` keeps one that another object ends |
| `snapshot.parts()`, `loadSnapshot({ head, memory }, spec)` | the same with the machines' memories apart, each as `{ length, id, read }`. For a store that can't have all of it in memory beside the machine, such as a Durable Object |
| `world.disk(machine)` | the disk as it stands, as `{ length, id, read }`: to make an image of it. Good until the world goes on |
| `snapshot.encode()`, `loadSnapshot(bytes, spec)` | as bytes, for a file or a database. The files of the machines aren't in them, so `spec` must have the same machines, written the same way: the same files and variables in the same order. Properties keep their state by name; a new one starts with its own |
| `world.recipe()`, `replay(recipe, spec, { until, watch })` | a run as a few hundred bytes of JSON, and the same run again. `recipe.kernel` names the system and the kernel, such as `linux 11001508:1905884e450a327b`. It throws `Mismatch` if it gets to another moment or another state than the recipe says. With an earlier `until` it can only check the steps up to there |
| `world.digest()` | a hash of everything. Equal digests, equal worlds |

**A snapshot isn't free of effects.** To take it, every program is stopped for a moment, as `SIGSTOP` would. Waiting calls are interrupted once, and another thread may be the next to run. Take it where programs wait, not inside the race that you study. A program that waits for a slow disk can't be stopped, nor one that waits in `vfork()` for its child, nor one that `SIGSTOP` has stopped: then it throws `SnapshotRefused`, which says that the process "did not park", after up to two virtual seconds in which that machine went on. That is part of the run too, and a replay does the same. To try other futures of an exact instant, use `rewind()` and `reseed()`.

## Properties

`always(name, state, check)` must hold in every run, `sometimes(name, state, check)` must happen in at least one run of `explore`. `check(event, state)` sees every event in the order of time and may change `state`, which must be plain data: objects, arrays, texts, numbers, bigints, booleans and `Uint8Array`. Each branch gets a copy, and what is one object in two places stays one. A property that throws fails the run, even if the test catches the error.

- `always`: answer with a text if it is broken, `true` if you judged this event and it held, nothing if it doesn't matter. Every other answer is an error, `false` and a promise too. `world.judged` counts.
- `sometimes`: answer `true` when it has happened, and `false` or nothing until then. Use it to show that a test tested something: that a power cut found unflushed writes, say.

`world.waiting` lists the system calls that haven't ended: which thread waits for what, and since when. A deadlock shows there and in no event. `rekernel show` prints them after a run that didn't pass.

`world.violations` has what is broken, `world.found` which `sometimes` happened. `world.unseen` counts data that no event shows, and `world.due` lists the power cuts that are still to come. State that a property keeps outside of its state, in a variable of the file, is shared between runs and isn't in a snapshot.

## Scenarios

`defineScenario({ ...spec, setup, test })` is a spec with `test(world)`, done for every seed, and `setup(world)`, done once. If something is wrong, they throw an error. What they answer isn't looked at, but `false` or an `Error` counts as a mistake.

The run is judged by the world that `test` is given. If `test` makes branches of its own and a property breaks in one, that alone doesn't fail the run: look at the branch's `violations`, and throw.

`explore(scenario, { seeds, workers, maxFailures, tolerate, stallMs, onRun })` runs it. A test that keeps the clock of the world moving is never stopped, however long it takes: bound its loops by `world.t`. Give it the module whose default export is the scenario, as a URL or a path from the current directory, and it uses all cores, or as many as the memory is enough for by its own estimate; `workers` sets the number. A scenario itself runs on one. `seeds` is a count, `"5-20,31"` or an array. A scenario without properties passes if `test` doesn't throw. What a scenario prints goes to the error output. `onRun` hears each run as it ends, `onProgress` tells about once a second how far it is. Each run is a branch of one snapshot, taken after `setup`. So **all runs share the boot and the setup**, and a mistake there gets one chance to show, not one for each seed.

A run is `passed`, `failed` (a property broke, or the test threw) or `inconclusive` (`waitFor` waited in vain, a property judged nothing, the test ended before a power cut that it asked for or before a call that it forgot to await, it waited for something while the world stood still for `stallMs` (default 60,000, of your time), a `signal` ended it, or your computer failed). The report has `result`, `why` in words, `happened` (in how many runs each `sometimes` did), `runs`, `passed`, `failed` and `inconclusive` (each with `seed`, `message`, `property`, `t`, `recipe`), `never` and `unseen`. The result is `passed` only if every run passed, but for `tolerate` inconclusive ones, and every `sometimes` happened.

## The command

`npx rekernel explore <file> [--seeds 100] [--max-failures 1] [--json]` and `npx rekernel show <file> <seed>`. `npx rekernel prepare <program> <out.wasm>` makes a program that was compiled ahead of time ready for a Worker. `npx rekernel --help` has the rest. `show` runs the file as it is now, with the environment variables of now. It ends with 0 for passed, 1 for failed, 2 for inconclusive, and 3 if there was a mistake in the command or the file, or your computer failed.

## Errors

| | |
|---|---|
| `ExecFailed` | the command ran out of time, or its machine lost power or has ended |
| `NotReached` | `waitFor` waited in vain |
| `Violated` | a property broke while `waitFor` waited |
| `Mismatch` | a recipe or snapshot of other machines, bytes that aren't a snapshot, another kernel or another version, or a replay that ended elsewhere |
| `SnapshotRefused` | a program that can't be stopped now, or a machine that has ended. The world can go on |
| `Unsupported` | the kernel can't do what a setting asks for. `setting`, `reason` and `kernel` say what. Thrown before anything runs |
| `HostFailure` | your computer failed, for lack of memory for example. It says nothing about the software |

## Durable Objects

An `AbortSignal.timeout()` that hasn't fired keeps an object in memory: use an `AbortController` with a timer that you clear.

`rekernel` works in a Worker with the same names, without `explore` and `defineScenario`. The kernel comes in as a WebAssembly module of the Worker, 4 MB compressed. `SnapshotStore` from `rekernel/cloudflare` keeps snapshots in an object's SQLite: `new SnapshotStore(ctx.storage.sql)`, then `put(name, snapshot)`, `get(name)`, `delete(name)`, `names()`.

`loadKernel(file)` compiles a kernel that you built yourself; give it as `kernel` in the spec, or its path in the environment variable `REKERNEL_KERNEL`. Profiles read callers at fixed places in the memory of the kernel that `kernel/build.sh` makes. With another configuration they can be wrong or left out, and nothing says so: run `test/profile.test.ts` with it. In a browser `file` is an address. `RUN` is the number that [STABILITY.md](STABILITY.md) explains.

# Run a Node project's tests, and run a flaky one again

This takes a Node project, puts it into a Linux machine with an unmodified arm64 Node 24, and runs its test files: in Node, in a Durable Object, or in a browser tab. Every file gets its own copy of a machine in which Node has already started.

The point of it: **a run that failed can be made again, exactly.** The same file and seed give the same run on any of the three, to the last byte of the machine's memory. So you can look at a flaky test's failure as often as you like, and see what it did.

## Try it

You need Node 24.20 or later, and the two `rekernel` packages. In an empty folder:

```sh
npm init -y && npm pkg set type=module
npm install ./rekernel-kernel-7.3.4-1.tgz ./rekernel-0.1.0.tgz
cp -r node_modules/rekernel/examples/node-ci . && cd node-ci
node image.ts                 # makes dist/: downloads 28 MB once, then takes about 15 seconds
node ci.ts
```

```text
passed  test/duration.test.js  112 ms
passed  test/settings.test.js  137 ms
passed  test/types.test.ts  161 ms

3 runs, 3 passed, 0 failed, in 2.9 s on 3 threads. ms are virtual time.
```

That was the small project in [project/](project/). One of its tests is flaky, as many are: it sleeps for 15 ms and hopes that a file is saved by then. To find out, give it bad luck. With a seed, the machine stands still now and then for up to 10 ms, as a busy computer does, and random numbers are others:

```sh
node ci.ts --seeds 40 test/settings.test.js
```

```text
FAILED  test/settings.test.js  seed 4  291 ms
    ✔ keeps what was saved (30.383118ms)
    ✖ saves by itself after a change (44.033666ms)
...
    again: node ci.ts --replay test/settings.test.js --seed 4 --expect c7c61ef60120bd63
```

It takes about half a minute, and only failures are shown. Run that last line to have the failure again. With `--trace /tmp/settings` it also shows every system call on a file whose path has that in it. The first column is the time since the machine started, and the number is the thread:

```text
...
  1.175433281 s  ci  node[86] openat(/tmp/settings-FIngGh/settings.json.new) = 21
...
  1.175964729 s  ci  node[88] write(/tmp/settings-FIngGh/settings.json.new, "{"theme":"dark"}") = 16
  1.175965395 s  ci  node[88] openat(/tmp/settings-FIngGh/settings.json) = 22
...
  1.176089693 s  ci  node[87] renameat(/tmp/settings-FIngGh/settings.json.new, /tmp/settings-FIngGh/settings.json) = 0
  1.176090325 s  ci  node[87] read(/tmp/settings-FIngGh/settings.json) = 17 "{"theme":"light"}"
...
```

The test opened the old settings 124 millionths of a second before the new ones took their place. `--expect` compares the digest of the whole machine, and says so if it is another run. Watching doesn't change it. A digest belongs to one `dist/`: other code, packages or options give another.

Outside the machine, on the same computer, this test failed in 0 of 100 runs while nothing else ran, and in 12 of 100 while other work did.

## Your own project

```sh
node image.ts ../my-project      # again after each change of your code
node ci.ts                       # exits with 1 if a test fails
```

- **Packages** come from npm on your computer, for arm64 Linux with musl, by `npm ci`. It checks each against the sha512 in your `package-lock.json`, so there has to be one. The machine has no network.
- **Install scripts don't run**, not even `prepare`. `image.ts` names the packages that have one. A package with a native part works if it ships a binary for `linux-arm64-musl`, and not if it compiles one when it is installed.
- **Node** comes from Alpine Linux, whose build is a third of the size of nodejs.org's. [node.lock.json](node.lock.json) has the SHA-256 of all 20 packages. Alpine keeps only the newest build, so when one is gone, `node image.ts --update` takes the new ones and writes that file again. For another Node, give `--root` an arm64 root as a tar archive, such as `docker export` makes. The build of nodejs.org works too, in the same 64 MiB.
- **Test files** are those named `*.test.js`, `*.spec.ts` and the like. They run with `node:test`, each in a process of its own, which starts as a copy: Node's modules and its TypeScript stripper are loaded, and your code isn't.
- **Memory:** 64 MiB, and 512 MiB of swap on the disk. A test that needs 217 MB in plain Node passes with that, in 28 s, and without swap it was stuck: not done after 25 minutes. `--memory 512` is faster where there is room, and `--swap` sets the other. V8 may want `--flags=--max-old-space-size=300` for a large heap.

- **The date** is January 15, 2027 in every run.

The same project and lock files give the same `dist/`, and so the same digests, on another computer too.

## In a Durable Object

For tests that run on request, with no server of yours. (`node image.ts` first, if `dist/` holds another project by now.)

```sh
npx wrangler dev
curl localhost:8787/
curl 'localhost:8787/?file=test/settings.test.js&seeds=20'
```

[worker.ts](worker.ts) copies `dist/` into the SQLite of four objects once. From then on the disk is read from there, 64 KiB at a time, so Node's 48 MB never have to be in memory at once. What the machine writes, its swap above all, goes back there, in rows of 128 KiB. The answer says how many rows a run wrote, since written rows are what a Durable Object's storage charges for: 19 to 98 for the files of this project, and 1,197 for the test that needs 217 MB. If a test fails, the answer has the status 500. Give the seed and digest of a failure to `node ci.ts --replay`, and you have the same run on your own computer.

`npx wrangler deploy` should work and **nobody has tried it**. It needs a paid plan, for a limit of five minutes of CPU for each request.

## In a browser

```sh
npm install --no-save esbuild && node page.ts
```

To show somebody a failure that they can make themselves, with nothing to install. Open `node-ci.html`: one file of 83 MB with everything in it, which needs no server. It wants Chrome or Edge 137, or another browser that can pause WebAssembly (JSPI). **It hasn't run in a real browser yet.** An iPhone opened an earlier version and stayed at its first line. Its worker runs in our tests with only what browsers have, and ends in the same states as Node.

The page lists its steps (downloading, compiling Linux, unpacking the machine, each run) with how far each is. If nothing happens for 30 seconds it says which step that was, because a worker that a phone ends for want of memory says nothing. If the browser ends the whole page, the next visit names the step where the last one stopped. The parts of `dist/` stay packed until the machine asks for a piece.

The file and `dist/` hold Linux, BusyBox and Node with its libraries. Before you hand them to others, or deploy the Worker where others can fetch them, read `THIRD-PARTY.md` at the top of the repository: some of the licences ask for the source to go along.

## What it costs, and what it can't do

On one computer (Xeon at 2.1 GHz, x86-64), with the project above:

| | Plain Node | Here |
|---|---|---|
| One test file | 0.06 to 0.1 s | 1.8 to 2.2 s |
| All three | 0.17 s | 2.9 s on 3 cores |
| One file in a Durable Object of local `workerd` | | 2.6 s |
| Starting Node in the machine | | 9 s, once, in `image.ts` |
| A long loop and some JSON | 0.36 s | 16 s, or 8 s with `node image.ts --jit`, which Workers can't do |

So this is 17 to 45 times slower than Node itself. It suits tests that mostly wait, and hunting for flaky ones, and not a build.


- **Races between CPU cores don't show.** The machine has one. We first planted a race between two file operations that failed in 2 or 3 of 100 runs outside. In the machine it never did, in 100 seeds. Pauses find tests that count on time, and threads that lose the CPU at a bad moment.
- **Tests that measure real time** pass or fail by virtual time: an instruction takes a nanosecond, and waiting takes none of yours.
- **A Durable Object has 128 MB,** and objects can share it. The machine takes 67 of them. Of the rest of our objects and buffers up to 32 are in use, and up to 62 are there if nobody collects the garbage in time, which `workerd` on your computer has no reason to: it has no such limit, so this is a count and not a test.
- **Swap is slow.** A test that uses much more than 64 MiB all the time waits for it all the time.
- **No network, no Docker, no second service** in this example. A second machine for a database is possible with the library, and isn't shown here.

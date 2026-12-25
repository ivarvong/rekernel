# Run a Node project's tests in rekernel

This runs the test files of a Node project in a small Linux machine, with an unmodified arm64 Node 24. It works in Node, in a Durable Object and, so far only in tests, in a browser's worker. Each test file gets its own copy of a machine in which Node has already started.

A failed run can be made again exactly. The same file and seed give the same run in all three places, down to the last byte of the machine's memory. That helps with flaky tests.

## Try it

You need Node 24.20 or later and the two `rekernel` packages. In an empty folder:

```sh
npm init -y && npm pkg set type=module
npm install ./rekernel-kernel-7.3.4-1.tgz ./rekernel-0.1.0.tgz
cp -r node_modules/rekernel/examples/node-ci . && cd node-ci
node image.ts                 # makes dist/, and downloads 28 MB the first time
node ci.ts
```

```text
passed  test/duration.test.js  115 ms
passed  test/settings.test.js  133 ms
passed  test/types.test.ts  163 ms

3 runs, 3 passed, 0 failed, in 2.6 s on 3 threads. ms are virtual time.
```

These are the tests of the small project in [project/](project/). One of them is flaky: it sleeps for 15 ms and hopes that a file is saved by then. Run it with 40 seeds to find out. With a seed, the machine stops now and then for up to 10 ms, as a busy computer does, and random numbers differ.

```sh
node ci.ts --seeds 40 test/settings.test.js
```

```text
FAILED  test/settings.test.js  seed 3  303 ms
    ✔ keeps what was saved (34.220004ms)
    ✖ saves by itself after a change (53.266363ms)
...
    again: node ci.ts --replay test/settings.test.js --seed 3 --expect c5663c172314e17a
```

10 of the 40 fail. The last line runs that failure again. Add `--trace /tmp/settings` to see the system calls on files with that in their path:

```text
...
  1.153951711 s  ci  node[87] openat(/tmp/settings-GioaAh/settings.json) = 22
...
  1.154125996 s  ci  node[87] read(/tmp/settings-GioaAh/settings.json) = 17 "{"theme":"light"}"
  1.154156636 s  ci  node[88] renameat(/tmp/settings-GioaAh/settings.json.new, /tmp/settings-GioaAh/settings.json) = 0
...
```

The test read the old file 31 millionths of a second before the new one took its place. Tracing doesn't change the run.

`--expect` compares a digest of the whole machine and tells you if this is another run. A digest belongs to one `dist/`. Other code, packages or options give other digests.

## Your own project

```sh
node image.ts ../my-project      # again after each change of your code
node ci.ts                       # exits with 1 if a test fails
```

- Everything in the project's folder goes into `dist/`, except `node_modules`, `.git` and files that often hold secrets: `.env*`, `.dev.vars*`, `.npmrc`, `.yarnrc.yml` and `.netrc`. Links that lead out of the folder stay out too. `image.ts` names what it left out. `--keep .env.test` puts one back. It can't know other secrets, and values that you give with `--env` go in too, so look before you hand `dist/` to anyone.
- Packages are installed by `npm ci` on your computer, for arm64 Linux with musl. You need a `package-lock.json`. Install scripts don't run, and `image.ts` names the packages that have one.
- Node comes from Alpine Linux. [node.lock.json](node.lock.json) has the SHA-256 of each package. Alpine keeps only the newest build, so when a download fails, run `node image.ts --update`. `--root` takes another arm64 root as a tar archive.
- Test files are `*.test.js`, `*.spec.ts` and the like, and run with `node:test`. They are imported, so `import.meta.main` is false and `require.main` isn't the test. A file passes if Node ends with 0, as with `node file`. An error in an `after` hook outside of `describe` is printed but doesn't count there, though `node --test` counts it.
- A file fails after 600 s of its own time, also if it only sleeps. An endless loop is given up after 600 s of your time. Change that with `--clock`.
- The machine has 64 MiB of memory and 512 MiB of swap. A test that needs 217 MB in plain Node takes about 20 s. Change them with `--memory` and `--swap`.
- The date is January 15, 2027 in every run.

## In a Durable Object

```sh
npx wrangler dev
curl localhost:8787/
curl 'localhost:8787/?file=test/settings.test.js&seeds=20'
```

[worker.ts](worker.ts) keeps `dist/` in the SQLite of four objects and reads from it what the machine asks for. What the machine writes goes there too, its swap included. Written rows cost money on Cloudflare, so the answer counts them: about 20 to 100 for each file of this project, and 1,194 for the test that needs 217 MB.

It hasn't run on Cloudflare. An object there has 128 MB. The machine takes 67, our own objects up to 43 and the compiled kernel about 13, so up to 123 are in use, for a moment while four objects run tests that swap. With small tests it is up to 108. That is after garbage collection. When nothing was collected, our objects reached 80 to 106 MB, and then it is too much. Local `workerd` has no limit, so we don't know if Cloudflare would stop the object.

## In a browser

```sh
npm install --no-save esbuild && node page.ts
```

This makes `node-ci.html`, one file of 84 MB that needs no server. It needs a browser with JSPI, such as Chrome 137. It hasn't run in a real browser yet: an iPhone stopped at the first step of an earlier version. The page shows each step and names the one that stops.

`dist/` and the page contain Linux, BusyBox, Node and its libraries. Read [THIRD-PARTY.md](https://github.com/ivarvong/rekernel/blob/main/THIRD-PARTY.md) before you give them to others. Some of the licenses ask for the source to go along.

## Limits

- Slow. A test file takes about 2 s, and 0.1 s in plain Node. A long loop with some JSON took 16 s, and 0.36 s in plain Node. `node image.ts --jit` halves that, but not in a Worker.
- One CPU per machine, so races between cores don't show.
- No network, and no second service such as a database.
- Tests that measure time measure virtual time.

# Run a Node project's tests in rekernel

This runs a Node project's test files in small Linux machines, with an unmodified arm64 Node 24. Each file gets its own copy of a machine in which Node has already started.

The same file and seed give the same run, down to the last byte of memory. So you can make a flaky failure again.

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

These are the tests of the small project in [project/](project/). One of them is flaky: it sleeps for 15 ms and hopes that a file is saved by then. A seed makes the machine stop now and then for up to 10 ms, as a busy computer does. Try 40 of them:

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

The test read the old file 31 millionths of a second before the new one took its place.

`--expect` tells you if this is another run. It is a digest of the whole machine, and it changes with your code, packages and options.

## Your own project

```sh
node image.ts ../my-project      # again after each change of your code
node ci.ts                       # exits with 1 if a test fails
```

- You need a `package-lock.json`. Packages are installed by `npm ci`, for arm64 Linux with musl, and their install scripts don't run.
- Your project goes into `dist/`, without `node_modules`, `.git` and files that often hold secrets, such as `.env*` and `.npmrc`. `image.ts` names what it left out, and `--keep .env.test` puts one back. It can't know other secrets, and values from `--env` go in too. Look before you hand `dist/` to anyone.
- Test files are `*.test.js`, `*.spec.ts` and the like, for `node:test`. They are imported, so `import.meta.main` is false and `require.main` isn't the test. A file passes if Node ends with 0. An error in an `after` hook outside of `describe` is printed but doesn't count, though `node --test` counts it.
- A file fails after 600 s of its own time, and an endless loop after 600 s of yours. Change that with `--clock`.
- The machine has 64 MiB of memory and 512 MiB of swap. Change them with `--memory` and `--swap`.
- The date is January 15, 2027 in every run.
- Node comes from Alpine Linux, which keeps only the newest build. When a download fails, run `node image.ts --update`. `--root` takes another arm64 root as a tar archive.

## In a Durable Object

```sh
npx wrangler dev
curl localhost:8787/
curl 'localhost:8787/?file=test/settings.test.js&seeds=20'
```

This gives the same runs in local `workerd`. It hasn't run on Cloudflare, and it may not fit there: an object has 128 MB, and this one uses up to 123 MB just after a garbage collection, and more before one. Local `workerd` has no such limit.

[worker.ts](worker.ts) keeps `dist/` and what the machine writes in the SQLite of four objects. Cloudflare charges for written rows, so the answer counts them: about 20 to 100 for each file of this project, and 1,194 for a test that needs 217 MB.

## In a browser

```sh
npm install --no-save esbuild && node page.ts
```

This makes `node-ci.html`, one file of 84 MB that needs no server. It needs a browser with JSPI, such as Chrome 137. It passes in tests of a browser's worker, but it hasn't run in a real browser yet.

`dist/` and the page contain Linux, BusyBox, Node and its libraries. Read [THIRD-PARTY.md](https://github.com/ivarvong/rekernel/blob/main/THIRD-PARTY.md) before you give them to others. Some of the licenses ask for the source to go along.

## Limits

- Slow. A test file takes about 2 s, and 0.1 s in plain Node. A long loop with some JSON took 16 s, and 0.36 s in plain Node. `node image.ts --jit` halves that, but not in a Worker. A test that needs 217 MB takes about 20 s.
- One CPU per machine, so races between cores don't show.
- No network, and no second service such as a database.
- Tests that measure time measure virtual time.

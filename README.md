# rekernel

rekernel runs Linux, FreeBSD and illumos in WebAssembly. Runs are deterministic: the same seed gives the same bytes.

It is inspired by [unkernel](https://github.com/pithings/unkernel), which compiles a patched Linux to WebAssembly. There are two parts:

- [`engine/library`](engine/library/README.md) runs arm64 Linux programs on unkernel's kernel, from TypeScript. We added tracing, profiling, fault injection and AOT compilation for C.
- [`engine/multi-os`](engine/multi-os/README.md) is an arm64 computer written in Rust. It boots unmodified Linux and FreeBSD kernels, and [Richard Lowe's arm64 port](engine/multi-os/illumos/README.md) of illumos. It is newer, and you run it with scripts. The library also runs [Linux and FreeBSD on it](engine/library/kernels/README.md).

[`engine/pc`](engine/pc/README.md) is a third, separate thing: a small PC that boots DOS and writes down every call that a program makes.

## Try it

You need Node 24.

```sh
git clone https://github.com/ivarvong/rekernel && cd rekernel
node demo/sqlite.ts
```

This runs Ubuntu's `sqlite3` and interrupts it at random moments. In 5 of 10 runs, [a real SQLite bug](https://www.sqlite.org/wal.html) corrupts the database. SQLite fixed the bug in March 2026. Run the same seed again and you get the same corruption:

```text
  seed 1   state b633c9468b975732  1000 rows confirmed. Afterwards: database disk image is malformed (11)
  ...
Seed 1 again, in a new process:
  seed 1   state b633c9468b975732  1000 rows confirmed. Afterwards: database disk image is malformed (11)
  The same state.
```

[How the demo works](demo/README.md#sqlite).

## Use it

```ts
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { boot } from "rekernel";

const root = gunzipSync(readFileSync("ubuntu.tar.gz"));
const world = await boot({ machines: { ubuntu: { root } } });
const { output } = await world.exec("ubuntu", "uname -srm");
```

It isn't on npm yet. [Install it from this repository](engine/library/README.md#install), then read [the guide](docs/guide.md).

## Limits

- arm64 programs only, one CPU per machine, no outside network.
- Slow. gzip takes about 20 times as long as native, and Perl loops 50 to 160 times.
- Tested on x86-64 Linux only, in Node and local `workerd`. Not in browsers, on Macs or on Cloudflare.
- Not a security sandbox.

[All limits](engine/library/LIMITS.md).

## Built on it

- [Run a Node project's tests](engine/library/examples/node-ci/README.md), and make flaky failures again
- [Run Tailwind](engine/library/examples/tailwind/README.md): start it once, then build each page in a copy of the machine
- [A control panel](engine/panel/README.md): one web page that runs Linux, breaks it and goes back
- [Rules for system calls](engine/library/REFERENCE.md#rules-for-system-calls): refuse them, or answer them yourself. [For unmodified kernels](engine/multi-os/filter/README.md) too
- [Bloodline](engine/bloodline/README.md) looks into running [Blood](https://github.com/anomalyco/blood) programs

## More

- [Build everything from source](kernel/README.md)
- [How it works, and what was tested](docs/runtime.md)
- [How it was built](docs/how-it-was-built.md)
- [Related projects](docs/related.md)

## License

MIT, except where a file says otherwise. The kernel is GPL-2.0. See [THIRD-PARTY.md](THIRD-PARTY.md).

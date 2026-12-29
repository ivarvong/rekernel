# Run Tailwind in rekernel

This builds CSS with an unmodified Tailwind CSS 4.3.5, in a small arm64 Linux machine with Node 24.

Tailwind takes about 11 s to start here, more than half of it V8 compiling JavaScript. So it starts once, on an empty page. Then every page gets its own copy of the waiting machine, and is built in about 1 s.

## Try it

You need Node 24.20 or later and the two `rekernel` packages. In an empty folder:

```sh
npm init -y && npm pkg set type=module
npm install ./rekernel-kernel-7.3.4-1.tgz ./rekernel-0.1.0.tgz
cp -r node_modules/rekernel/examples . && cd examples/tailwind
node build.ts --compare       # downloads about 40 MB the first time
```

```text
Tailwind has started, in 10.91 s
home.css  9242 characters in 0.95 s, and the same CSS from plain Node in 0.16 s
tickets.css  11056 characters in 1.10 s, and the same CSS from plain Node in 0.16 s
tides.css  5951 characters in 0.80 s, and the same CSS from plain Node in 0.16 s
```

`--compare` builds each page with your own Node too, and compares the two files. Leave it out to only build. The CSS is in `out/`.

For your own pages, run `node build.ts a.html b.html`. Your theme goes into [app/input.css](app/input.css).

## Limits

- Slow. Plain Node builds a page in 0.16 s, with its start. That is on the same computer, a cloud machine with four cores.
- The machine has 1 GB of memory.
- It hasn't been tried on Workers.
- Tailwind sees one page at a time, and no files beside it.

Node comes from Alpine Linux, with the versions and checksums of [the Node example](../node-ci/README.md). Tailwind comes from npm, with those of `app/package-lock.json`.

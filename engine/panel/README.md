# The control panel

One web page that runs Linux. You watch a real program, cut the power or lose packets with a click, and go back to any moment. It runs in the browser tab, without a server.

It is tested in Node, with a stand-in for the page. Nobody has looked at it in a real browser yet.

| Run | What you can see |
|---|---|
| SQLite | With `synchronous=NORMAL`, a power cut loses confirmed orders. With `FULL` it doesn't, unless the disk fails too. |
| Valkey | `appendfsync everysec` loses confirmed writes. `always` doesn't. |
| Two programs, one counter | Interruptions make additions disappear. `flock` stops that. |
| A retry that counts twice | The network loses an answer, the shop sends the order again, and `INCR` counts it twice. `SADD` doesn't. |
| A shell | Whatever you type. |

SQLite and Valkey behave as their manuals say.

## Build it

```sh
npm install --no-save esbuild@0.28 jsdom@26    # in one command: a second one removes the first package
node tools/programs.ts out/programs [FOLDER]   # SQLite and Valkey, from Alpine's packages. Needs clang and lld
node tools/build.ts out out/programs           # needs the kernel: ../trace/KERNEL.md, or its path in REKERNEL_KERNEL
```

This makes the same page twice:

- `out/page/`, a folder for any static server: `python3 -m http.server -d out/page`
- `out/rekernel-panel.html`, one file of 13.6 MB that opens from a disk

The browser needs JSPI, which lets WebAssembly wait: Chrome or Edge 137, Firefox 153, Safari 27, or later.

Alpine deletes a package when a newer one comes out. Keep yours in `FOLDER`. `tools/programs.ts` checks their sums.

## Test it

```sh
PROGRAMS=out/programs node --import ./test/hooks.ts --test test/session.test.ts   # the machine's side
OUT=out node --test test/page.test.ts                                             # the built page
```

Each takes about a minute.

## How it works

| File | What it does |
|---|---|
| `src/session.ts` | Runs one world of the [library](../library) at a pace that people can follow. It only takes and sends messages. |
| `src/worker.ts` | Puts the session into a Web Worker. |
| `src/history.ts` | Reads what was done to a run from its recipe: power cuts, faults, keys. |
| `src/telemetry.ts` | Turns the library's events into what the page shows. |
| `src/scenarios.ts` | The five runs, and how their output is judged. |
| `src/controls.ts` | The sliders. A new one is a line here and a field of `Conditions`. |
| `src/protocol.ts` | The messages. |
| `src/page.ts` and the rest | The page. |

The library needed no change:

- **Terminal:** `guest/pty.c`, a program of 2 KB in the machine, runs a shell on a pseudo-terminal. The page reads the screen from that program's system calls, and types with `exec()`, about 10 virtual ms for each key.
- **Sliders:** a new setting is a `branch()` with other faults, and the run goes on there.
- **Going back:** the world runs again from its start, up to that moment. Before each fault the page takes a hash of all memory and disks, and compares it when you go back there.
- **Lost data:** the programs print the number of each order that they confirm, and after a power cut the numbers that are still there. The page compares the two lists.

## Sharing a run

*Share* gives a short text: the run, its options and its recipe. It has a few hundred characters, and about 35 more for each key typed one by one. Behind the page's address, as `#run-...`, it opens the run.

A shared text can come from anyone, so the page only accepts steps that it makes itself. It opens only in the same version of the page.

## In a Durable Object

The session could run in one, with a WebSocket in place of the Worker's messages. We haven't tried it. An object has 128 MB. In Node, the SQLite run takes 57 MB outside the JavaScript heap, and 116 MB just after a slider moves, when there are two machines for a moment. That is too close.

## Limits

- Going back takes about as long as the run did at full speed.
- "Up to real time" is slower than that when a program computes.
- A long run at full speed uses more and more memory.
- "Not flushed" doesn't show files made by `cp` or `cat`, or new folders.
- When disk requests fail, the machine may not start again after a power cut. The page says so, and you can go back.
- A profile shows `[sqlite3]` without function names, because Alpine strips them. It counts the page's own typing as BusyBox. In a shared run it begins at the last change of a slider.
- `vi` and `top` don't work in the shell.
- [What the library can't do](../library/LIMITS.md).

## Licences

The page's own code is MIT. The built page carries Linux, BusyBox, SQLite, Valkey, OpenSSL and musl, and `tools/build.ts` puts their notices into it. Linux and BusyBox are GPL-2.0: whoever hands the page on has to offer the kernel's source as well. It is `rekernel-kernel-7.3.4-1-source.tar.zst` in release v0.1.0, so the page can't go out before that release is public.

Alpine's `sqlite3` wants `readline`, which is GPL-3.0. The page has a small stand-in of ours instead, `guest/readline.c`.

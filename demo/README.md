# The demos

Two demos, and a test that tries to break them. They need Node 24 or later and nothing else: no install, no compiler, no container. Every download is checked against a SHA-256. They should run on Linux and macOS; so far we have run them on x86-64 Linux only.

| | | downloads | takes |
|---|---|---|---|
| `node demo/sqlite.ts` | a race in SQLite that loses confirmed rows, the same run again, and the same runs with the fix | 15 MB | 35 s |
| `node demo/etcd.ts` | three machines run etcd, one loses power, and the same run again | 21 MB | 15 s |
| `node demo/hosts.ts` | one of them 17 times, 15 of them in changed surroundings | | 1 min |

The two share 14 MB of the downloads. If anything prints other states than this page, we want to know: please open an issue with your processor and `node --version`.

## SQLite

```text
  seed 1   state b633c9468b975732  1000 rows confirmed. Afterwards: database disk image is malformed (11)
  seed 2   state 81fef53624933e99  1000 rows confirmed. Afterwards: database disk image is malformed (11)
  seed 3   state fccd8c883e175851  1000 rows confirmed. Afterwards: 1000 rows, integrity check: ok
  seed 4   state 957d631ae273f26b  1000 rows confirmed. Afterwards: 1000 rows, integrity check: ok
  seed 5   state 2b728689e9851656  1000 rows confirmed. Afterwards: database disk image is malformed (11)
  seed 6   state a75a6631eb3902a9  1000 rows confirmed. Afterwards: database disk image is malformed (11)
  seed 7   state 736c8deab77b50c4  1000 rows confirmed. Afterwards: 1000 rows, integrity check: ok
  seed 8   state 851ffb8bd5b45df0  1000 rows confirmed. Afterwards: 1000 rows, integrity check: ok
  seed 9   state 0c7965a7f4687d52  1000 rows confirmed. Afterwards: database disk image is malformed (11)
  seed 10  state 673152efbed2d10d  1000 rows confirmed. Afterwards: 1000 rows, integrity check: ok
  5 of 10 runs ended with a damaged database

Seed 1 again, in a new process:
  seed 1   state b633c9468b975732  1000 rows confirmed. Afterwards: database disk image is malformed (11)
  The same state.

The same source with a switch at the race. Each seed runs twice, without and with the check that fixed the bug:
  seed 1   race at 0.169100 s   without the check: damaged   with it: ok
  seed 2   race at 0.147133 s   without the check: damaged   with it: ok
  seed 3   race at 0.181895 s   without the check: damaged   with it: ok
  seed 4   no race            without the check: ok        with it: ok
  seed 5   no race            without the check: ok        with it: ok
  seed 6   race at 0.156234 s   without the check: ok        with it: ok
  seed 7   race at 0.152907 s   without the check: damaged   with it: ok
  seed 8   no race            without the check: ok        with it: ok
  seed 9   race at 0.171042 s   without the check: damaged   with it: ok
  seed 10  race at 0.142485 s   without the check: damaged   with it: ok
  7 of 10 seeds reach the race. Damaged without the check: 6, of which 0 without the race. Damaged with it: 0
  In every pair the two runs are at the same nanosecond and the same count of instructions when they reach the race
```

The demo compares both lists with this page and says whether they are the same.

**What runs.** One machine with one CPU, and in it the `sqlite3` shell and library of Ubuntu 24.04 for arm64, version 3.45.1-1ubuntu2, taken from Ubuntu's packages and not changed. [`sqlite.sh`](sqlite.sh) is the whole workload: one shell inserts 1,000 rows, each in its own transaction, and a second shell runs `pragma wal_checkpoint` 2,000 times. SQLite has its default settings, with the database in WAL mode in a RAM disk. The machine boots, prepares the database and is captured. Every run goes on from that snapshot.

**Interruptions.** Whoever has the CPU keeps it for 150 microseconds on average. Then nobody has it for up to 100 microseconds, 50 on average. A program runs for 75% of the time. The seed picks the moments, and the machine's random numbers.

**What goes wrong.** SQLite's documentation [explains it](https://www.sqlite.org/wal.html), in section 11. In short: a checkpoint copies new pages from the log to the database, and then the log is used again from its start. If a second checkpoint has just read how long the log was, and meanwhile the other process commits and restarts the log, then the second checkpoint goes on with the old length. Say that was 20 pages: it now records that the first 20 pages of the *new* log have been copied. They haven't been. Later checkpoints skip them, and rows that SQLite had confirmed are gone. Most often SQLite then calls the database malformed. Rarely, only the rows are missing, and `integrity_check` says `ok`: that happens in none of seeds 1 to 100, but `node demo/sqlite.ts run from=279 to=279` ends with 999 rows.

### Is it this bug?

[`control/`](control/) has SQLite 3.45.1 built from source with [one change](control/stale.patch). At the point where the fixed version notices that the log was restarted, it prints a line. Then it goes on as 3.45.1 does, or stops as 3.51.3 does, depending on an environment variable. Each seed runs both ways.

| `node demo/sqlite.ts control to=100` | reach the race | damaged | damaged without reaching it |
|---|---|---|---|
| goes on | 66 of 100 | 49 | 0 |
| stops | 66 of 100 | 0 | 0 |

In each pair the race comes at the same nanosecond, or in neither run, at the same count of instructions. The demo checks that, and says so. So the two runs differ in nothing but what SQLite does at that point. Before each series, the machine reports the SHA-256 of the library that a running shell has loaded, and the demo stops if it is another one than it means to test.

### How often?

With Ubuntu's library, and 95% intervals (Clopper-Pearson):

| Interrupted every | for at most | a program runs | damaged | | |
|---|---|---|---|---|---|
| 150 µs | 100 µs | 75% of the time | 41 of 100 | 31 to 51% | `node demo/sqlite.ts run to=100` |
| 1 ms | 100 µs | 95% | 10 of 100 | 5 to 18% | `... every=1000` |
| 5 ms | 100 µs | 99% | 5 of 100 | 2 to 11% | `... every=5000` |
| 150 µs | 5 ms | 6% | 41 of 100 | 31 to 51% | `... max=5000` |

- **These runs share a snapshot**, so they aren't independent samples of anything wider. With ten different boots up to the snapshot (`boot=1` to `boot=10`, ten seeds each), it was 56 of 100, and between 4 and 8 for each.
- **Without interruptions**, 50 seeds of the control never reach the race (`control calm to=50`). The two shells then take turns in nearly the same way every time.
- **On an ext4 disk** instead of a RAM disk, 30 seeds never reach it (`control disk to=30`). There SQLite waits for the disk at each commit.
- **Without the machine**, [`sqlite.sh`](sqlite.sh) damaged 4 of 6,000 databases, 0.02 to 0.17%, on a cloud computer with Ubuntu 24.04, x86-64, in a RAM disk, with its SQLite as of December 23, 2026 (3.45.1-1ubuntu2.12). 3.45.1-1ubuntu2.13, which has the fix, was in `noble-proposed` that day. It was `sh demo/sqlite.sh 3000`, twice at the same time. Another, busier computer damaged 11 of 6,000. The rate depends on the computer and on what else it does.
- **Other ways are quicker if you only want to see the bug.** [Phil Eaton's program](https://theconsensus.dev/p/2026/08/23/another-look-at-sqlite-wal-reset.html), about 100 lines of C, makes the race window longer with a large database and loses data within seconds, without a simulator. [Antithesis](https://antithesis.com/blog/2026/wal-reset-bug/) reached it in about 15 minutes with a workload of writes and checkpoints.

### What this doesn't show

- That the runtime finds unknown bugs. This one was known, the workload was written for it, and the settings were chosen among a few because they reach it often.
- That the machine is right in everything else. The control says that this damage comes from SQLite, not that the emulator has no fault.
- How often the bug happens in practice. SQLite's developers call it unlikely in common use. Tailscale counted [19 damaged databases in six months](https://www.tailscale.com/blog/sqlite-wal-reset-bug).

## A cluster

```sh
node demo/etcd.ts
```

```text
Seed 1:
  2.420967 s  n1 is elected leader
  2.700000 s  n2 loses power. The cluster has confirmed 16 writes
  2.715994 s  n2 is back. The last entry in its raft log: none, the log is empty
  3.023653 s  n2: panic: tocommit(24) is out of range [lastIndex(0)]. Was the raft log corrupted, truncated, or lost?
  3.500000 s  end: 197,642,881 instructions since the last boots, 848 network frames
  state a7f9afddd0cb52c068ecbbd448314274987704b1f3da9fbf87d32c41df40303a

Seed 1 again, in a new process:
  2.420967 s  n1 is elected leader
  2.700000 s  n2 loses power. The cluster has confirmed 16 writes
  2.715994 s  n2 is back. The last entry in its raft log: none, the log is empty
  3.023653 s  n2: panic: tocommit(24) is out of range [lastIndex(0)]. Was the raft log corrupted, truncated, or lost?
  3.500000 s  end: 197,642,881 instructions since the last boots, 848 network frames
  state a7f9afddd0cb52c068ecbbd448314274987704b1f3da9fbf87d32c41df40303a
  The same to the last byte.

Seed 1 with fsync, as etcd runs by default:
  2.321405 s  n3 is elected leader
  2.700000 s  n2 loses power. The cluster has confirmed 21 writes
  2.716880 s  n2 is back. The last entry in its raft log: 29
  3.500281 s  end: 277,315,206 instructions since the last boots, 1412 network frames, all three alive
  state 4e5ffc83ac5f2b4e65fbf15e35a6ffabd8912f762d749f333a4719f0d2d463d6
```

- **The panic comes from an option.** etcd is Ubuntu's own arm64 binary, unchanged. It runs with `--unsafe-no-fsync`, an option whose help text reads "Disables fsync, unsafe, will cause data loss." So n2 confirms entries that are only in its page cache, forgets them when the power goes, and the leader then refers to an entry that n2 no longer has. The same would happen on real hardware. The disk isn't to blame: it never got those writes, and it keeps everything that it was asked to flush. The third run is the control: with `fsync` on, n2 comes back with its log.
- **The seed decides everything that isn't in the machines:** how long each network frame and disk request takes, which frames are lost, where a thread is interrupted, and every random number. Another seed is another run, and not every run fails. Of seeds 1 to 60, 32 end in this panic. In 10 of the others, the power went before the cluster had confirmed anything.
- **`state` is a SHA-256** of all the memory of the three machines, of their disks, clocks, queues and random streams, and of everything they printed.
- **Times are the machines' own.** An instruction takes one nanosecond, and waiting takes no time at all: the first two seconds, when etcd is mostly asleep, go by in a moment. One run takes about five seconds.


```sh
node demo/etcd.ts run seed=1 verbose          # everything the three machines print
node demo/etcd.ts run seed=4                  # another run, which also panics, with other numbers
node demo/etcd.ts run seed=1 cut=2700.001     # the power goes 1 microsecond later
```

## Try to break it

```sh
node demo/hosts.ts            # SQLite, seeds 1 to 3
node demo/hosts.ts etcd       # the cluster
```

This starts 17 processes, two as they are and 15 in changed surroundings, and compares the states: V8's baseline compiler alone and its optimizing one alone, no AVX, garbage collection all the time, a small stack, clocks and random numbers that lie, every core busy, the process frozen again and again. All 17 gave the states above, for both demos. It ends with a run that has to differ: once, a machine that asks for the time gets an answer that is 1 ns off, and the state is another.

`NODES=/path/to/another/node node demo/hosts.ts` adds other versions of Node. We ran 24.0.0, 24.18.0, 24.24.0 and 26.15.1 with SQLite, and 24.0.0, 24.16.0, 24.24.0 and 26.15.1 with the cluster. **All of it was on x86-64 Linux.** We haven't run it on a Mac or on an ARM processor yet.

**Node's arm64 build under an emulator** gives the same states: SQLite's seeds 1 to 10, the control's, and the cluster's seed 1. That exercises V8's code generator for ARM, on QEMU 8.2's idea of an ARM processor and on an x86-64 computer. It says nothing about real ARM hardware. On Ubuntu 24.04, from this folder:

```sh
apt-get install qemu-user libc6-arm64-cross libstdc++6-arm64-cross
curl -fsSL https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-arm64.tar.xz | tar xJ -C /tmp
qemu-aarch64 -L /usr/aarch64-linux-gnu /tmp/node-v24.24.0-linux-arm64/bin/node sqlite.ts run to=10        # about 3 minutes
```

## What is here

[`common.ts`](common.ts) has the downloads and their checksums. [`sqlite-init`](sqlite-init) and [`etcd-init`](etcd-init) are the first programs that Linux starts, and all that the machines run besides SQLite, its script and etcd. [`control/`](control/) has the changed SQLite, the change, and [the script that builds it](control/build.sh) to the same bytes. The machine itself is [`engine/machine`](../engine/machine/). `empty-ext4.img.br` is an empty ext4 file system of 256 MB, compressed to 482 bytes; [`engine/machine/guest/build.sh`](../engine/machine/guest/build.sh) makes it.

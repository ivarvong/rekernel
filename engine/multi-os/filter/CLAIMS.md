# Claims

Ran on December 24, 2026 on one cloud computer: x86-64, 4 cores shared with other work, Node 24.24, Rust 1.100.1, Zig 0.16 for the guest's programs. `D` is the folder that `sh setup.sh D` made; every command runs here with `FILTER_DIR=D`. `node test.mjs` runs all parts in about 2 minutes, and [results/test.txt](results/test.txt) is what it printed: every line that starts with `ok` was compared with what was expected.

| # | Claim | Command | Result |
|---|---|---|---|
| 1 | The module is `../machine` with `filter.patch` and nothing else, made by the same call of `rustc` | `sh build.sh D` | 398,679 bytes, SHA-256 `ccf0efa22883d2c37e4a06cca08a6a19bb497ab191ee56cb63b071b442e93d11`, the same in different folders. `../machine/src` stays git tree `b16c76e1` |
| 2 | With the filter off a run is the released machine's (`4bd87fc0`), and also with every call stopped and let go | `node test.mjs off` | seed 3 on each system, from power on: the same guest memory, disk, output, path and count of instructions |
| 3 | Every call number can be denied and faked | `node test.mjs sweep` | Linux: 326 of 326 calls in the kernel's table, among 1,030 numbers. FreeBSD: 429 of 429, among 1,028 numbers, by three ways each. Compared from inside: x0 to x30 and the four flags, with 64 bit patterns and with rubbish in the upper half of x8. The program doesn't look at the floating point registers |
| 4 | The host sees each call that the kernel gets, and the kernel gets none that was answered | `node test.mjs see` | FreeBSD's own counter `vm.stats.sys.v_syscall`, twice in a run, equals the host's count since power on: 831 and 948. Linux's tracepoint `raw_syscalls:sys_enter` equals it while it is on: 115. About 500 answered calls are in neither |
| 5 | First calls, calls made again, `exit`, a changed end, a refused return from a signal, `svc 1`, a debugger's single steps | `node test.mjs start` | as README says |
| 6 | Programs as they are shipped hear of it | `node test.mjs files` | `cat` and a file that exists; a failed `fsync` for SQLite (Linux), `fsync(1)` (FreeBSD) and Redis (both), which stops |
| 7 | What a rule misses, and 32 bit programs | `node test.mjs misses` | as README says. For 32 bit: `ID_AA64PFR0_EL1` is `0x11` in `../machine/src/cpu.rs`, which means 64 bit only; both kernels have a second table in memory; neither starts a 32 bit ARM program |
| 8 | `date` doesn't call `clock_gettime`, and does with `{ clock: "calls" }` | `node test.mjs clock` | 1 call seen without, from our own program; told the year 2000 with it. Tried with `date` alone, that is musl and FreeBSD's libc. glibc, Go and others may look earlier or elsewhere |
| 9 | Runs with rules repeat | `node test.mjs replay` | 4 of 4 seeds on each system, in one go and in pieces, with the clock jumping; copies from call 300, and from a moment when a call waits for its answer, end as the original |
| 10 | The sweep notices mistakes | `node test.mjs plants` | no carry flag, a changed x1, a forgotten number, `syscall()` not looked through, a program counter that stays: noticed, 8 of 8 |
| 11 | Cost | `node cost.mjs 3` | [results/cost.txt](results/cost.txt). Other work ran on the computer, so take differences below 20% for noise |

Not tested: Linux 7.3.4 as `../linux` builds it, threads other than the two in the race, ptrace changing the number (we changed the name), FreeBSD's POSIX asynchronous I/O, `CONFIG_COMPAT` on a processor that has 32 bit mode, browsers, Cloudflare.

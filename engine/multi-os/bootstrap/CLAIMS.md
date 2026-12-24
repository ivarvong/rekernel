# Claims

Ran on December 24, 2026, on one cloud computer: Intel Xeon at 2.1 GHz, 4 cores, Ubuntu 24.04, Node 22.24.0, `mkfs.erofs` from erofs-utils 1.7.1. **The source is frozen**: the folder `engine/multi-os/machine`, whose `src` is git tree `b16c76e1e96e9606342d27534495e12aeea66c9b`: `git rev-parse HEAD:engine/multi-os/machine/src` says whether this is still so. Another state gives another module, and `all.sh` then compares that one.

| What | SHA-256 |
|---|---|
| The machine, 383,979 bytes | `4bd87fc01426fcae74271b5314218dc41d716291296184765428eba3c107b56b` |
| The machine with one digit of its source changed, 383,979 bytes | `d5005c5b377484814c3024f18f510240b8ab1cdf41776d674be80b8877491da9` |
| `Image`, the kernel | `1397ab0c93d2bd576867b31ffe829d50971c15266289f307bf14b16d370c1448` |
| `initrd` | `94d66c499252dd6e46ef3002186169666c7b3b987e9d5b70f55290e4757de889` |
| `disk.img`, compiler and source | `b968bd8bf58b0e7263cce3b3adb165cbb15aaa5e068055e29bc26ae4c23eb5a1` |

| # | Claim | Command | Result |
|---|---|---|---|
| 1 | The normal build gives the same bytes in another folder | `build.sh` in two copies of `../machine`, one below a folder with a space in its name and with another `TMPDIR` | the same. With another name for the output file, one letter differs: the linker writes the name into the module (seen on an earlier state). With rustup's `rust-src` installed, `build.sh` alone gives another module, `66868b48…` in one folder; `all.sh` and `../build-machine.sh` give `4bd87fc0…` with it too |
| 2 | An unmodified `rustc` runs in the machine | `all.sh`, step 3 | `rustc 1.100.1 (20ddd0171 2026-11-25)`, host `aarch64-unknown-linux-musl`. One line of Rust becomes 1,575,459 bytes, `214ca606…`, which Rust's x86-64 compiler gives as well |
| 3 | The machine compiles itself: the module that comes out is the one that it ran in | `all.sh`, step 2 | the same 383,979 bytes with seeds 1, 2 and 3; 30.8 billion instructions; 6 to 6.5 minutes. Seed 3 ran in Node 24.24.0, the others in 22.24.0 |
| 4 | The copy boots Linux and ends like the original | `all.sh`, step 3, seed 7 | the same count of instructions (1,113,555,925), path (`13f39d3b604882b4`) and hash of guest memory |
| 5 | The copy compiles itself | `all.sh`, step 4, seed 2 | the same bytes again |
| 6 | The comparison can fail | `all.sh`, step 5: one digit of a constant in `devices.rs` | inside and outside agree on another module, `d5005c5b…`; 5 of its bytes differ from the original |
| 7 | A build that is cut off can go on | `SAVE=file run.mjs …`, then `FROM=file run.mjs …` in another process, seed 3, saved after about half of the build (193 MB) | ends with the same instructions, path, memory and module as the run that wasn't cut off |
| 8 | The native program does it too | `../machine`'s `native` (`cargo build --release`), in the image's folder: `RAM=1024 INITRD=initrd native Image machine.dtb disk.img 1 100` | the same instructions (30,813,957,644), path (`3c7abd6345048f2f`) and module as in Node; 97 million instructions a second |
| 9 | It is the file that everybody here gets | `../build-machine.sh`, which FreeBSD's and Linux's scripts call | the same command, and the same `4bd87fc0…`. `cargo`, or another version of Rust, makes other bytes from this source |

Steps 1 to 5 of `all.sh` ran in one go, from an empty folder, downloads included: 17 minutes and 50 seconds, with other work on the computer for part of it. The output is in [results/all.txt](results/all.txt).

On 4: once 3 holds, 4 has to hold, since the two files are equal. It's there for a reader whose bytes differ.

All of this also held for an earlier state of the machine, before faults in its processor were repaired, with another module.

What this doesn't show is in [README.md](README.md#what-this-shows-and-what-it-doesnt).

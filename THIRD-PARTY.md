# Licensing and third-party material

This is an inventory, not legal advice.

- Files are under the [MIT License](LICENSE), Copyright (c) 2026 Ivar Vong, unless the file or this page says otherwise.
- No upstream source tree is committed, and no WebAssembly binary of upstream code. `engine/machine/wasm/hash.wasm`, `engine/trace/wasm/recorder.wasm` and `engine/trace/wasm/sampler.wasm` are built from the MIT sources beside them.
- `demo/control/libsqlite3.so.br` is SQLite 3.45.1 (public domain), built from source with `stale.patch`. Everything else that `demo/` runs is downloaded and isn't kept here: a Linux kernel (GPL-2.0) with unkernel's emulator (GPL-2.0-or-later) and BusyBox (GPL-2.0) inside, whose source and notices are beside it in the release, and, as Ubuntu packages them, SQLite (public domain), etcd (Apache-2.0), the GNU C library (LGPL-2.1-or-later), readline (GPL-3.0-or-later), ncurses (MIT-style) and zlib (Zlib).
- `engine/library/tools/build.ts` makes two npm packages, which aren't kept here. `rekernel` is MIT. `rekernel-kernel` holds a binary: Linux (GPL-2.0), unkernel's emulator and tools (GPL-2.0-or-later), BusyBox (GPL-2.0), musl and parts of Zig (MIT), utmps and skalibs (ISC), and small parts of gcc's runtime library (GPL-3.0-or-later with the GCC Runtime Library Exception) and of fortify-headers (0BSD). Its [README](engine/library/kernel-package.md) lists them with their notices, and `kernel/source-archive.sh` puts their complete source into the archive that has to go with it.

- `engine/aot/toolchain` comes from [unkernel-worker](https://github.com/ivarvong/unkernel-worker)'s `tools/kwlibc` at `1de98d1` (MIT, Copyright (c) 2026 Ivar Vong, as here). It downloads musl 1.2.5 (MIT) and LLVM's compiler-rt 20.1.2 (Apache-2.0 with LLVM exceptions) and links them into the programs that it compiles. Neither is kept here, but `overlay/` holds files that replace parts of musl and are adapted from them (MIT, Copyright © 2005-2020 Rich Felker, et al.). `overlay/src/setjmp/wasm64/rt.c` in it is [wasi-libc](https://github.com/WebAssembly/wasi-libc)'s, unchanged, which is offered under the MIT License among others. `engine/aot/test/build.sh` downloads and compiles `jq` 1.8.1 (MIT) with Oniguruma (BSD-2-Clause) for the tests.
- The scripts in `engine/multi-os/` download what they run, and none of it is kept here: FreeBSD 14.5 (mostly BSD licences, its DTrace under the CDDL), its package of Redis 8 (RSALv2, SSPLv1 or AGPLv3), Linux (GPL-2.0), and packages of Alpine Linux, among them BusyBox (GPL-2.0), musl (MIT), libgcc (GPL-3.0-or-later with the GCC Runtime Library Exception), SQLite (public domain), readline (GPL-3.0-or-later), ncurses (MIT-style), Redis, nginx (BSD-2-Clause), OpenSSL (Apache-2.0) and PCRE2 (BSD-3-Clause). `bootstrap/image.py` also downloads the Rust compiler and its standard library (MIT or Apache-2.0, with LLVM, which is Apache-2.0 with LLVM exceptions). `illumos/build.sh` downloads illumos's source (mostly CDDL-1.0, with parts under other licences) from Richard Lowe's arm64 port and builds a kernel and programs from it. None of the images it makes is kept here. `engine/multi-os/freebsd/freebsd-14.5.json` holds names and numbers of system calls, read from FreeBSD's source, which is under BSD licences.

## Committed files with other terms

| Files | What they are | Terms |
|---|---|---|
| `kernel/patches/linux/` | changes to Linux v7.3.4 with [unkernel](https://github.com/pithings/unkernel)'s `arch/wasm` port | [GPL-2.0](LICENSES/GPL-2.0.txt) |
| `kernel/patches/unkernel/` | changes to unkernel's build script and to kwemu, its emulator | GPL-2.0-or-later, as unkernel's core |
| `engine/multi-os/illumos/dtrace/`, `engine/multi-os/illumos/user/` | changes to [illumos](https://github.com/richlowe/illumos-gate)'s kernel for DTrace on arm64 with their tests, one changed file of its C library, and small programs and stand-in headers that are built with its programs | [CDDL-1.0](LICENSES/CDDL-1.0.txt), except files that say MIT |

Whoever hands out a compiled kernel has to meet the licences of the code in it, and that includes offering its source.

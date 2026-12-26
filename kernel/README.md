# The kernel, from public sources and patches

rekernel runs on one file, `kernel.wasm`: Linux 7.3.4 compiled to WebAssembly, with an emulator for arm64 programs and a small file system. This page makes that file from what other projects publish and the patches in [`patches/`](patches/). You end up with the same bytes as we do, which the library and the tracer are tested with:

```text
634cd6761a2212fa7b31ec9bf98522481e5b8c8ff62c3042d2295dff6e6a9c51
```

The demos, the library and the trace all run on it. The machine's own numbers come from [an older one](#an-older-kernel).

It is also meant for reading. If you want to know how Linux runs inside a JavaScript process, start with [How it works](#how-it-works), and then read the patches in their order.

- [The short way](#the-short-way)
- [How it works](#how-it-works)
- [What goes in](#what-goes-in)
- [Step by step](#step-by-step)
- [What our patches do](#what-our-patches-do)
- [Making another project's program again](#making-another-projects-program-again)
- [If the sum differs](#if-the-sum-differs)
- [What we checked](#what-we-checked)
- [An older kernel](#an-older-kernel)
- [Programs compiled before the machine starts](#programs-compiled-before-the-machine-starts)
- [Systems that we didn't change](#systems-that-we-didnt-change)
- [Who made this](#who-made-this)

## The short way

You need x86-64 Linux, 20 GB of disk, Node 22.18 or later (24.20 to run the result), and these packages. The names are Ubuntu 24.04's:

```sh
sudo apt-get install git curl patch xz-utils zstd bzip2 python3 perl cmake ninja-build make gcc g++ flex bison bc \
  libelf-dev libssl-dev libxml2-dev libzstd-dev zlib1g-dev libgmp-dev libmpfr-dev libmpc-dev
```

```sh
kernel/build.sh            # everything goes to kernel/out, and nothing is installed
node kernel/try.ts         # boots it three times, with two seeds
```

It takes about half an hour on 4 cores, a third of that for the compilers of busybox. It downloads about 3 GB, checks each file, and compares the result with the sum above. If it stops, start it again: what is done isn't done twice.

`try.ts` types a command into each of three machines. It should print this on your computer too:

```text
seed one: Linux 7.3.4+ aarch64 |  d5 6b 10 5e af e2 bf ac | memory eb946f3c94d8dc4a
seed one: Linux 7.3.4+ aarch64 |  d5 6b 10 5e af e2 bf ac | memory eb946f3c94d8dc4a
seed two: Linux 7.3.4+ aarch64 |  90 94 bb 94 ea af 66 8c | memory 77aa76f6c163eb0d
```

The eight bytes are what Linux gave for random numbers, and the last number is a checksum of all the memory. The command also has a `sleep 3600` in it. The machine really sleeps that hour, by its own clock, and the script is done after a second. Both follow from [how it works](#how-it-works).

Then put the kernel where the rest of the repository looks for it:

```sh
mkdir -p engine/trace/.cache && cp kernel/out/kernel.wasm engine/trace/.cache/unkernel-observer.wasm
```

## How it works

**Linux is portable, and WebAssembly is one more processor.** All that Linux knows about a processor is in one folder, `arch/<name>/`. [unkernel](https://github.com/pithings/unkernel) adds `arch/wasm/`, some 12,000 lines that grew from Joel Severin's [linux-wasm](https://github.com/joelseverin/linux-wasm), and changes a little elsewhere. The rest is the Linux that everyone runs: the scheduler, TCP, ext4, some 400 system calls.

Two words first. The *host* is the program around the kernel, in JavaScript: unkernel's in a browser, or rekernel's in Node or in a Cloudflare Worker. The *engine* is what runs both, V8 for example.

A port has to answer the same few questions for every processor. WebAssembly's answers are unusual:

| Linux needs | On an ordinary processor | Here | To read |
|---|---|---|---|
| Memory | page tables that the hardware reads | WebAssembly's memory is one array, and the kernel's address *is* the index into it. Programs still get page tables, and the emulator reads them | `mm/fault.c`, `src/emu/kwemu.zig` |
| To switch from one task to another | save the registers, load others | a WebAssembly program can't touch its own call stack. So Linux's scheduler picks the next task as always, and then calls an imported function. The engine sets the whole stack aside as a JavaScript promise, and the host resolves the promise of the task that is next, whose stack goes on. The feature is JSPI, JavaScript Promise Integration, which Node has without a flag since 24.20 | `kernel/process.c`, `kernel/entry.S` |
| Interrupts | the hardware jumps into the kernel | nothing can jump into a running WebAssembly function. The host sets a bit in a word of memory, and the kernel and the emulator look at it often | `kernel/irq.c` |
| The time | a counter in the processor | a question to the host | `kernel/time.c` |
| Devices | registers in memory, DMA | a few imported functions for each: "write these sectors", "send this frame" | `drivers/block/kwblk.c`, `drivers/net/kwnet.c` |
| To run a program | drop to user mode and jump | call the emulator | `kernel/traps.c` |

You can read the files once you have built, or got to step 3 below. They are in `unkernel/` of the build folder: `arch/wasm/` and `drivers/` in its `vendor/src/linux-wasm-kernel`, and `src/`.

**The emulator is where programs run.** An ordinary Linux program is arm64 machine code, which WebAssembly can't execute. So the kernel is linked with [kwemu](https://github.com/pithings/unkernel/tree/main/src), 27,000 lines of Zig. When Linux wants to go back to a program, it calls `kw_run()` with that program's registers. kwemu takes up to 64 instructions at a time, a *block*, translates them into a list of small operations, runs those, and keeps the list for the next time. It returns when the program makes a system call, touches memory that isn't there, or has used up its time. Linux handles that as it would on a real processor. Linux itself isn't emulated: it is compiled, and only the programs are.

kwemu also has a just-in-time compiler: it can write a new WebAssembly module for blocks that run often, and ask the host to load it. rekernel leaves it off unless you ask, and Cloudflare doesn't allow it. What a program does must not depend on it, which is harder than it sounds, and one of our patches is about that.

**So the host is a list of imports.** Everything that the machine can learn about the world outside is an answer to a function that it imports, 94 of them. unkernel's own host answers with the real clock and the real network. rekernel's answers with numbers made from a seed, which you choose at the start, and with a clock of its own:

- the clock goes on by 1 ns for each instruction of a program, and by 50 ns each time the kernel reads it;
- when nothing is left to compute, it jumps to the next thing that will happen;
- finished disk requests, network frames and interrupts wait in a queue in the order of that clock. Each time Linux is about to go on with a program, the host tells it how many instructions there are until the next one is due, and the emulator stops after exactly that many;
- there is one processor, so two threads never run at once, and who gets it next is Linux's decision from the same facts.

That is the whole trick: the kernel is the same, and as far as we know no answer depends on the computer. [The audit](../engine/machine/AUDIT.md) goes through the list, and says what is left: it was tested with V8 on x86-64, and it is no proof.

**How it becomes one file.**

```text
Linux's C  ──clang──▶ objects ─┐
                               ├─ wasm-ld ─▶ vmlinux ──wasm-opt──▶ vmlinux32.wasm ─┐
kwemu's Zig ──zig──▶ libkwemu ─┘   (64 bits)              (32 bits)                ├─▶ kernel.wasm
                                                                                   │
busybox, scripts, small tools ──▶ first file system (cpio) ────────────────────────┤
mke2fs ──▶ template of an empty disk ──────────────────────────────────────────────┘
```

- Linux is linked with a *linker script*, which says where each table goes. LLVM's linker for WebAssembly doesn't know such scripts, hence the patches to it. They are Joel Severin's, brought to LLVM 22 by unkernel.
- Linux wants 64-bit addresses, since arm64 programs have them. Not every engine has 64-bit memories yet, so Binaryen's `wasm-opt` rewrites each access to a 32-bit one. That is exact as long as the machine has less than 4 GB.
- The file system is an archive (cpio) that Linux unpacks into memory when it starts, its *initrd*. It and the disk go into the file as custom sections, a place in a WebAssembly file for data that the engine ignores. The host hands the first one to Linux.

**Why two builds give the same bytes.** The compilers do their part. What is left are things that a build picks up from its surroundings: the time, the user, the computer's name, the order of files. unkernel replaces those. The banner in `/proc/version` has a hash of the sources, `#2ab713fc3334`, where other kernels count their builds. We call it the build number below. The date in it is that of the newest patch to Linux. Two things still depended on the computer, and the steps below settle them: the linker's name for itself, which holds a git commit, and the version of `mke2fs`.

## What goes in

[`sources.txt`](sources.txt) has the address and the checksum of each. Nothing comes from a fork of ours. (Some patches name commits of `ivarvong/unkernel`. That is where we wrote them, and you don't need it.)

**In the kernel:**

| What | Version | From | Licence |
|---|---|---|---|
| Linux | 7.3.4, commit `7595a62d45ee` | the stable tree on git.kernel.org | GPL-2.0 with the syscall note |
| unkernel: the port, the emulator, small tools | commit `6bde669dbd8b`, November 29, 2026 | github.com/pithings/unkernel | GPL-2.0-or-later |
| Our patches | 4 to unkernel, 7 to Linux | [`patches/`](patches/) | as the files that they change |
| busybox | 1.37.0, as Alpine Linux built it (`busybox-static-1.37.0-r31`) | compiled here, from busybox.net's release and Alpine's recipe and patches | GPL-2.0 |
| musl, utmps, skalibs (inside busybox) | 1.2.6, 0.1.3.3, 2.15.0.0 | the same | MIT, ISC, ISC |
| musl again, and Zig's own library (inside the emulator and the small tools) | 1.2.5, 0.16.0 | they come with Zig | MIT |
| Headers of libva and Vulkan | 2.22.0, 1.4.309 | GitHub | MIT, Apache-2.0 |

**Only to build it.** These you have to trust or build yourself, since they come as programs:

| Program | Version | What for |
|---|---|---|
| clang and LLVM's tools | 22.1.8, LLVM's release for x86-64 Linux | compile Linux |
| Zig | 0.16.0, from its package on PyPI | compile the emulator and the small arm64 tools |
| Binaryen | 133, its release | 64 to 32 bits |
| gcc and binutils | 15.2.0 and 2.45.1, built here from source with Alpine's patches | compile busybox as Alpine did |
| Your system's gcc, make, Python, Node and so on | any recent | tools that run during the build. They leave no trace in the result, as far as we can tell |

**There is no other binary in the kernel's inputs.** (One of our patches carries a file of 16 bytes, `aot_catalog.bin`: an empty table, which isn't built in.) Three compilers come as programs, and each of the three can be built from source by who wants to go further down. Every other input that ends up in the kernel is text that you can read. The repository itself has four small binaries, for the tracer and the demos, and [`tools/small-binaries.sh`](../tools/small-binaries.sh) makes those again to the same bytes.

## Step by step

This is what `build.sh` does, by hand, in 27 minutes when we timed it. Start in a new, empty folder, and stay in one session of `bash`: later steps use the variables and the current folder of earlier ones. `W` is the empty folder, and `K` the folder `kernel` of the repository.

```sh
K=/path/to/rekernel/kernel; W=$PWD
export JOBS=$(nproc)                                  # less if you do other work on the computer
export ZIG_GLOBAL_CACHE_DIR=$W/zig-cache              # so that Zig writes nothing outside
```

**1. Get the sources** (2 minutes). Download each `file` of [`sources.txt`](sources.txt) into `downloads/` under the name in its second column, and check it. Each address is where the project itself publishes. Fetch each `commit` by its id, which is a checksum of all its files:

```sh
mkdir -p downloads
grep '^file ' $K/sources.txt | while read -r _ name sum url; do
  curl -fsSL -o downloads/$name "$url" && echo "$sum  downloads/$name" | sha256sum -c
done                                                  # OK, 14 times
grep '^commit ' $K/sources.txt | while read -r _ name id url; do
  git init -q --bare $name.git && git -C $name.git fetch -q --depth 1 "$url" $id && git -C $name.git branch source $id && git -C $name.git symbolic-ref HEAD refs/heads/source
done
ls -d *.git downloads/* | wc -l                       # 18
```

**2. Unpack the compilers** (3 minutes). Nothing is installed, they only go first in `PATH`:

```sh
mkdir llvm && tar -xJf downloads/llvm.tar.xz -C llvm --strip-components=1 --exclude={mlir,flang,fir,MLIR,libMLIR,libFortran}"*"   # 8 GB. Fortran's 3 stay out
python3 -m zipfile -e downloads/zig.whl zig && chmod +x zig/ziglang/zig
export PATH=$W/llvm/bin:$PATH ZIG=$W/zig/ziglang/zig
clang --version | head -1                             # 22.1.8 (... ca7933e47d3a3451d81e72ac174dcb5aa28b59d1)
```

**3. Patch the sources** (half a minute). First unkernel. Then Linux: unkernel's 38 patches in the order of its `series` file, and our 7 on top.

```sh
git config --global user.name >/dev/null || export GIT_COMMITTER_NAME=me GIT_COMMITTER_EMAIL=me@localhost
git clone $W/unkernel.git unkernel && cd unkernel
git am $K/patches/unkernel/*.patch
L=vendor/src/linux-wasm-kernel                        # where unkernel's build looks for it
git clone $W/linux.git $L
git -C $L am $(sed "s|^|$PWD/kernel/patches/linux/|" kernel/patches/linux/series)
git -C $L am $K/patches/linux/*.patch
git -C $L checkout -b kw-arm64-user                   # unkernel's build leaves a branch of this name as it is
git -C $L rev-parse 'HEAD^{tree}'                     # 97419e7d189e7deed452d7accecfad2beef999b2
```

The last line is a checksum of the whole tree. If yours is the same, you have our source, whatever happens later. You are now in `$W/unkernel`. If disk is short, `$W/downloads/llvm.tar.xz` (2 GB) isn't needed any more.

**4. Build the linker** (3 minutes, with many warnings). Only `lld` has patches, so it alone is built, against the libraries in LLVM's release.

This differs from unkernel's own way, `kernel/build.sh toolchain`, and for a reason. A linker says which commit it was built from, and the kernel's banner repeats that. unkernel's script applies its patches as new git commits, with the time of day in them, so each such linker has another name, and so has each kernel. Ours takes the name from the headers in LLVM's release, which is always the same.

```sh
mkdir $W/llvm-src
tar -xJf $W/downloads/llvm-src.tar.xz -C $W/llvm-src --strip-components=1 llvm-project-22.1.8.src/{lld,llvm/cmake,llvm/utils,cmake,third-party,libunwind/include}
for p in kernel/patches/llvm/*.patch; do patch -p1 -d $W/llvm-src < $p; done
cmake -G Ninja -S $W/llvm-src/lld -B $W/lld -DCMAKE_BUILD_TYPE=Release -DLLVM_DIR=$W/llvm/lib/cmake/llvm
ninja -C $W/lld -j $JOBS lld
mkdir -p vendor/toolchain/bin && ln -s $W/lld/bin/lld vendor/toolchain/bin/wasm-ld
for t in clang llvm-ar llvm-nm llvm-objcopy llvm-objdump llvm-ranlib llvm-readelf llvm-strip; do ln -s $W/llvm/bin/$t vendor/toolchain/bin/$t; done
vendor/toolchain/bin/wasm-ld --version                # LLD 22.1.8 (... ca7933e47d3a3451d81e72ac174dcb5aa28b59d1)
```

**5. Build the kernel** (4 minutes), with the emulator inside. `KWEMU_OBS=1` puts in the hook that the tracer needs, `KW_SMP=0` leaves out the variant for several processors, and `KW_RELEASE=0` keeps unkernel's small test programs in the file system.

```sh
mkdir -p vendor/downloads && cp $W/downloads/{libva,vulkan-headers,binaryen}-*.tar.gz vendor/downloads/
export KW_SMP=0 KW_RELEASE=0 KWEMU_OBS=1
kernel/build.sh binaryen                              # unpacks it
kernel/build.sh kernel                                # vendor/build/kernel/vmlinux32.wasm
```

Near the start it prints the build number, a hash of all that goes in. It should be `#2ab713fc3334`. It also warns that the tree has 45 commits and the series 38 patches. The other 7 are ours, so leave the branch as it is.

`node $K/parts.ts vendor/build/kernel/vmlinux32.wasm` can already compare the kernel's own parts with ours. It misses only the three that come next.

**6. Make the empty disk** (half a minute). The kernel file carries a template for a disk, which rekernel itself doesn't use. Each version of `mke2fs` writes other bytes, so take the one that we name:

```sh
git clone $W/e2fsprogs.git $W/e2fsprogs && mkdir $W/e2fsprogs-build && cd $W/e2fsprogs-build
../e2fsprogs/configure --disable-nls --disable-uuidd --disable-fsck --without-libarchive && make libs && make -C misc mke2fs && make -C e2fsck e2fsck
cd $W/unkernel && PATH=$W/e2fsprogs-build/misc:$W/e2fsprogs-build/e2fsck:$PATH kernel/build.sh datadisk
sha256sum vendor/build/disk/kwdata.kwsparse.gz        # aea8c5183ac59fc5...
```

**7. Build busybox** (12 minutes, most of them silent at `gcc`), the shell and the tools of the first file system:

```sh
$K/busybox/build.sh $W
sha256sum $W/busybox.static                           # 999cb969d09093a7...
```

[The script](busybox/build.sh) is short and in the order of the work: a gcc for arm64, the C library, two small libraries, busybox. [Further down](#making-another-projects-program-again) is why it isn't a download.

**8. Put it together** (1 minute). This compiles unkernel's small arm64 tools with Zig, packs them with busybox and some scripts, and appends everything to the kernel:

```sh
export BUSYBOX_STATIC=$W/busybox.static
kernel/build.sh base
sha256sum vendor/build/bundle/unkernel.wasm           # 634cd676...
```

That file is `kernel.wasm`. See it run with Node 24.20 or later: `node $K/try.ts $W/unkernel/vendor/build/bundle/unkernel.wasm`.

## What our patches do

Each patch says why it exists in its own text. In short:

**To the emulator and unkernel's build** ([`patches/unkernel/`](patches/unkernel/)):

| | What | Why |
|---|---|---|
| 1 | a second call stack for each task, which the emulator keeps as it runs calls and returns | a sample of a running program should say who called whom, without help from the program |
| 2 | hooks for arm64 code translated ahead of time, and a count of the pages of code that run most | both off here. They are in because the emulator's source is part of the build number |
| 3 | the instruction observer | the tracer sees each comparison with both of its values. Each time Linux goes back to a program, the host is asked whether to watch it. A run is the same with and without |
| 4 | busybox from a file | Alpine's servers keep only the newest build of a package |

**To Linux** ([`patches/linux/`](patches/linux/)), on top of unkernel's own:

| | What | Why |
|---|---|---|
| 1 | kwtel, for telemetry: the kernel writes what programs do into a buffer in its memory that the host reads: samples, system calls, page faults, disk requests. The host also sets here how many instructions may run before the next stop | tracing that a program can neither see nor switch off, and events at a time that the host chooses |
| 2 | kwtel also gives the first bytes of network traffic, and the names of slow files | to tell one request from another |
| 3 | swap, zswap and zram in the configuration | a Cloudflare Worker has 128 MB in all |
| 4, 5 | a program that the host has as WebAssembly runs as that, and not in the emulator | off unless the host asks. [Programs compiled ahead of time](#programs-compiled-before-the-machine-starts) use it |
| 6 | stop at an exact instruction, if the host asks (rekernel does) | the emulator works in blocks. A stop in the middle of one used to come at its start. Where blocks start isn't quite the same in every run: a program that writes close to code that the emulator has already translated ends the block there, and how much is translated depends on whether the just-in-time compiler took over. Without this, a run with that compiler could differ from one without |
| 7 | the kernel says which thread runs next | the tracer watches some programs and not others |

Numbers 6 and 7 are short. If you want to change something yourself, they show where to start.

**For the next kernel** ([`patches/next/`](patches/next/)). These three make the emulator faster where there is no just-in-time compiler, as on Cloudflare. The released kernel doesn't have them yet, so `kernel/build.sh` leaves them out. `NEXT=1 kernel/build.sh` in a new folder takes them in, and then says that the sum differs. The one to expect starts with `16bccea1`.

| | What | Gain |
|---|---|---|
| 5 | fast paths for the vector instructions that loops over bytes use | 27% less time for a test of checksums in Node, 15% for Perl's regular expressions |
| 6 | unkernel's own faster decoder, from a later version | 5% less time to start Node |
| 7 | more room for decoded instructions | 3% less time for a short Node test |

With a new kernel, a seed leads to another run than before, since Linux mixes its own build number into its random numbers.

## Making another project's program again

It would be easier to take busybox from Alpine Linux, but Alpine's servers keep only the newest build of each package, and this one is gone. So we make the same program from Alpine's recipes. Alpine compiled it on arm64, and this does it on x86-64 with a cross compiler. Four things took longest, and they come up with every distribution's program:

- *The day in the program isn't the day of the build.* busybox says January 10, 2026, which is the date of the recipe. The package was compiled months later, with the compiler and the C library of Alpine 3.24.0.
- *Linux's headers count.* An array in busybox has a size that comes from them, so the headers of another Linux give another program.
- *A program has a build id*, a checksum that the linker takes of everything it writes, debug information and names of symbols included. Those are stripped afterwards, and the id stays. For a long time our program was right except for these 20 bytes. The C library's debug information has the paths of Alpine's build server in it. And Alpine's recipe for gcc strips one of its libraries after the build, which ours didn't.
- *Compare with what is still there.* Alpine's servers still have most of the libraries that went into it. We compared ours with those, member by member, and that showed which one was wrong.

## If the sum differs

```sh
node kernel/parts.ts kernel/out/kernel.wasm
```

lists the parts of the file, says which of them are other than ours, and which step makes them. (If you went by hand, the file is `$W/unkernel/vendor/build/bundle/unkernel.wasm`.) Then:

- **Only the first file system:** busybox (`sha256sum busybox.static` has to begin with `999cb969`), or another Zig.
- **Only the empty disk:** another `mke2fs` came first in `PATH`. A few versions of Node may also compress it to other bytes.
- **The build number in the last line isn't `2ab713fc3334`:** the sources differ. `git -C vendor/src/linux-wasm-kernel status` and the tree's checksum in step 3 say whether it is Linux. A file that git doesn't know, left in `src/` of unkernel, counts too.
- **The number is right and the code differs:** another compiler. `clang --version` has to name the commit `ca7933e4…`. A distribution's own clang 22 has the same version number and other names inside.

Your kernel should still work. The library's build says that it isn't the tested one, and `node test/runs.test.ts` in [`engine/library`](../engine/library/) with `REKERNEL_KERNEL=<file>` says whether runs are the same.

## What we checked

On one x86-64 computer with Ubuntu 24.04 and 4 cores, on December 24, 2026:

| What | How | Result |
|---|---|---|
| The kernel, from an empty folder and public sources alone | `kernel/build.sh <empty folder>` | `634cd676…`, the bytes that we had got before in another way: from a fork, in three kernel builds, with a linker built by unkernel's script and a finished busybox |
| busybox against Alpine's own | the same run | all 1,116,408 bytes |
| Each library in busybox against the package in Alpine 3.24 | member by member | 595 of 596 the same. The other one is a file of musl that Alpine has patched since |
| The machine's older kernel | `kernel/exact.sh <that folder>` | `6ffdcde0…` |
| The small binaries of this repository | `tools/small-binaries.sh <that folder>` | 4 of 4 |
| The steps by hand | two separate Claude sessions, one after the other, which had only this page and the files beside it | `634cd676…` both times, the first in 27 minutes. One command of step 1 was wrong for the first and is mended. The second ran out of disk in step 7, which takes less now |
| Programs compiled ahead of time, stock Linux, FreeBSD, illumos, and the machine that compiles itself | a session for each, from an empty folder, with only the pages | every checksum on the pages, and the same results in all that they ran, except one count for illumos that our page had wrong |
| The source archive | `kernel/build.sh` in the unpacked archive of `source-archive.sh` | the same busybox and kernel |

The computer that built all this couldn't reach the sites of kernel.org, busybox, musl, skarnet, GNU and Alpine's recipes, so those 11 inputs came to it as copies from elsewhere, with the checksums and commits that are pinned here. A second computer then fetched the 11 from their official addresses, and the first one the other 42: all 53 matched, on December 24, 2026. Zig comes as the project's package on PyPI: its 19,544 files of the compiler are those of the archive on ziglang.org. `python3 tools/official-sources.py` does this again, for every input that is pinned by a checksum or a commit. What `apt`, `rustup` and `npm` install isn't in it.

Not checked: ARM computers, other distributions than Ubuntu, and whether the three finished compilers are what their sources say.

## An older kernel

One older kernel is still in use here, and the same seed is another run on it: **`6ffdcde0…`**, which [the machine's own numbers](../engine/machine/CLAIMS.md) come from. It has no instruction observer, so it is made without unkernel's patch 3 and Linux's patch 7. After `build.sh`, `kernel/exact.sh` makes `kernel/out/kernel-exact.wasm` to the same bytes. One thing in it can't be made again and is given instead: its banner names the linker by a git commit that existed on one computer.

## Programs compiled before the machine starts

The emulator is slow for long calculations. A C program whose source you have can be compiled to WebAssembly instead, and then runs as a process of the same Linux. [`engine/aot`](../engine/aot/README.md) explains it. To build the compiler and the programs that we test with, about 2 minutes:

```sh
sudo apt-get install clang-20 lld-20 llvm-20          # Ubuntu 24.04's, 20.1.2
bash engine/aot/toolchain/build.sh ~/rk               # a C library for it, and the wrapper rk-cc
bash engine/aot/test/build.sh ~/rk                    # t.wasm 54d6a675..., jq.wasm a4f313e4...
export REKERNEL_KERNEL=$PWD/kernel/out/kernel.wasm
(cd engine/aot && node --test test/programs.test.ts test/copies.test.ts test/runs.test.ts)   # 43 tests
```

It needs nothing new in the kernel: Linux's patch 4 lets a process be a WebAssembly program. The C library is musl 1.2.5 with a new processor, `wasm64`, and that isn't a patch file but a folder: [`overlay/`](../engine/aot/toolchain/overlay/) has the files that take the place of another processor's, 490 lines in all, and [`toolchain/build.sh`](../engine/aot/toolchain/build.sh) copies them in and changes a few lines in 17 other files, each with its reason. The most interesting one is `overlay/src/internal/wasm64/kwsys.c`, where a system call leaves the program.

## Systems that we didn't change

[`engine/multi-os`](../engine/multi-os/README.md) goes the other way. Nothing of the operating system is compiled for WebAssembly there. A small arm64 computer is: processor, memory, clock, disk and serial port, in Rust, as one module that imports nothing. A system for such a computer can start on it as it is. That makes the builds short, since most of what goes in comes finished from its makers.

| System | Command | What is compiled here | What comes finished |
|---|---|---|---|
| Linux 7.3.4 and Alpine's own 7.3.11 | `engine/multi-os/linux/build.sh /tmp/lx` | the machine, and Linux 7.3.4 from the unedited source tree | Alpine's kernel, a shell, SQLite, Redis and nginx |
| FreeBSD 14.5 | `sh engine/multi-os/freebsd/setup.sh /tmp/bsd` | the machine | all of FreeBSD, and its package of Redis |
| illumos | `engine/multi-os/illumos/build.sh /tmp/ill` | the machine, and illumos's kernel from its source at one commit, once as it is and once with our patch for DTrace, and its programs, with one file of its C library changed | nothing |
| the machine, compiled inside itself | `engine/multi-os/bootstrap/all.sh /tmp/self` | the machine, inside and outside | Rust's compiler, Alpine's kernel and C library |

Each script says at its top which tools it needs. The pages beside them have the commands to run afterwards, and the results that we got: [Linux](../engine/multi-os/linux/README.md), [FreeBSD](../engine/multi-os/freebsd/README.md), [illumos](../engine/multi-os/illumos/README.md), [the machine itself](../engine/multi-os/bootstrap/README.md). The commands of the first three look for your folder in `LINUX_DIR`, `TRIAL` and `ILLUMOS`.

**Which bytes are the same.** The machine, `machine.wasm`, has one SHA-256 for everybody, `4bd87fc0…`, because `build-machine.sh` calls one version of Rust directly. (`cargo` would mix in names of the computer's own system.) Linux 7.3.4 comes out the same but for its build ids, 40 bytes (and, if you build twice in one folder, a count in its banner). As with busybox above, those are checksums that see the debug information, and that has the folder's name in it. The kernel also depends on the C compiler, here Ubuntu 24.04's gcc 13.3.0. What comes finished has a SHA-256 each, in [`pinned.py`](../engine/multi-os/pinned.py).

**When a download is gone.** Distributions keep the newest build of a package on their servers and drop the one before. Releases stay: Alpine still has all of its own since 2014. `pinned.py` fetches the published files for Linux, FreeBSD and the machine that compiles itself, and when an address is dead it goes on like this:

| File | Then |
|---|---|
| six of Alpine's packages: openssl, libcrypto3, libssl3, libncursesw, ncurses-terminfo-base, pcre2 | the same bytes, from the installation disk of Alpine 3.25.1 |
| libgcc 15.2.0-r9 | with `LATER=1`: the build of today. We need one library of it, and the script says whether its bytes are the tested ones |
| Linux 7.3.11, Alpine's package `linux-virt` | with `LATER=1`: the kernel of Alpine's release 3.25.1, which is 7.3.9 |
| Redis 8.8.1-r0, SQLite 3.54.1-r1, nginx 1.30.9-r0, readline 8.3.3-r1, Alpine's | with `LATER=1`: the build that Alpine 3.25 has today. The last ones stay when 3.25 isn't maintained any more |
| Redis 8.10.3_1 from FreeBSD's quarterly set | with `LATER=1`: 8.8.1 from the set of 14.5, which stays while FreeBSD supports 14.5 |
| FreeBSD's `kernel.txz` and `base.txz` | they stay while FreeBSD supports 14.5. After that you need a saved copy, which the script checks |

Without `LATER=1` the script stops and names what is missing, so that nobody gets other files without knowing. With it, everything should run, but the hashes, the counts of instructions and what each seed does won't be those of our pages. Two runs of yours still have to agree. If you want to compare with our numbers in some years, keep the folder of downloads: the script takes saved files and checks them.

## Who made this

Linux in WebAssembly is the work of Pooya Parsa ([unkernel](https://github.com/pithings/unkernel)), and of Joel Severin ([linux-wasm](https://github.com/joelseverin/linux-wasm)), on whose port unkernel's is based. unkernel's patch series names the author of each patch. What we add is in `patches/`: 11 patches, about 2,700 lines. They are under the licence of the files that they change, GPL-2.0 for Linux and GPL-2.0-or-later for unkernel. The scripts in this folder are MIT.

Whoever passes on a finished `kernel.wasm` has to offer its source too. [`source-archive.sh`](source-archive.sh) packs it into one archive, which builds the same kernel. This is a pointer, not legal advice.

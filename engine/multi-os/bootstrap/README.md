# The machine builds itself

The machine in [`../machine`](../machine) is a WebAssembly module of 384 KB that boots Linux. Inside it, under Alpine's unedited Linux kernel, runs the Rust compiler that rust-lang.org publishes. It compiles the machine's own source. What comes out is, byte for byte, the module that it is running in. Rust's standard library comes ready-made.

    engine/multi-os/bootstrap/all.sh /tmp/bootstrap

That takes 18 minutes on a cloud computer at 2.1 GHz, on one core. It needs 4 GB of memory and 5 GB of disk. The script's first lines say which tools it needs. It does five things and stops at the first that doesn't hold:

1. builds the module on your computer, the **original**;
2. boots Linux in the original, compiles the source there, and takes the result out: the **copy**. It has to equal the original;
3. boots Linux in both, with the same seed, and compiles one line of Rust. Instructions, path and memory have to be equal. As the two files are equal by then, this shows that a run repeats;
4. lets the copy build itself, with another seed;
5. changes one digit of the source and builds that, on your computer and inside. The two have to be equal, and different from the original.

At the end it says `All five hold.` Steps 3 and 5 build other things than the machine, a line of Rust and the changed source, so there "another module than the one that it ran in" is right. [results/all.txt](results/all.txt) has the whole output. Seeds, counts and hashes are in [CLAIMS.md](CLAIMS.md).

## Step by step

**Everything that comes from elsewhere** is five files, 190 MB together, that `../pinned.py` downloads and checks against the SHA-256 written in it:

| File | From | What is used |
|---|---|---|
| `rustc-1.100.1-aarch64-unknown-linux-musl` | static.rust-lang.org | `rustc`, its library, and the linker `rust-lld` |
| `rust-std-1.100.1-wasm32-unknown-unknown` | static.rust-lang.org | Rust's standard library for WebAssembly |
| `linux-virt` 7.3.11 | Alpine 3.25 | the kernel, and three modules: disk bus, disk, file system |
| `alpine-minirootfs` 3.25.1 | Alpine 3.25 | BusyBox, and the C library musl |
| `libgcc` 15.2.0 | Alpine 3.25 | one library that `rustc` asks for |

Alpine keeps only the newest build of a package on its servers. When a file has gone, put a saved one into the folder that `DOWNLOADS` names, or set `LATER=1` for a kernel that stays, which also needs `squashfs-tools`. [What happens when one is gone](../../../kernel/README.md#systems-that-we-didnt-change) is in the build guide.

**`image.py`** makes the four things that the machine starts from: the kernel, taken out of its compressed wrapper; a first file system with BusyBox and `init`; a device tree; and a disk with the compiler, the source and 4 MB of room at its end. The result can't be on it: only the source is, and `run.mjs` stops if the room at the end isn't empty.

**`build.sh`** is the one command that compiles the machine, outside and inside. It is a single call of `rustc` on `src/lib.rs`, with no `cargo`, which would mix the host's name into the symbols. The folder doesn't matter. The name of the output file does, because the linker writes it into the module, so it is always `machine.wasm`. If rustup's component `rust-src` is installed, `rustc` also writes the folder of the standard library's source into the module. `all.sh` and `../build-machine.sh` put the usual names back, with `--remap-path-prefix`.

`cargo` gives other bytes from the same source, and so does another version of Rust. A module that is handed out can only be checked this way if it was made with `build.sh` and Rust 1.100.1.

**`init`** runs inside. It mounts the disk, calls `build.sh`, prints a hash, writes the module to the end of the disk and turns the machine off.

**`run.mjs`** is the host. It refuses a module that imports anything, copies the four files into its memory, calls `run`, and reads the result off the disk. With `SAVE=file` it writes the whole machine to a file every five minutes, and `FROM=file` goes on from there, in another process.

## What it costs

| | On the computer | Inside the machine |
|---|---|---|
| Time | 5 s | 6 minutes in Node, 5 as a native program |
| Memory | 208 MB | a computer of 1 GB; Node takes 1.7 GB with the disk |
| Instructions | not counted | 30.8 billion, 80 to 97 million a second |

## What this shows, and what it doesn't

It shows that the machine runs a real, big program without a mistake that shows: a compiler of 460 MB, 31 billion instructions, and every bit of the answer is right. It also shows that a reader who has the source and a Rust compiler can check the module that somebody hands out.

- **It isn't a bootstrap from nothing.** The Rust compiler, LLVM, Linux, BusyBox and musl come as finished programs from others. Rust's compiler was itself built by an earlier one. Node runs the module, on a processor that somebody else made.
- **The standard library isn't compiled here.** Its finished code for WebAssembly comes with the compiler and is linked in. So does its debug information, 113 KB of the module's 384 KB.
- **Two compilers agree, but they are relatives.** The one outside is Rust's for x86-64 with glibc, the one inside Rust's for arm64 with musl. A fault in the source of both would go unseen.
- **Equal bytes don't prove that the machine has no faults,** only that none changed this result.
- **It is the small machine, not the library.** The Linux that [`engine/library`](../../library) runs today is compiled to WebAssembly from C. Building that inside takes a C compiler and more memory. At this speed, about 70 times slower than outside, its half an hour on four cores could become a week. That is a guess, not a measurement.
- Ran in Node on x86-64 Linux only. Not in a browser, not on Cloudflare: a Durable Object has 128 MB.

# The kernels of this folder

The machine runs Linux 7.3.4, compiled to WebAssembly together with an emulator for arm64 programs. [`kernel/`](../../kernel/) in the root of this repository has the patches and builds it from public sources. That page also says how it works. This one says which kernel files this folder knows.

There are two, and the machine takes the first one that it finds in `.cache/`. [The README compares them](README.md#two-kernels). The same seed gives different runs on the two.

| File in `.cache/` | Size | SHA-256 | What it is |
|---|---|---|---|
| `unkernel-exact.wasm` | 11.0 MB | `6ffdcde014f4930a5414596218ee64495498c0ae386a829c07a1c07c48e2da83` | with exact stops, and with the JIT for guest code. `kernel/exact.sh` builds it, to these bytes |
| `kernel.wasm` | 11.0 MB | `634cd6761a2212fa7b31ec9bf98522481e5b8c8ff62c3042d2295dff6e6a9c51` | the same, and a hook before each instruction. The kernel of the demos, [the trace and the library](../trace/KERNEL.md). `./fetch.sh` downloads it from rekernel's release and checks it, and `kernel/build.sh` builds it, to these bytes |

To build the first one, in the root of the repository:

```sh
kernel/build.sh && kernel/exact.sh
mkdir -p engine/machine/.cache && cp kernel/out/kernel-exact.wasm engine/machine/.cache/unkernel-exact.wasm
```

`loadImage()` refuses other kernels in `.cache/`, because nothing here was tested with them. `loadImage({ kernel: "path" })` takes any, and treats one that it doesn't know as a kernel without exact stops. If yours has them, say so: `loadImage({ kernel: "path", exact: true })`.

## Exact stops

An interrupt has to come at the same instruction in every run. The emulator works through a program in blocks of up to 64 instructions, and without [our patch](../../kernel/patches/linux/0006-wasm-kwtel-KW_TEL_EXACT-stop-at-the-instruction-not-.patch) it stops at the start of a block. Where blocks start is nearly a function of the program alone, but it also depends on which blocks were compiled before, so a run with the JIT could stop a few instructions away from a run without. With the patch the emulator goes to the exact instruction, one step at a time at the end. The patch's own text has the details.

# The kernel with the hook

The trace needs a kernel whose emulator calls out before each instruction of a program. Our release has it. In the root of this repository:

```sh
engine/machine/fetch.sh && mkdir -p engine/trace/.cache && cp engine/machine/.cache/kernel.wasm engine/trace/.cache/unkernel-observer.wasm
```

[`kernel/`](../../kernel/) builds the same bytes from public sources in about half an hour, and says how it works and what each of our patches does:

```sh
kernel/build.sh
mkdir -p engine/trace/.cache && cp kernel/out/kernel.wasm engine/trace/.cache/unkernel-observer.wasm
```

It is the kernel of the library and of all the runs in [CLAIMS.md](CLAIMS.md), `634cd676…`. Seeds don't carry over from the machine's other kernels: the same seed is another run on this one.

The hook itself is [`0003-kwemu-an-instruction-observer.patch`](../../kernel/patches/unkernel/0003-kwemu-an-instruction-observer.patch), with a few lines [in Linux](../../kernel/patches/linux/0007-wasm-kwtel-tell-the-host-s-instruction-observer-whic.patch) that say which thread runs next.

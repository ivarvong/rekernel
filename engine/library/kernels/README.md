# Unmodified Linux and FreeBSD kernels

The library also runs kernels that we haven't changed: Linux 7.3.4, built from kernel.org's source, and FreeBSD 14.5's own binary. The calls stay the same:

```ts
import { boot, loadKernel } from "rekernel";
const kernel = await loadKernel("kernels/freebsd");          // or REKERNEL_KERNEL=kernels/freebsd
const world = await boot({ kernel, seed: 7, machines: { a: { run: "echo hi > /tmp/x" }, b: {} } });
```

Machines of one world can have different kernels: `machines: { a: { kernel: linux }, b: { kernel: freebsd } }`. [`examples/any-kernel.ts`](../examples/any-kernel.ts) runs one test on both.

rekernel's own kernel stays the default, because it is faster. Two machines start in 0.13 seconds with it, in 2 with Linux and in 5 with FreeBSD. Computing takes 2.6 and 4.7 times as long ([all numbers](CLAIMS.md#what-it-costs)).

## Make the folders

In `engine/library`. Each script starts with what it needs installed.

```sh
REKERNEL_KERNEL=path/to/rekernel-kernel.wasm kernels/linux/build.sh   out/linux      # about 15 minutes on 4 cores
                                             kernels/freebsd/build.sh out/freebsd    # about 2 minutes, downloads 187 MB
(cd out && sha256sum -c --ignore-missing ../kernels/SHA256SUMS)
```

## What is different

| | rekernel's own | Linux 7.3.4 | FreeBSD 14.5 |
|---|---|---|---|
| `rules`, `compiled`, `watch.compare`, `watch.layer` (Bloodline) | yes | no | no |
| callers in a profile | yes | with frame pointers, or in Go | the same |
| `/data` | ext4 | ext4 | UFS |
| programs | Linux | Linux | FreeBSD |
| browser, Workers | yes | no | no |

- These four throw `Unsupported` before anything runs. `kernel.lacks` and `kernel.differs` have the details.
- Without frame pointers a profile leaves out callers and doesn't say so. Build C with `-fno-omit-frame-pointer`.
- FreeBSD's UFS never asks the disk to flush, not even for `fsync()`. So a power cut can lose any write that is still in the disk's cache, and `unflushed()` counts them all. `powerCut(name, { mode: "keep" })` is a disk without a cache. The power cuts on [the FreeBSD page](../../multi-os/freebsd/README.md) are on such a disk, so their results differ.
- A machine is up after about 83 ms (Linux) or 204 ms (FreeBSD) of virtual time, not 2.2. Wait for an event, not for a time.
- On FreeBSD `/tmp` takes at most half of the memory. End a machine with `halt -lqpn`: a plain `halt` waits for a key.

## What stays open

- A hostile guest can take more of your computer than its `memory`: as much again for disk writes under way, twice the size of its disks, and 64 MB of network frames. With a long network delay, or in a world of one machine, the frames can be more: another 64 bytes for each nanosecond that they wait. Set a limit of your own for the process.
- Don't load snapshots from others. A changed one can write over the simulated computer's memory, not your process's.
- Tested on one x86-64 computer in Node, with 20 seeds for each kernel. One CPU in each machine.

[What was tested](CLAIMS.md). [How to change it, or add a system](DEVELOPING.md).

# Related projects

rekernel's library runs on the kernel of [unkernel](https://github.com/pithings/unkernel), with our patches. The others were read in December 2026 on their own pages. None of them was measured here, and only QEMU was run, to [compare our processor with it](../engine/multi-os/CLAIMS.md).

| | Runs | On | Repeats by | Also has |
|---|---|---|---|---|
| **rekernel** | arm64 Linux programs on unkernel's Linux, or unmodified arm64 Linux and FreeBSD kernels and illumos's arm64 port | Node, no special rights; the library also in `workerd` | computing the run again from its seed | forks, faults; the library also several machines in one run |
| [Antithesis](https://antithesis.com/blog/deterministic_hypervisor/) | several containers in one virtual machine | its own hypervisor on Intel processors, as a service | the same | faults, forks, a guided search |
| [OpenThesis](https://github.com/openthesis/openthesis) | containers | Linux with KVM; a slower mode uses unmodified QEMU | the same. With KVM, fully only with a patched host kernel | faults, forks, a guided search, shrinking |
| [Rewind](https://rewindvm.dev) | x86-64 Linux programs | Linux with KVM | the same | stepping back and forth, gdb, forks |
| [Bedrock](https://brink.dev/blog/2026/06/25/bedrock-deterministic-hypervisor/) | Linux of certain versions | certain Intel processors | the same | forks |
| [QEMU](https://qemu.readthedocs.io/en/master/system/replay.html) | whole systems of about 16 architectures | most computers | recording what comes from outside, and replaying it | snapshots, gdb, stepping back |
| [Simics](https://intel.github.io/tsffs/simics/simics-user-guide/sim-time.html) | whole systems and networks of them | see its pages | simulating everything | checkpoints, stepping back |
| [Shadow](https://shadow.github.io) | Linux programs as processes, on a simulated network | Linux | computing the simulation again | thousands of processes in one network |
| [Hermit](https://github.com/facebookexperimental/hermit) | x86-64 Linux programs, on your kernel | x86-64 Linux | computing the run again; also records | thread orders from a seed, gdb |
| [rr](https://rr-project.org) | processes, on your kernel | Linux, on x86 and some ARM processors | recording | gdb, stepping back, a mode that varies thread orders |

Others run whole systems in a browser: [v86](https://github.com/copy/v86) emulates a 32 bit PC and boots Linux, FreeBSD and Windows, and [container2wasm](https://github.com/container2wasm/container2wasm) turns a container image into a WebAssembly module, with Bochs, TinyEMU or QEMU inside. Their pages say nothing about repeating a run exactly. They have what is missing here: v86 a screen and a compiler for hot code, and container2wasm x86-64 programs.

Those that run programs directly on the processor should be much faster. [FoundationDB](https://apple.github.io/foundationdb/testing.html) and [TigerBeetle](https://docs.tigerbeetle.com/concepts/safety/) are written to run in simulators of their own.

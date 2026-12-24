# What it can't do, and doesn't see

A run that passes says something about what was tried and seen, and nothing about the rest.

**Machines**
- One CPU each. Threads take turns and never run at the same moment. Bugs that need two cores or weak memory ordering can't show.
- arm64 Linux programs, on one kernel: Linux 7.3.4. Missing are IPv6, `io_uring`, `bpf`, `perf_event_open` and any GPU. A program that asks for one is told so, as on any Linux built without it.
- About 100 million instructions a second. Servers that mostly wait do well, compilers don't.
- Programs in `compiled` are C programs compiled from source with our C library, without threads, `fork` or signal handlers. Comparisons and profiles don't show them. [Their page](https://github.com/ivarvong/rekernel/tree/main/engine/aot) has the whole list.
- Root file systems and files live in memory, at most 4 GB. Devices and pipes in a `root` archive are left out, and extended attributes too. The empty disk has 1 GiB.
- Machines reach each other and nothing else. For a service outside, put a stand-in for it on a machine.
- Every instruction takes one nanosecond, and most work of the kernel none. So a bug that depends on how long computing takes on real hardware may not show, and a measured speed means nothing.

**Events**
- There are about 200 system calls whose data is known. Others, such as `sendmmsg` and `process_vm_writev`, show as `call_269` with their arguments and `noData`, and are counted in `world.unseen`.
- They show system calls, not memory. What programs do in shared memory or in files mapped to be written shows in no event. `world.unseen` and the report count such mappings (but not one that is mapped read-only and made writable afterwards), and data that moved by `sendfile`, `splice` or `copy_file_range`.
- A call is reported when it ends. One that never does isn't: `world.waiting` has it, until its thread is killed.
- Output is told line by line. What a program prints without a newline at the end waits for one.
- A file has the name that it was opened with, even if it, or a folder above it, was renamed since.
- A world can only stand where a program asks the kernel for something. In a stretch of pure computing, `run({ until })` goes on to its end, and `rewind()` to its beginning. With several machines, it stands where a window of the network ends, up to one latency (the shortest of all links) before.
- A machine in which a process is stopped (SIGSTOP) can't be copied: `SnapshotRefused`, until the process goes on or ends.
- Data over `watch.data` bytes is cut, and `cut` says by how much.
- `watch.compare` sees comparisons in the program's own file, not in shared libraries, nor in code that a JIT makes.
- A profile counts instructions of programs, and not time. The kernel's work and waiting aren't in it. For programs that switch stacks by themselves, other than those of Go, the callers can be wrong, and after a `longjmp()` or an exception they sometimes are.
- `world.events` keeps the newest 100,000. Properties and `on()` see all.

**Search**
- `explore` tries seeds one after the other. It doesn't learn from them, and rare bugs need many.
- Interruptions come at random instructions, more often and longer than on a real computer. A failure is something that can happen; how often it happens here doesn't tell how often it will in production.
- All seeds share the boot and what `setup` did.
- A test that never ends isn't stopped as long as its world moves on: give its loops a limit in `world.t`.
- A power cut loses, keeps or tears (by 512-byte sectors) each unflushed write on its own. Only what ext4 can't mount without, its superblocks and the mark of a mount (`mmp`), is never torn: ext4 counts on disks that write 1024 bytes at once. On a disk that promises only 512, a cut can ruin the file system, and here it never does. Real disks have other habits as well.

**Trust**
- Replay has been tested on x86-64 with V8 (Node 24, `workerd`). An ARM computer should give the same runs. We haven't tried one, nor another JavaScript engine.
- The browser version hasn't been opened in a browser. Its code runs in our tests with only what browsers offer, on the engine of Chrome.
- It hasn't run on Cloudflare's network.
- A machine can use all of its memory and your CPU, and `exec` runs what you give it. The guest can only call the functions that the kernel imports, but this hasn't been reviewed as a sandbox for hostile code.

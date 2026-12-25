# What it can't do, and doesn't see

A run that passes says something about what was tried and seen, and nothing about the rest.

**Machines**
- One CPU each. Threads take turns and never run at the same moment. Bugs that need two cores or weak memory ordering can't show.
- arm64 programs. On rekernel's own kernel they are Linux's, and it is Linux 7.3.4. Missing from it are IPv6, `io_uring`, `bpf`, `perf_event_open` and any GPU. A program that asks for one is told so, as on any Linux built without it. Unmodified Linux and FreeBSD kernels run too, in Node only, and are slower ([how to](https://github.com/ivarvong/rekernel/tree/main/engine/library/kernels)).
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

**Rules for system calls**
- They are a tool for tests, and not a sandbox. rekernel's own init runs without rules, and root in the guest can change it. We know the ways round that follow. There may be more: our two rounds of attacks found nine each.
- A rule is about a call, and not about what a program achieves with it. Deny groups, or allow a list and deny the rest. `CALLS.around` has the calls that do the work of others. One of them is `io_submit`: it reads, writes and flushes files, and shows no file name to a rule. So next to a rule about `CALLS.sync` put `{ call: CALLS.around, error: "ENOSYS" }`. A write to a file opened with `O_DSYNC`, or with `RWF_DSYNC`, flushes too. Our Linux has no `io_uring`.
- **Files go by name.** These give a file another name: a link, `/proc/self/root`, `/proc/self/cwd` and `/proc/self/fd/N`, a mount, `chroot`, and a folder above it that is renamed. A rule about `/box/**` instead of `/box/secret` also stops the mount, the `chroot` and the renaming. The disk can be read as `/dev/wda`.
- A descriptor that came over a socket, from `open_tree`, `open_by_handle_at` or `pidfd_getfd`, or with an event of `fanotify`, has no name here, and what is opened relative to it neither. `world.unseen` counts those. Threads of one process that have a current folder or descriptors of their own (`unshare`) are taken for one. If two threads make a child at the same moment and wait for it (`vfork`), each with other flags, it isn't known which child shares the folder or the descriptors with its parent.
- **Programs go by name too,** as seen from the program's own root. A copy, a hard link, a renamed file, a bind mount and a program in memory (`memfd`) are other programs. `children: true` holds for whatever a program starts, but not for what the kernel starts, such as the program in `core_pattern`.
- `ENOENT` for `/bin/sh` doesn't stop a script that begins with `#!/bin/sh`: the kernel opens that by itself, as it does the loader of shared libraries.
- `address` knows IPv4. `0.0.0.0` is the machine itself for Linux. A connected socket sends without naming an address, a raw socket (`SOCK_RAW`) writes the port into its data, where no rule looks, and a packet socket (`AF_PACKET`) sends whole frames. `{ call: "socket", args: [, { mask: 15, is: 3 }], error: "EPERM" }` refuses the first kind, and `args: [17]` the second.
- **What a call points to is looked at just before the kernel reads it.** These can change it in between: a debugger in the guest (`ptrace`); a seccomp filter of the program that has another thread decide, which `{ call: "seccomp", args: [, { mask: 8, not: 0 }], error: "EINVAL" }` refuses; and another thread, for the later messages of a `sendmmsg`, the options and the folder of `mount` and the first name of `move_mount`. A filter that answers a call by itself is no way round: a call has only opened, closed or moved something if the kernel has run it.
- `setRules()` doesn't end a call that already waits. If a signal, a snapshot or a branch interrupts it, the new rules decide when it is made again.
- With a rule about files or addresses, the kernel first brings in what a call points to. So a call with two mistakes can say `EFAULT` where it said another error before, such as `EINVAL`. Calls that work don't change.
- A program can tell that it isn't the kernel that answers: a debugger, `/proc/PID/syscall` and a seccomp filter of its own see the number -1.
- A program that goes back to the same call from within a signal handler has it counted once, for `skip` and `times`.
- `clock_gettime` can be faked, and the processor's counter register can't.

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
- Load only snapshots that you made. The hash in one shows damage, not a change on purpose. On unmodified kernels, a changed one can write anywhere in the memory of its simulated computer. It can't reach the memory of your process.
- A machine can use all of its memory and your CPU. With a long network delay, its frames on their way can fill your memory, too. `exec` runs what you give it. The guest can only call the functions that the kernel imports, but this hasn't been reviewed as a sandbox for hostile code.

# Rules for system calls, from outside

The host sees each system call of a guest's program before the guest's kernel does, and decides: let it go, answer with an error, answer with a made-up result, or end the program. The kernel isn't told of a call that was answered. It works on FreeBSD 14.5 and on Alpine's Linux 7.3.11, both unmodified, and nothing is added to the guest. A first version: `filter.patch` changes a copy of the machine, and the machine that is released stays as it is.

```js
import { Filter } from "./filter.mjs";
new Filter(machine, "linux", {
	fsync: (c) => c.fail("EIO"),
	openat: (c) => c.text(1) === "/data/secret" ? c.fail("ENOENT") : c.go(),
	getppid: (c) => c.reply(1),
	reboot: (c) => c.end(1), // the program ends here
});
machine.run(1e12); // as before
```

`"*"` is a rule for every call without one of its own. `c.args` holds the arguments, `c.bytes(address, n)` reads the program's memory and `c.write(address, bytes)` fills in a made-up result.

## Can it see and filter all system calls?

**At the instruction, yes.** On arm64 a program has one way into the kernel on purpose, `svc`, and the machine stops there. We denied and faked every number from 0 to 1022 and seven larger ones on both systems, `exit` and the return from a signal handler included, and looked at all registers afterwards. That covers all 326 calls that this Linux has and all 429 of FreeBSD's, by the tables in the kernels' own memory. FreeBSD's `syscall()` and `__syscall()`, which carry the number in the first argument, are looked through. Both kernels can count calls themselves, and their counts equal ours.

**But not everything that a program gets done is a system call of that name.** Tested, and missed by a plain rule:

| What | Where | What helps |
|---|---|---|
| The time. The C library reads it from a page that the kernel shares, so `date` doesn't call `clock_gettime` | both | `{ clock: "calls" }` strikes that page from the list that each new program gets, and then `date` asks. The counter register can still be read |
| io_uring opens and reads files without `openat` or `read` | Linux | a rule that refuses `io_uring_setup` |
| A debugger in the guest changes a call after our look | Linux | a rule for `ptrace` |
| A Linux program under FreeBSD's `linux64` has Linux's numbers | FreeBSD | refuse `kldload`; the filter doesn't tell the two apart |

A rule about a file has to name every call that opens one (`openat2`, `execve`, and more), and compares the text as the program wrote it: links, `..` and `/proc/self/root` are other texts for the same file. Another thread can change the text after our look. We didn't manage it in 20,400 tries, but nothing prevents it. So take this for tests and for watching. It isn't a wall against hostile code.

## Care

- A refused `exit` returns, and few programs expect that. A refused return from a signal handler leaves the program lost: on Linux it goes round in a loop.
- A call that the kernel makes again after a signal stops here again, as a new call. A rule that counts has to know that.
- If a rule reads memory that isn't there yet, the program takes the page fault first, and the kernel brings the page. At a bad address it therefore dies, where the kernel would have answered `EFAULT`. The same goes for `c.write()`: made-up data that is longer than the program's memory there ends it.
- The rule gets numbers and bytes. Structures (`sockaddr`, `iovec`, `ioctl` data) aren't decoded, and it sees the call, not the kernel's result. `watch()` in the machine shows results.
- A debugger in the guest that steps through a program on Linux gets one stop less for an answered call than for a real one, because Linux adds a stop of its own at the end of each call.
- `svc 1` is a call for Linux and an illegal instruction for FreeBSD, and the filter does the same.
- No 32 bit programs: both kernels have a second table for them, but this processor's ID register says that it has no 32 bit mode, and both refuse to start one.

## Replay and cost

With the filter off, a run ends in the same bytes as on the released machine, from power on. It also does when every call stops and is let go. With rules, the same seed gives the same bytes, in one go, in pieces, and from a snapshot in the middle. What a rule remembers in JavaScript isn't in the snapshot: the host has to keep it.

A stop costs about 1 to 2 microseconds (on Linux 200,000 calls take 0.5 s, and 0.8 s when all stop). A call that no rule names costs nothing that we could measure, nor does an ordinary shell script with every call stopped. An answered call is cheaper than a real one.

## Run it

`sh setup.sh FOLDER` downloads and builds everything (no kernel is compiled), then `FILTER_DIR=FOLDER node test.mjs` and `node cost.mjs`. Commands and results: [CLAIMS.md](CLAIMS.md). Tried in Node on x86-64 only.

## Into the shared API

`../library` is getting pauses for the host (`host.rs`, still in work), and its pause at a call comes just after the exception was taken. An answer needs it just before. So: ask in `Cpu::trap` before `enter`, as `stops()` does here, make the wait one more reason in `Host::pause`, and keep `release`, `answer`, `reach` and `poke` as they are. The bit for each number would also make its watching cheaper.

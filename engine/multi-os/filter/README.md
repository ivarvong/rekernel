# Rules for system calls

You see each system call of a program before its kernel does, and decide: let it go, answer with an error or a made-up result, or end the program. It works on FreeBSD 14.5 and on Alpine's Linux 7.3.11. Both are unmodified, and nothing is added to them.

It is a first version, for tests and for watching. It isn't a sandbox.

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

`sh setup.sh FOLDER` downloads and builds everything. Then run `FILTER_DIR=FOLDER node test.mjs`. It has run in Node on x86-64 Linux only. It uses a copy of the machine, changed by `filter.patch`.

## Can it see and filter all system calls?

Yes. We denied and faked all 326 calls that this Linux has and all 429 of FreeBSD's. Both kernels can count calls themselves, and their counts equal ours.

But a program can get some things done without the call that you expect. A plain rule misses these:

| What | Where | What helps |
|---|---|---|
| The time. The C library reads it from a page that the kernel shares, so `date` doesn't call `clock_gettime` | both | `{ clock: "calls" }` strikes that page from the list that each new program gets, and then `date` asks. The counter register can still be read |
| io_uring opens and reads files without `openat` or `read` | Linux | a rule that refuses `io_uring_setup` |
| A debugger in the guest changes a call after our look | Linux | a rule for `ptrace` |
| A Linux program under FreeBSD's `linux64` has Linux's numbers | FreeBSD | refuse `kldload`; the filter doesn't tell the two apart |

A rule about a file has to name every call that opens one (`openat2`, `execve`, and more). It compares the text as the program wrote it: links, `..` and `/proc/self/root` are other texts for the same file. Another thread can change the text after our look. We didn't manage it in 20,400 tries, but nothing prevents it.

## Care

- A refused `exit` returns, and few programs expect that. A refused return from a signal handler leaves the program lost: on Linux it goes round in a loop.
- A call that the kernel makes again after a signal stops here again, as a new call. A rule that counts has to know that.
- If a rule reads memory that isn't there yet, the program takes the page fault first, and the kernel brings the page. At a bad address it therefore dies, where the kernel would have answered `EFAULT`. The same goes for `c.write()`: made-up data that is longer than the program's memory there ends it.
- The rule gets numbers and bytes. Structures (`sockaddr`, `iovec`, `ioctl` data) aren't decoded, and it sees the call, not the kernel's result. `watch()` in the machine shows results.
- A debugger in the guest that steps through a program on Linux gets one stop less for an answered call than for a real one, because Linux adds a stop of its own at the end of each call.
- `svc 1` is a call for Linux and an illegal instruction for FreeBSD, and the filter does the same.
- No 32 bit programs: both kernels have a second table for them, but this processor's ID register says that it has no 32 bit mode, and both refuse to start one.

## Replay and cost

With the filter off, or when every call stops and is let go, a run ends in the same bytes as on the machine without it. With rules, the same seed gives the same bytes, also from a snapshot in the middle. What a rule remembers in JavaScript isn't in the snapshot: keep it yourself.

A stop costs about 1 to 2 microseconds. A call that no rule names costs nothing that we could measure.

[CLAIMS.md](CLAIMS.md) has the commands and results.

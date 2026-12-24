# How this was built

I built this with Claude. It wrote the code, the tests and most of the docs. I chose what to build.

The first commit of the runtime and the merge of the library are about 27 hours apart, on December 23 and 24, 2026 (UTC). Linux in WebAssembly existed before that: [unkernel](https://github.com/pithings/unkernel), and my fork of it.

Claude also made claims about its work that sounded right and were wrong. Most of this page is about those, and how they were caught.

## The setup

Each part had its own Claude session: the runtime, the tracing, the library, the compiler for C programs, the whole computer with FreeBSD and Linux, the front page. Two more sessions only judged:

- **The attacker** tried to break the claims. It decided what each claim had to survive before it saw any result, and had to show a failing case for whatever it refuted. It reported ten times before the library was merged, and more often since.
- **The reviewer** read each pull request, reran most of its commands and merged it.

The main promise is that the same seed gives the same run. The attacker's first 900 or so tries found no difference, and none was found later. That was with V8 on x86-64 computers. Things around it did break: a copy of a world lost its network faults, profiling changed the run that it measured, and after a snapshot that the runtime had refused, a run couldn't be replayed. Those are fixed.

## What went wrong

**Tests passed because nothing had happened.** The etcd test said PASS for a run in which all 1,971 reads were refused. No read, so no wrong read. A model of etcd that never flushed to disk passed the power cut test, 3 times out of 3. The attacker found both by breaking the thing under test. Now a pass needs, for every fault, an answer that could have failed. Anything else is "inconclusive". That isn't enough: of 30 other broken versions, 8 still passed afterwards, and a few do today.

**A comparison never tested the fix.** The first [SQLite demo](../demo/README.md#sqlite) damaged the database in 48 of 100 runs, and in 0 of 100 with a newer SQLite that has the fix. But the newer program ignored the library that was packed for it, and never got to the race. The reviewer missed this. So did the attacker, at first. The demo now runs one build with the fix on and off: 68 of 100 seeds reach the race, 52 are damaged without the fix and 0 with it.

**A "hard" test set had no hard cases.** In a side experiment, Claude rebuilt a small server from traces of its behavior and scored 2,500 of 2,500 on the hard set. Those 2,500 were ordinary cases: the script printed them first, and the hard ones after them. On the 625 real ones, two rebuilt servers got 67% and 72%. The attacker had confirmed the same mistake in an earlier round, because it checked the numbers and not the cases.

**A search was good only at what it was tuned on.** It followed rare events to find bugs in etcd's Raft library. On one of the two planted bugs that it was tuned on, it needed about 28 times less work than random runs, a rough number, since random runs found that bug in only 1 of 20 searches. On three real bugs that it hadn't seen, it was level with random on one and slower on another, and neither found the third.

**A speed-up let one process read another's memory.** The whole computer keeps translated addresses when Linux switches between processes. It decided whose an address is by the wrong bit, so a program that put a tag in its pointers read other programs' memory: 199 of 200 tries on Alpine's kernel. Every seed had replayed, because replay repeats a wrong answer as faithfully as a right one, and FreeBSD, Redis and SQLite had run without a complaint. The attacker found it by holding the processor against Arm's manual and not against programs. [What checks it now](../engine/multi-os/linux/README.md#a-fault-that-was-here).

**An optimization worked and didn't help.** In an earlier project, in November, the busiest parts of `jq` were translated ahead of time. That gained 7 percent at most, near the noise. Linking the parts together made it [4 to 7 percent slower](https://github.com/ivarvong/unkernel-worker/blob/main/hillclimb/README.md) than without any of it. Compiling `jq` itself for WebAssembly did work: 1 MB went [from 2.85 s to 0.086 s](https://github.com/ivarvong/unkernel-worker/tree/main/experiments/kwnative-prod). A Linux container on another computer took 0.043 s. That was in the earlier project too, and it needs the program's source.

## What to copy

1. **Let one session build and another only attack.** Give the attacker the claims and the code, and let it set its own bar first.
2. **Make every claim a command,** with its seeds and counts.
3. **Break it on purpose.** Plant a fault and see the check fail. Then use faults that nobody has seen: tests that had been improved until they caught 38 of 43 planted bugs then caught 8 of 45 new ones. (Nine of the others do no harm.)
4. **Set the bar before the run,** and report a miss as a miss. One asked for 120 of 129 and got 119.
5. **Open ten test cases and read them.** A score doesn't say what was tested.
6. **Ask what the model already knows.** 13 of 14 rebuilt copies of known programs passed. So did 6 of 7 made by sessions that had hardly seen the programs run.
7. **Give your docs to a reader who has nothing else.** Six sessions built something from the library's pages alone. What they ran into became the next list of fixes.
8. **Find one check that everything has to pass.** Here it is a hash of the whole machine after a run. A forgotten clock or random number changes it.

## What this doesn't show

- **The attacker is Claude too,** and can miss what the builder missed. There has been no outside review.
- **The total cost isn't known.** The experiments with rebuilt programs took at least 50 million tokens. Nobody counted the rest, or my hours.
- **You can't check all of it from here.** The claims for [the runtime](../engine/machine/CLAIMS.md), [the tracing](../engine/trace/CLAIMS.md), [the compiled C programs](../engine/aot/CLAIMS.md) and [the whole computer](../engine/multi-os/CLAIMS.md) come with commands. The attacker's notes, the etcd tests, part of the experiments' data and the history of the code aren't in this repository, so the dates and earlier versions on this page can't be checked.

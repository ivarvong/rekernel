# What stays the same

**Runs.** `RUN` is a number, now 1. Two versions of `rekernel` with the same `RUN` and the same version of `rekernel-kernel` turn the same machines, seed and calls into the same run, to the last byte of memory. If a change alters any run, `RUN` goes up, and that is a minor version before 1.0 and a major one after. Recorded runs in our tests guard this, and changes planted in the code check that they notice.

To keep seeds good for years, fix both versions in your lockfile.

**Recipes and snapshots** carry `RUN`, the kernel, and a hash of the machines: their files, disks, memory, environment, `run`, faults, rules, and the network. If one of these differs, `replay()` and `loadSnapshot()` throw `Mismatch`. A replay also checks how far the machines are at each step, and the digest at the end.

They can't see your own code. A **seed** in `explore` or `show` leads to the same run only while `setup` and `test` do the same with the world. If you change them, or they depend on the clock, `Math.random()` or a service, use the recipe: it has what they did, and not how they decided it.

**Kernels that nobody has changed** (`kernels/`) are part of a run too: `recipe.kernel` has a hash of the whole folder, so a recipe or a snapshot made with another build of it is refused. What is in `kernel.json`, and the texts in `kernel.lacks` and `kernel.differs`, may change in any version. The names of the settings in them don't.

**Watching** never changes a run. Two worlds that differ only in `watch` have equal digests.

**Names.** The names of 0.1 are settled. What `rekernel` and `rekernel/cloudflare` export, and the command's options and exit codes, follow semantic versioning. Before 1.0, a minor version may change them, and says so. New types of events, new fields and new system calls with a name don't count as a change, so let your code pass over what it doesn't know. What is inside a recipe's `steps`, a `Snapshot` and the state of `writes()` can change in any version. Anything else in the package may change at any time. The text of messages and of `explain()` isn't part of it: use the fields.

**Node.** 24.20 or later. Workers with `compatibility_date` 2026-12-01 or later.

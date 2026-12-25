// SPDX-License-Identifier: MIT
// Tests that ask for something that a kernel doesn't have, each with the reason. test/on.ts reads it: a test that fails and isn't here is a mistake, and so is one
// that is here and passes. "*" at the end of a name stands for the rest of it.
/** Files that aren't about a kernel. */
export const ELSEWHERE: Record<string, string> = {
	readme: "what the front pages print, which is on rekernel's own kernel",
	browser: "the bundle for a browser, which has rekernel's own kernel in it",
	build: "the package and its types",
	"durable-object": "a bundle for Workers, which has rekernel's own kernel in it",
	rules: "rules, which only rekernel's own kernel has (Kernel.lacks). That the others refuse them is in kernels.test.ts",
	"node-ci": "the packages in Node, a browser's worker and workerd, with rekernel's own kernel",
	kernels: "the tests for every kernel, which have nothing to leave out: node test/kernels.test.ts",
};
/** And files that ask nothing of FreeBSD. */
export const NOT_FREEBSD: Record<string, string> = { runs: "runs that are kept to be compared with, all with BusyBox's programs. That a run is the same again on FreeBSD is in kernels.test.ts and same.test.ts",
	paged: "its commands are those of BusyBox and Linux's /proc. Snapshots that are read as needed, and memory that is used again, are in kernels.test.ts, too",
};
const COMPARE = "watch.compare: only the observer inside rekernel's own kernel sees comparisons (Kernel.lacks)";
const RULES = "rules: only rekernel's own kernel can answer a call in place of the kernel (Kernel.lacks)";
const JIT = "jit: a setting of the machine that rekernel's own kernel runs on (Kernel.lacks)";
const INSIDE = "it uses the class Machine or its observer without the library, and that class runs rekernel's own kernel only";
const REFUSED = "a snapshot of such a kernel is never refused, so there is no refusal to repeat (Kernel.differs)";
const FRAMES = "its programs have no frame pointers, by which callers are found on such a kernel (Kernel.differs). The same with frame pointers is in kernels.test.ts";
const BUSYBOX = "it needs BusyBox, or a program written for Linux";
const FLUSH = "FreeBSD's UFS doesn't ask the disk to flush for fsync() or sync (Kernel.differs)";
export const KNOWN: Record<string, Record<string, string>> = {
	linux: {
		"profile: one sample in so many instructions, also of a loop that is as long, and it says what a Go program does on its stacks": FRAMES,
		"profile: every instruction counts once, where it ran, with the calls that led there": FRAMES,
		"profile: a program that starts another, and names from a library, its file, or none": FRAMES,
		"profile: the child of a fork or a vfork has the calls around it, and names are UTF-8": FRAMES,
		"api: a comparison has both values and its place": COMPARE,
		"examples: trace.ts sees gunzip ask for the first bytes of a gzip file": COMPARE,
		"paged: compiled code does what interpreted code does, in the same virtual time": JIT,
		"examples: rules.ts: each rule answers once, and the program hears of it": RULES,
		"readers: comparisons name the thread, whatever the watcher started from, and stand between the right events": COMPARE,
		"copies: a machine without a world, idle for two hours, with an observer that nobody asks: it hears of the end all the same": INSIDE,
		"copies: an observer of a copy still knows which program started one that runs, if the first has ended": INSIDE,
		"copies: a snapshot that was refused is part of the run: it takes time, and a replay asks again": REFUSED,
	},
	freebsd: {
		"api: files that are many or large fit, and if they don't, that is said": "its files are on a disk, so the ones of this test fit in 100 MiB",
		"profile: a stripped Go program with C code before its own has the right names, and a name ends where its section does": "it is about the ELF files that Go makes for Linux, and runs no machine",
		"api: `run` starts again after a power cut, and the disk keeps what was flushed": FLUSH,
		"more: writes(): a write is safe once a flush that began after it has succeeded": FLUSH,
		"readers: writes(): a file that is renamed while it is open, and the directory that has to be flushed": FLUSH,
		"readers: only a file on the disk can be safe": FLUSH,
		"api: a root file system from a tar archive": BUSYBOX,
		"readers: a root keeps owners, times, modes and hard links, and says what it can't do": BUSYBOX,
		"readers: a root whose archive has names that aren't ASCII, and a program's capabilities as bytes": BUSYBOX,
		"profile: every instruction counts once, where it ran, with the calls that led there": BUSYBOX,
		"profile: one sample in so many instructions, also of a loop that is as long, and it says what a Go program does on its stacks": BUSYBOX,
		"profile: the samples of a program are the same whoever else is looked at": BUSYBOX,
		"profile: a program that starts another, and names from a library, its file, or none": BUSYBOX,
		"profile: the child of a fork or a vfork has the calls around it, and names are UTF-8": BUSYBOX,
		"profile: mistakes are said": BUSYBOX,
		"profile: the command writes one": BUSYBOX,
		"api: a comparison has both values and its place": COMPARE,
		"examples: *": "each example brings a program that is built for Linux. any-kernel.ts and three-kernels.ts are the ones for FreeBSD",
		"readers: comparisons name the thread, whatever the watcher started from, and stand between the right events": COMPARE,
		"copies: a machine without a world, idle for two hours, with an observer that nobody asks: it hears of the end all the same": INSIDE,
		"copies: an observer of a copy still knows which program started one that runs, if the first has ended": INSIDE,
		"copies: a snapshot that was refused is part of the run: it takes time, and a replay asks again": REFUSED,
	},
};

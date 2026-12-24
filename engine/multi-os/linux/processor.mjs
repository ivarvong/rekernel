// SPDX-License-Identifier: MIT
// node processor.mjs [KERNEL...]: do processes keep to their own memory, and do debuggers work?
// guest/spaces.c: processes with different memory at the same addresses, by plain and tagged pointers.
// ../machine/attack/linux/init.c: the attacker's test, as the first program. guest/reuse.sh: programs from a disk, their pages used again and again.
import { Machine, image } from "./host.mjs";
const kernels = process.argv.length > 2 ? process.argv.slice(2) : ["virt", "alpine"]; let bad = 0;
const say = (k, what, ok, line) => { bad += !ok; console.log(`${ok ? "ok " : "BAD"} ${k}: ${what}${ok ? "" : `\n    ${line}`}`); };
// hidden: while a program runs, the exception vectors are in the small page at the top that arm64 Linux leaves mapped
const run = (img, seed = 1) => { const m = Machine.boot(seed, img); m.until("up:"); for (let i = 0; m.x.reg(33) && i < 1e6; i++) m.run(Number(m.x.vtime()) + 500); const hidden = BigInt.asUintN(64, m.x.reg(39)) >> 40n === 0xffffffn; m.run(6e10); return { lines: m.console.split(/\r?\n/), off: m.why === "power off", hidden }; };
const clean = (l) => /^spaces/.test(l) && !/ (?!0\b)\d+(?= |$)/.test(l.replace(/^spaces \d+ processes, \d+ rounds:/, ""));
for (const k of kernels) {
	for (const [dtb, what] of [["processor", ""], ["processor-kaslr", ", kernel hidden from programs"]]) { const { lines, off, hidden } = run(image(k, "processor", dtb)), s = lines.filter((l) => l.startsWith("spaces")); say(k, `240 processes, each sees only its own memory${what}`, off && hidden === (what !== "") && s.length === 2 && s.every(clean), [`hidden: ${hidden}`, ...s].join("\n    ")); }
	const { lines, off } = run(image(k, "gaps")), at = (n) => lines.filter((l) => l.startsWith(`${n}.`)); const one = (n, what, re) => say(k, what, off && at(n).length > 0 && at(n).every((l) => re.test(l)), at(n).join("\n    "));
	one(1, "single step, as gdb uses it", /: works$/); one(2, "hardware breakpoints and watchpoints, as gdb uses them", /works$/); one(3, "a crooked stack pointer gets SIGBUS", /Bus error/); one(4, "a 2 MB page ends as a whole", /written; after MADV_DONTNEED 0 .*munmap 0 can/); one(5, "tagged pointers read only their own process", /: 0 of 200 reads in the parent and 0 of 200 /);
	if (k === "alpine") one(6, "a uprobe, as perf uses it", /: 10 hits, the program ended well/); // virtconfig leaves uprobes out
	if (k === "virt") { const { lines, off } = run({ ...image(k, "reuse"), disk: image(k, "reuse").disk ?? `${process.env.LINUX_DIR ?? "/tmp/rekernel-linux"}/disk.img` }), h = lines.filter((l) => /^[0-9a-f]{32} /.test(l)), s = lines.filter((l) => l.startsWith("spaces")); say(k, "programs from a disk, after their memory was used for other files", off && h.length === 6 && new Set(h).size === 1 && s.length === 6 && s.every(clean), lines.slice(-30).join("\n    ")); }
}
console.log(bad ? `${bad} BAD` : "all ok"); process.exitCode = bad ? 1 : 0; // not process.exit(): in Node 24 that can wait for ever for a compiler thread

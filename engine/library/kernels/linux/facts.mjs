// SPDX-License-Identifier: MIT
// kernel.json: what rekernel has to know about a Linux kernel, from its System.map and from offsets.c compiled with its own headers and configuration.
//   node facts.mjs System.map offsets.s NAME Image > kernel.json
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
const [map, offsets, name, image] = process.argv.slice(2), symbols = new Map(readFileSync(map, "utf8").split("\n").filter(Boolean).map((l) => { const [a, , n] = l.split(" "); return [n, `0x${a}`]; }));
const at = (n) => symbols.get(n) ?? (() => { throw new Error(`this kernel has no ${n}`); })();
console.log(JSON.stringify({
	os: "linux", name, files: { machine: "machine.wasm", kernel: "Image", initrd: "programs.cpio" }, sha256: createHash("sha256").update(readFileSync(image)).digest("hex"),
	args: ["console=ttyAMA0", "quiet", "nokaslr", "panic=-1", "rdinit=/init"], memory: 160, least: 96, programs: [],
	hooks: { exit: at("do_exit"), fork: at("wake_up_new_task"), exec: at("finalize_exec"), panic: at("vpanic") },
	// drivers/char/random.c: base_crng begins with its key, 32 bytes, and the number of times that it was filled. Everything else that gives random numbers draws anew when that number changes.
	// Programs that draw without a system call (vDSO: Go's crypto/rand, new C libraries) look at a number of their own, struct vdso_rng_data begins with it.
	pool: [{ at: at("base_crng"), bytes: 40 }, { at: at("vdso_k_rng_data"), bytes: 8, through: 0 }],
	symbols: { __entry_task: at("__entry_task") },
	offsets: Object.fromEntries([...readFileSync(offsets, "utf8").matchAll(/->(\S+) \$?(\d+) /g)].map((m) => [m[1], Number(m[2])])),
}, null, "\t"));

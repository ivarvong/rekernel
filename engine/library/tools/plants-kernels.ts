// SPDX-License-Identifier: MIT
// Mistakes planted in what runs unmodified kernels: does test/kernels.test.ts notice?
//   node tools/plants-kernels.ts LINUX-FOLDER FREEBSD-FOLDER [name or share such as 0/3]
// Those in the machine itself need rustup: the machine is compiled for each. "check": only that each still fits the code.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const engine = fileURLToPath(new URL("../../", import.meta.url)), M = "machine/src/whole.ts", O = "trace/src/outside.ts", F = "trace/src/freebsd.ts", G = "library/src/guest.ts", K = "library/src/kernels.ts";
const V = "src/virtio.rs", S = "src/state.rs", D = "src/state_devices.rs", H = "src/host.rs", U = "src/cpu.rs", L = "src/lib.rs";
type On = "linux" | "freebsd" | /** Drivers without a kernel: kernels/hostile.c. */ "bare";
/** This one changes nothing that a caller sees, so no test may fail: the library asks once more which programs were wanted. It only costs time. */
const MORE_WORK = "calls of every program are looked at";
const plants: [name: string, file: string, from: string, to: string, on?: On][] = [
	["nothing at all", "", "", ""],
	["nothing at all, on FreeBSD", "", "", "", "freebsd"],
	// ---- the host of the machine
	["a write that fails is written all the same", M, "if (!status && op === 1) d.write(", "if (op === 1) d.write("],
	["a write that fails says that it worked", M, "this.bytes[at] = status;", "this.bytes[at] = 0;"],
	["a flush covers nothing", M, "d.flush(e.upto as number);", "d.flush(0);"],
	["a read gives the bytes of the next sector", M, "d.read(e.off as number, b);", "d.read((e.off as number) + (e.bytes === 4096 ? 512 : 0), b);"],
	["the disk's faults draw no luck of their own", M, "if (f.eioPpm && r.chance(f.eioPpm)) e.status = 1;", ""],
	["after a power cut the disk is as new", M, "m.disks = this.disks.map((d, j) => d.powerLoss(`${seed}/wd${j}`, mode));", ""],
	["after a power cut the disk has all", M, "d.powerLoss(`${seed}/wd${j}`, mode)", 'd.powerLoss(`${seed}/wd${j}`, "keep")'],
	["the clock starts again after a power cut", M, "			m.startAt(at);\n", ""],
	["an interruption takes no time", M, "this.opts.onDevice?.({ what: \"jump\", t: now, ns, fault: true }); this.x.skip(BigInt(ns));", "this.opts.onDevice?.({ what: \"jump\", t: now, ns, fault: true });"],
	["a snapshot forgets a page in a thousand", M, "for (let p = 0; p < n; p++) if (!this.#hash.zero(this.#ram + p * PAGE)) idx.push(p);", "for (let p = 0; p < n; p++) if (!this.#hash.zero(this.#ram + p * PAGE) && p % 1000 !== 999) idx.push(p);"],
	["a snapshot shares its disk with the machine", M, "disks: s.disks.map((d) => d.clone()) }", "disks: s.disks }"],
	["a copy shares its disk with the snapshot", M, "const disks = h.disks.map((d) => d.clone());", "const disks = [...h.disks];"],
	["a copy forgets what is on its way", M, "m.queue = h.queue.clone();", ""],
	["a copy forgets what a panicking kernel has said", M, "m.#panic = s.panic ?? null;", ""],
	["a machine that something has reached says it is idle", M, "		this.#stirred = true;\n", ""],
	["a new seed leaves the kernel's random numbers as they are", M, "for (const l of this.whole.pool ?? [])", "for (const l of [] as Luck[])"],
	["the same, on FreeBSD", M, "for (const l of this.whole.pool ?? [])", "for (const l of [] as Luck[])", "freebsd"],
	["and leaves those that programs draw without a call", M, "if (p >= 0) this.bytes[p + i]! ^= x;", "if (p >= 0 && l.through === undefined) this.bytes[p + i]! ^= x;"],
	["and leaves FreeBSD's addresses and ports", M, "if (p >= 0) this.bytes[p + i]! ^= x;", "if (p >= 0 && l.through === undefined) this.bytes[p + i]! ^= x;", "freebsd"],
	["a new seed counts only in a copy", M, "const r = this.prng(\"pool\");", "const r = this.prng(\"pool\"); if (new Error().stack!.includes(\"World.reseed\")) return;"],
	["writes that are under way have no limit", M, "q.bytes) > this.#size) {", "q.bytes) > Infinity) {", "bare"],
	["frames that are under way have no limit", M, "if (ends - t > HOLDS / RATE) continue;", "", "bare"],
	["a frame may be as long as it likes", M, "if (n >= 14 && n <= FRAME)", "if (n >= 14)", "bare"],
	["a late read writes all the same", M, "if (this.bytes[at] === was) {", "if (true) {", "bare"],
	["a copy draws other luck", M, "for (const [k, v] of Object.entries(h.prng)) m.#prng[k] = Prng.from(v);", ""],
	["a machine that is over leaves its memory to the next", M, "if (reuse) m.#u8.fill(0, m.#ram, m.#ram + m.#size);", ""],
	["the digest doesn't look at the devices", M, "new Hash64(8).bytes(cpu.subarray(0, mark))", "new Hash64(8)"],
	["the digest doesn't look at the memory", M, "this.#hash.hash(this.#ram, this.#size, 0n)", "this.#hash.hash(this.#ram, 4096, 0n)"],
	["the seed doesn't reach the guest", M, "x.boot(this.#size, seed64(`${this.seed}/${this.name}/entropy`))", "x.boot(this.#size, seed64(`${this.name}/entropy`))"],
	["a panic isn't noticed", M, 'if (name === "panic") {', 'if (name === "none") {'],
	["a machine that ends hasn't said why", M, 'this.exit = why === "power off" ? { kind: "halt", code: 0, message: "" }', 'this.exit = why === "power off" ? { kind: "trap", code: 254, message: why }'],
	["samples at every so many instructions exactly", M, "return k * every + (h ^ (h >> 31n)) % every;", "return k * every;"],
	["samples depend on when the watching began", M, "k = n / every, at = place(k);", "k = n / every, at = n + every;"],
	["a stop comes late by a microsecond", M, "this.#pauseAt = o.until ?? Infinity;", "this.#pauseAt = (o.until ?? Infinity) + 1000;"],
	// ---- who looks from outside
	["a call has the time of the one before", O, "() => m.vtime, undefined, calls,", "() => m.vtime - (m.vtime % 1e6), undefined, calls,"],
	["threads are taken for processes", O, 'tgid: this.int(t, "task.tgid") }', 'tgid: this.int(t, "task.pid") }'],
	["the exit code is lost", O, "to.ends(this.#of(t), u(a[0]! & 0xffffffffn) | 0, false);", "to.ends(this.#of(t), 0, false);"],
	["a program in a root has the path from outside", O, "!(d === root[1] && mnt === root[0])", "true"],
	["a mapping's offset in its file is ignored", O, '+ u(this.at(e, "vma.pgoff")) * 4096', ""],
	["the callers are one frame short", O, "				out.push(p);\n				if (next <= fp) break;", "				if (next <= fp) break;\n				out.push(p);"],
	["a leaf's caller is left out", O, "if (p !== none && !same(p) && (fp || !same(at(lr)))) out.push(p);", ""],
	["a caller is where it goes on", O, "const p = at(saved - 4), next", "const p = at(saved), next"],
	["a start isn't told", O, "this.#o.onProcess?.({ what: \"exec\", t, tgid: w.tgid, path, want });", ""],
	[MORE_WORK, O, "const path = this.#look.program(), want = this.#o.programs(path);", "const path = this.#look.program(), want = true;"],
	["FreeBSD: the exit code is lost", O, "u(a[2]! & 127n) || u(a[1]! & 255n) << 8", "0", "freebsd"],
	["FreeBSD: kernel threads count as programs", O, "w.tgid && !(this.int(this.#proc, \"proc.p_flag\") & 4) ? w : undefined", "w", "freebsd"],
	["FreeBSD: private pages have no file", O, 'off += u(this.at(o, "vm_object.backing_object_offset")); o = this.at(o, "vm_object.backing_object");', "o = 0n;", "freebsd"],
	["FreeBSD: a name comes from the folder alone", O, "parts.unshift(this.m.text(n + BigInt", "if (k) parts.unshift(this.m.text(n + BigInt", "freebsd"],
	["FreeBSD: open() isn't followed", F, "	5: { like: 56,", "	5: { like: 0,", "freebsd"],
	["FreeBSD: chroot isn't followed", F, "f.cwd = rooted(f.cwd, c.files[0]);", ";", "freebsd"],
	// ---- the guest and the library
	["FreeBSD: a root has no /data", G, "[`inside ${g.root}`]", "[`R=${g.root}`]", "freebsd"],
	["FreeBSD: the machine doesn't know its name", G, "`$B hostname ${q(g.me)}`, \"$B ifconfig", "\"$B ifconfig", "freebsd"],
	["what a kernel can't do is done without a word", K, "throw new Unsupported(k.name ?? k.os, setting, k.lacks[setting]);", "return;"],
	["illumos gets a message for nobody", K, "NOT_YET[json.os] ??", ""],
	["the kernel's name isn't in recipes", K, "id = contentId(", "id = ((x: string) => x.slice(0, 0) + \"0\")(contentId("],
	// ---- the machine
	["machine: a frame's first bytes are cut", V, "let mut skip = HEAD;", "let mut skip = HEAD + 1;"],
	["machine: a frame that finds no buffer is lost", V, "if at < whole && merge { s.q[0].seen = before; break; }", "if at < whole && merge { s.backlog.pop_front(); break; }"],
	["machine: a sum that is wrong is checked by the guest", V, "h[0] = 2;", "h[0] = 0;"],
	["machine: an answer from before a reset counts", V, "if s.epoch != epoch || s.status & 0x40 != 0 { return; }", "if s.epoch.wrapping_add(1) != epoch.wrapping_add(1) && false { return; }"],
	["machine: a disk that has to be reset answers", V, " || s.status & 0x40 != 0", ""],
	["machine: a chain may be longer than the memory", V, " || all > ram.len() as u64", ""],
	["machine: more may be offered than the ring has room for", V, "if offered as u32 > self.num { return Err(Broken); }", ""],
	["machine: every ring has 256 places", V, "k as u64 % self.num.max(1) as u64", "k as u64 % 256"],
	["machine: a queue that begins anew goes on where it was", V, "q.ready = w == 1; q.seen = 0;", "q.ready = w == 1;"],
	["machine: a queue may have any size", V, "if w <= 256 && w.is_power_of_two() { w } else { 0 }", "w"],
	["machine: a request that failed is told as fine", V, "ram[status_at] = status;", "ram[status_at] = 0;"],
	["machine: a request says nothing of its last piece", V, "let kind = u32::from_le_bytes(said[..4].try_into().unwrap()); let parts", "let kind = u32::from_le_bytes(said[..4].try_into().unwrap()); if room.len() > 3 { room.pop(); } let parts"],
	["machine: a copy forgets frames that wait", D, "for f in backlog { s.vec(f); }", "for f in backlog { let mut g = f.clone(); s.vec(&mut g); if f.is_empty() { *f = vec![0; g.len()]; } }"],
	["machine: a copy forgets a flag", S, "all!(s; x, sp, pc, el, spsel, n, z, c, v, daif, q, fpcr, fpsr, excl, sys,", "all!(s; x, sp, pc, el, spsel, n, z, c, &mut false, daif, q, fpcr, fpsr, excl, sys,"],
	["machine: a copy forgets a floating-point register", S, "all!(s; x, sp, pc, el, spsel, n, z, c, v, daif, q, fpcr, fpsr, excl, sys,", "all!(s; x, sp, pc, el, spsel, n, z, c, v, daif, &mut [0u128; 32], fpcr, fpsr, excl, sys,"],
	["machine: a copy forgets the system registers", S, "all!(s; x, sp, pc, el, spsel, n, z, c, v, daif, q, fpcr, fpsr, excl, sys,", "all!(s; x, sp, pc, el, spsel, n, z, c, v, daif, q, fpcr, fpsr, excl, &mut Sys::default(),"],
	["machine: a copy counts a program's instructions anew", S, "&mut host.user, &mut host.since", "&mut 0u64, &mut 0u64"],
	["machine: what the kernel executes counts as the program's", H, "if self.el == 0 { self.icount - self.host.since } else { 0 }", "self.icount - self.host.since"],
	["machine: a pause at a hook leaves a trace", H, "self.host.pause |= HOOK; }", "self.host.pause |= HOOK; self.skipped += 1; }"],
	["machine: a watched call takes a nanosecond more", U, "{ let pc = self.pc.wrapping_add(4); self.show(host::CALL, pc); }", "{ let pc = self.pc.wrapping_add(4); self.skipped += 1; self.show(host::CALL, pc); }"],
	["machine: time that is skipped is a little less", L, "m().skipped += ns; m().deadline = 0; }", "m().skipped += ns - ns / 1000; m().deadline = 0; }"],
	["machine: the clock chip says 1970", L, "m().dev.epoch = seconds;", "m().dev.epoch = 0 * seconds;"],
];

const [linux, freebsd, part = ""] = process.argv.slice(2), share = /^(\d+)\/(\d+)$/.exec(part), folders: Record<On, string> = { linux: resolve(linux ?? "."), freebsd: resolve(freebsd ?? "."), bare: resolve(linux ?? ".") };
const src = mkdtempSync(join(tmpdir(), "machine-"));
cpSync(`${engine}multi-os/machine`, `${src}/machine`, { recursive: true });
if (spawnSync("patch", ["-s", "-p1", "-d", `${src}/machine`, "-i", `${engine}library/kernels/machine.patch`]).status) throw new Error("the patch doesn't fit");
const inMachine = (file: string): boolean => file.startsWith("src/"), textOf = (file: string): string => readFileSync(inMachine(file) ? `${src}/machine/${file}` : `${engine}${file}`, "utf8");
const unfit = plants.filter(([, f, from]) => f && textOf(f).split(from).length !== 2).map(([n, f, from]) => `${n} (${textOf(f).split(from).length - 1} times)`);
if (unfit.length) { console.error(`the code has moved on from these, or has them more than once: ${unfit.join("; ")}`); process.exit(1); }
if (linux === "check") { console.log(`all ${plants.length} fit the code`); process.exit(0); }
const next = plants.filter(([n], i) => (share ? i % Number(share[2]) === Number(share[1]) : n.includes(part)))[Symbol.iterator](), missed: string[] = [];
let ran = 0;
if (spawnSync("sh", [`${engine}library/kernels/attack.sh`, "bare", src]).status) throw new Error("hostile.c doesn't compile: is gcc-aarch64-linux-gnu there?");
await Promise.all(Array.from({ length: Number(process.env.PARALLEL ?? 2) }, async () => {
	for (const [name, file, from, to, on = "linux"] of next) {
		const dir = mkdtempSync(join(tmpdir(), "plant-"));
		for (const d of ["machine/src", "machine/wasm", "trace/src", "trace/wasm", "aot/src", "library/src", "library/test", "library/examples", "library/kernels"]) cpSync(`${engine}${d}`, `${dir}/${d}`, { recursive: true });
		cpSync(`${engine}library/package.json`, `${dir}/library/package.json`);
		let folder = folders[on];
		if (file && !inMachine(file)) writeFileSync(`${dir}/${file}`, textOf(file).replace(from, () => to));
		else if (file) {
			folder = `${dir}/kernel`; mkdirSync(folder); cpSync(`${src}/machine`, `${dir}/rust/machine`, { recursive: true });
			writeFileSync(`${dir}/rust/machine/${file}`, textOf(file).replace(from, () => to));
			for (const f of readdirSync(folders[on])) if (f !== "machine.wasm") symlinkSync(join(folders[on], f), `${folder}/${f}`);
			for (const f of ["build-machine.sh", "rust-toolchain.toml"]) cpSync(`${engine}multi-os/${f}`, `${dir}/rust/${f}`);
			const b = spawnSync("sh", [`${dir}/rust/build-machine.sh`, folder], { encoding: "utf8" });
			if (b.status) { console.log(`DOESN'T COMPILE ${name}\n${b.stderr.slice(0, 600)}`); missed.push(name); continue; }
			// The devices have tests of their own, which are quick.
			if (file === V || file === D) {
				// The random drivers last: with some mistakes one takes all the memory that there is, and the run is killed before it can say what failed.
				const test = (which: string[]): Promise<string> => new Promise((ok) => {
					let s = ""; const p = spawn("sh", ["-c", 'ulimit -v 6000000; exec "$@"', "sh", "cargo", "test", "-q", "--release", "--lib", "--", ...which], { cwd: `${dir}/rust/machine`, env: { ...process.env, CARGO_TARGET_DIR: `${dir}/target`, RUSTFLAGS: "-Awarnings" } });
					p.stdout.on("data", (b) => { s += b; }); p.on("close", (c) => ok(!c && c !== null || !/^running \d+ test/m.test(s) ? "" : /^test (\S+) .*FAILED|---- (\S+) stdout/m.exec(s)?.slice(1).find(Boolean) ?? `${which.at(-1)} was killed`));
				});
				const t = await test(["--skip", "a_broken_driver"]) || await test(["a_broken_driver"]);
				if (t) { console.log(`ok     ${name}: ${t}`); ran++; rmSync(dir, { recursive: true, force: true }); continue; }
			}
		}
		const [failed, out] = await new Promise<[string | undefined, string]>((ok) => {
			let s = ""; const p = spawn(process.execPath, on === "bare" ? [`${dir}/library/kernels/attack.ts`, folder, "", `${src}/h.bin`, "200,201,202,203"] : [`${dir}/library/test/kernels.test.ts`], { env: { ...process.env, REKERNEL_KERNEL: folder, NODE_TEST_CONTEXT: undefined } }), t = setTimeout(() => { s += "\n  ✖ no end\n"; p.kill(); }, 400_000);
			const at = (b: Buffer): void => { s += b; if (/^ *(✖|WRONG) .*/m.test(s)) p.kill(); };
			p.stdout.on("data", at); p.stderr.on("data", at); p.on("close", (c) => { clearTimeout(t); ok([/^ *(?:✖|WRONG) (.*?)( \([\d.]+ms\))?$/m.exec(s)?.[1] ?? (c ? "it ended" : undefined), s]); });
		});
		const right = (failed !== undefined) === (file !== "" && name !== MORE_WORK);
		if (!right) { missed.push(name); if (failed) console.log(out.slice(-1500)); }
		console.log(`${right ? "ok    " : "MISSED"} ${name}${failed ? `: ${failed.slice(0, 70)}` : ""}`); ran++;
		rmSync(dir, { recursive: true, force: true });
	}
}));
rmSync(src, { recursive: true, force: true });
console.log(missed.length ? `${missed.length} of ${ran} not noticed: ${missed.join("; ")}` : `all ${ran} as they should be`);
process.exitCode = missed.length ? 1 : 0;

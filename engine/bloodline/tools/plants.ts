// SPDX-License-Identifier: MIT
// Do the tests notice a mistake? Each line puts one into a copy of the code, and one of the tests has to fail. The first changes nothing, and all have to pass.
//   BLOODLINE_PROGRAMS=... node tools/plants.ts ["part of a name|of another"] [--jobs 3]
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const engine = fileURLToPath(new URL("../../", import.meta.url)), L = "bloodline/wasm/lens.wat", H = "bloodline/src/heap.ts", S = "bloodline/src/line.ts", E = "bloodline/src/elf.ts", R = "bloodline/src/reports.ts", F = "bloodline/src/formats.ts";
const plants: [name: string, file: string, from: string, to: string][] = [
	["nothing", H, "", ""],
	["the lens misses pairs of registers", L, "(i32.const 0x28000000)) (then", "(i32.const 0x28000001)) (then"],
	["a write with a 9-bit offset before the base isn't moved", L, "(if (i32.ne (local.get $opt) (i32.const 1)) (then (global.set $ea", "(if (i32.eq (local.get $opt) (i32.const 9)) (then (global.set $ea"],
	["the second word of a pair isn't looked at", L, "(if (i32.gt_u (local.get $end) (i32.const 8))", "(if (i32.gt_u (local.get $end) (i32.const 99))"],
	["exclusive and ordered stores aren't seen", L, "(i32.const 0x3f000000)) (i32.const 0x08000000)", "(i32.const 0x3f000000)) (i32.const 0x07000000)"],
	["a write as the last instruction of a stay is forgotten", L, "(if (global.get $area) (then (call $tell)))\n\t\t\t;; The last", "(global.set $area (i32.const 0))\n\t\t\t;; The last"],
	["the bits of a slab aren't watched", L, "(if (i32.or (i32.lt_u (local.get $o) (i32.const 384))", "(if (i32.or (i32.lt_u (local.get $o) (i32.const 64))"],
	["the sample is one instruction late", L, "(if (i64.eq (global.get $n) (global.get $next))", "(if (i64.eq (global.get $n) (i64.add (global.get $next) (i64.const 1)))"],
	["a sample of an instruction that didn't run counts", L, "(call $undo)", "(nop)"],
	["the size of class 5 is wrong", H, "<< (((i + 2) >> 1) + 4)) + 8)", "<< (((i + 2) >> 1) + 4)) + (i === 3 ? 16 : 8))"],
	["links aren't unmixed", H, "((lo ^ (k % 4294967296)) >>> 0)", "(lo >>> 0)"],
	["a push is taken for a pop", H, "if (now >= 16 && next(now) === old) return this.idle(now, t);", "if (now >= 16 && next(now) === old) return this.#taken(th, now, size, t);"],
	["boxes put aside are forgotten", H, "if (v === c.stash - 1)", "if (v === c.stash - 2)"],
	["blocks freed by another thread are held for ever", H, "if (on) this.idle(b, t); else if", "if (on && w < 32) this.idle(b, t); else if"],
	["the C library's free isn't seen", H, "if (x[0]) { this.idle(x[0]!, t, true);", "if (x[0]) {"],
	["realloc leaves the old block", H, "if (a.old) this.idle(a.old, t, true);", ""],
	["the oldest block in hand is taken, not the newest", H, "for (let i = (l?.length ?? 0) - 1; i >= 0; i--) {", "for (let i = 0; i < (l?.length ?? 0); i++) {"],
	["another thread's block may be the one", H, "if (h.tid !== th.tid) continue;", ""],
	["what lies between two chunks is taken for slabs", H, "if (s % CHUNK === 0 || !this.#chunk(s)) { this.#slabs.delete(s); return; }", ""],
	["what one thread allocates isn't counted", H, "if (d > 0) this.#charged(th, d, t, stack);", "if (d > 0 && th.tid % 3) this.#charged(th, d, t, stack);"],
	["the counters aren't read, only believed", H, "this.told.bytes += b - c.was[1];", "this.told.bytes = this.seen.bytes; this.told.allocs = this.seen.allocs;"],
	["a page of the program's is another after the kernel has run", S, "if (this.#tlb.size) this.#tlb.clear();", ""],
	["callers are off by one", S, "calls.push(back - 4);", "calls.push(back);"],
	["the innermost caller is left out", S, "for (let i = calls.length - 1; i >= 0; i--)", "for (let i = calls.length - 1; i > 0; i--)"],
	["time stands still between two system calls", S, "return this.#t0 + (n - this.#n0);", "return this.#t0;"],
	["an entry that didn't run counts twice", S, "if (th.redo === pc) { th.redo = 0; return; }", ""],
	["a part begins too late", S, "n + this.#from - this.#t0 : -1); return; }", "n + this.#from - this.#t0 + 50 : -1); return; }"],
	["a new start of a program isn't a new run", S, "if (e.type === \"exit\")", "if (e.type === \"never\")"],
	["it writes into the program's memory", S, "	#big(i: number): bigint { return", "	#big(i: number): bigint { this.#m.dv.setUint8(this.#x + 8 * 17, 1); return"],
	["names of other code are taken", E, "x.words.some((w, i) => w !== y.words[i])", "false"],
	["what is held at a moment counts what was freed at it", R, "x.died[i]! > t)", "x.died[i]! > t - 1e6)"],
	["growth forgets that things are freed", R, "x.born[i]! <= b && x.died[i]! > b", "x.born[i]! <= b"],
	["pprof's numbers lose their high bits", F, "BigInt.asUintN(64,", "BigInt.asUintN(14,"],
	["of two copies of a program only the newest is followed", S, "if (r.stacks.program === p && r.bias === bias) f(n, th, r); });", "if (r === [...this.#runs.values()].at(-1)) f(n, th, r); });"],
	["a program that starts itself again is one run", S, "this.#begun(); this.#task(tid, tgid);", "this.#task(tid, tgid);"],
	["a part begins and ends only where a thread gets the processor", S, "const STAY = 2e7;", "const STAY = 0;"],
	["the end of a part is forgotten", S, "if (!this.#waits) { this.#left(n); return this.#over(); }", "if (!this.#waits) return;"],
	["a function that ends with a jump never returns", S, "for (let o; (o = th.open.at(-1)) && o.ret === this.#pc && o.sp === sp; ) {", "const o = th.open.at(-1); if (o && o.ret === this.#pc && o.sp === sp) {"],
	["a jump out of functions doesn't end them", S, "th.open.at(-1)!.sp < sp) this.#returned", "th.open.at(-1)!.sp < sp - 1e9) this.#returned"],
	["an address has one purpose", S, "else was.push(f);", "else was[0] = f;"],
	["a call has the instructions of other threads", S, "return th.ran + (n - this.#n0);", "return n;"],
	["deep stacks don't say that they are cut", S, "let id = cut ? p.push(0, LEFT_OUT) : 0;", "let id = 0;"],
	["frees of old blocks aren't counted", H, "i === undefined) this.before++;", "i === undefined) this.before += 0;"],
	["agrees() doesn't look at the bytes", H, " && this.told.bytes === this.seen.bytes; }", "; }"],
	["a block that wasn't found is held for ever in the page", "bloodline/src/view.ts", "!b.address[i] ?", "false ?"],
	["pprof has the callers the wrong way round", F, "ids.push(loc(run.stacks.at[n]!, n));", "ids.unshift(loc(run.stacks.at[n]!, n));"],
	["the bytes held stay at an old number in the trace", F, " || !(c[i + 1] && c[i + 1]!.t - x.t < 100))", ")"],
	["the lines of another program are taken", E, "if (n < 0.98 * this.#fns.length)", "if (n < 0)"],
	["a program's text can end the page's data", "bloodline/src/view.ts", `.replaceAll("<", "\\\\u003c")`, ""],
];
const args = process.argv.slice(2), j = args.indexOf("--jobs"), jobs = j < 0 ? 3 : Number(args.splice(j, 2)[1]), only = args[0];
const run = (cmd: string, a: string[], cwd: string, ms: number): Promise<{ code: number | null; out: string }> => new Promise((done) => { const p = spawn(cmd, a, { cwd, stdio: ["ignore", "pipe", "pipe"] }); let out = ""; const t = setTimeout(() => p.kill("SIGKILL"), ms); p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d)); p.on("close", (code) => { clearTimeout(t); done({ code, out }); }); });
const list = plants.filter(([n, , from]) => (from || n === "nothing") && (!only || only.split("|").some((x) => n.includes(x)))); let missed = 0;
for (const [name, file, from] of list) if (from && readFileSync(join(engine, file), "utf8").split(from).length !== 2) throw new Error(`${name}: ${file} doesn't have the text to change, or more than once`);
async function worker(): Promise<void> {
	for (let p; (p = list.shift()); ) {
		const [name, file, from, to] = p, dir = mkdtempSync(join(tmpdir(), "bloodline-plant-")), t0 = performance.now();
		try {
			cpSync(engine, join(dir, "engine"), { recursive: true, filter: (f) => !/\/(\.blood|node_modules|bloodline-out)$/.test(f) });
			const f = join(dir, "engine", file), was = readFileSync(f, "utf8");
			if (from && was.split(from).length !== 2) throw new Error(`${name}: ${was.split(from).length - 1} places in ${file} have the text to change`);
			if (from) writeFileSync(f, was.replace(from, () => to));
			const b = join(dir, "engine/bloodline"), built = file === L ? await run("bash", ["wasm/build.sh"], b, 20_000) : { code: 0, out: "" };
			if (built.code) throw new Error(`${name}: ${built.out}`);
			// One after the other, and the first that fails is enough.
			let by = "";
			for (const t of ["lens", "rules", "self", "elf", "heap", "own", "run", "audit"]) {
				const go = () => run(process.execPath, ["--test", "--test-reporter=tap", `test/${t}.test.ts`], b, 120_000), which = (r: { out: string }) => /^not ok \d+ - (?!test\/)(.*)$/m.exec(r.out)?.[1];
				let r = await go(); if (r.code !== 0 && !which(r)) r = await go(); // killed, for want of memory for example: that says nothing of the mistake
				if (r.code !== 0) { by = which(r) ?? `${t}.test.ts, which broke off twice`; break; }
			}
			const good = !!by === !!from; if (!good) missed++;
			console.log(`${good ? "ok    " : "MISSED"} ${name}${by ? `: ${from ? "noticed by" : "FAILED"} "${by}"` : ""} (${((performance.now() - t0) / 1000).toFixed()} s)`);
		} finally { rmSync(dir, { recursive: true }); }
	}
}
await Promise.all(Array.from({ length: jobs }, worker));
console.log(missed ? `${missed} not noticed` : "all noticed"); process.exitCode = missed ? 1 : 0;

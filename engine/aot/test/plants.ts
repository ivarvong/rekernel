// SPDX-License-Identifier: MIT
// Do the tests notice mistakes? Each line changes the code in a copy of the engine, and the named tests have to fail. One that takes too long counts only where the mistake is one that hangs. The first one changes nothing, and has to pass.
//   node test/plants.ts [part of a name or several with "|" between them, or 0/4 for the first of four shares]
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const engine = fileURLToPath(new URL("../../", import.meta.url));
const N = "aot/src/native.ts", P = "aot/src/prepare.ts", M = "machine/src/machine.ts", W = "library/src/world.ts";
const plants: [name: string, file: string, from: string, to: string, test: string, only?: string, hangs?: boolean][] = [
	["nothing", N, "", "", "programs"],
	// How a program is counted and stopped
	["NaNs keep the bits that the CPU gives", P, "if (!x) return;", "if (x || !x) return;", "runs", "--no-enable-avx"],
	["NaNs of single floats keep their bits", P, "if (!x) return;", "if (!x || x.t === F32) return;", "runs", "--no-enable-avx"],
	["a NaN that is stored isn't seen", P, "pop(i, !blind(op));", "pop(i, !blind(op) && op < 0x36 );", "runs", "--no-enable-avx"],
	["loops aren't checked", P, "[...spend(e, weight), ...checked(e, T)]", "[...spend(e, weight), 0x24, ...leb(e.fuel)]", "programs", "time goes on", true],
	["computing takes no time", N, "this.#spend(used);", "this.#spend(0);", "programs", "time goes on", true],
	["the engine's stack overflows before the count does", N, "export const DEPTH = 900_000;", "export const DEPTH = 9_000_000;", "runs", "--no-liftoff|crashes"],
	["calls count no depth", P, "const frame = 8 * (n + most) + 12 * type.params.length + 96;", "const frame = 0;", "runs", "--no-liftoff"],
	["memory isn't bounded", N, "x[EXPORTS.cap].value = BigInt(this.#h.cap(this.s.program));", "x[EXPORTS.cap].value = 1n << 20n;", "programs"],
	["a long copy costs nothing", P, "0x20, 2, 0x42, 4, 0x88, 0x7d, 0x24", "0x42, 0, 0x7d, 0x24", "programs"],
	["an event in the middle of computing comes late", N, "Math.min(this.#budget(), b.room())", "this.#budget()", "programs"],
	["the way back from a call costs depth", P, "0x20, ...leb(D), 0x41, ...sleb(frame), 0x6a, 0x24, ...leb(e.depth), 0x0b]", "0x20, ...leb(D), 0x24, ...leb(e.depth), 0x0b]", "programs"],
	["a longjmp leaves the depth behind", P, "if (op !== 0x05) { flush(r.p); parts.push([0x20, ...leb(D), 0x24, ...leb(e.depth)]); calls = true; }", "", "programs"],
	["a system call costs 2 ns", N, "if (c && c.nr !== TICK) this.#spend(1);", "if (c && c.nr !== TICK) this.#spend(2);", "runs", "ends as it did"],
	["an instruction less is counted in each loop", P, "if (!dead && !free(op)) weight++;", "if (!dead && !free(op) && op !== 0x0d) weight++;", "runs", "ends as it did"],
	// Copies
	["what the kernel wrote isn't kept", N, "this.#keep({ at: u, b }, len);", "", "copies"],
	["zeros that the kernel wrote aren't kept", N, "this.#keep({ at: u, zero: len }, 0);", "", "copies"],
	["the memory of a copy isn't compared", N, "if (got !== s.memory) throw", "if (false) throw", "copies"],
	["the calls of a copy aren't compared", N, "if (!c || c.nr !== nr ||", "if (!c ||", "copies"],
	["a copy stops one step late", N, "nr === TICK ? at! - 1 : ALL", "nr === TICK ? at! : ALL", "copies"],
	["a copy in the middle of a call forgets what was written", N, "		write(s.open);\n", "", "copies"],
	["too much input is kept for ever", N, "export const LOG_MAX = 64 << 20;", "export const LOG_MAX = 640 << 20;", "copies"],
	["a machine that can't be copied is copied", N, "for (const t of this.#tasks.values()) if (t.lost) return", "for (const t of this.#tasks.values()) if (t.lost && t.over) return", "copies"],
	["the child of a posix_spawn isn't in the copy", N, "this.roles.set(k, v)", "this.roles.set(k + 1000, v)", "copies", "between a posix"],
	["after 40 calls, computing takes 1 ns longer", N, "this.#spend(used);", "this.#spend(used); if (s.log.length > 40) this.#spend(1);", "runs", "ends as it did"],
	// What is seen
	["calls of compiled programs aren't seen", M, "watch: observer?.native,", "watch: undefined,", "programs"],
	["their data is read from the wrong memory", "trace/src/observer.ts", "c.own = memory;", "c.own = undefined;", "programs"],
	["an interruption hits whoever made the last call", N, "else w?.on(s.pid, this.#h.pidOf(s.parent));", "", "programs"],
	["a call is read from the registers of whoever went on last", "trace/src/calls.ts", "at(x: number, cpu: number): void { this.#x = x; this.#cpu = cpu; }", "at(_: number, _cpu: number): void {}", "programs", "events are what"],
	["the next program's data is looked for in this one's memory", "trace/src/observer.ts", "c.enter(x, cpu, icount); c.own = undefined;", "c.enter(x, cpu, icount);", "programs", "events are what"],
	["comparisons can be asked for", W, "if (b.compiled.has(p)) throw", "if (false) throw", "programs"],
	["two sizes of memory for one program", W, "p.memory !== memory && programOf", "false && programOf", "programs"],
	// Crashes and ends
	["a wild memset is paid for", P, "0x20, 0, 0x20, 1, 0x20, 2, ...op, 0x23, ...fuel, 0x20, 2, 0x42, 4, 0x88, 0x7d, 0x24, ...fuel, 0x0b", "0x23, ...fuel, 0x20, 2, 0x42, 4, 0x88, 0x7d, 0x24, ...fuel, 0x20, 0, 0x20, 1, 0x20, 2, ...op, 0x0b", "programs"],
	["arguments on the stack aren't counted", P, " + 12 * type.params.length", "", "runs", "count of the stack"],
	["a bad pointer for posix_spawn is the host's failure", N, "if (!(e instanceof RangeError)) throw e;", "throw e;", "programs"],
	["arguments are read as UTF-8", N, "chars(u8.subarray(a, e))", "new TextDecoder().decode(u8.subarray(a, e))", "programs"],
	["a program larger than its memory has no limit", N, "if (about.pages >", "if (false && about.pages >", "programs"],
	["what ended programs took in counts for ever", N, "this.#h.kept -= this.kept;", "", "copies", "ended took in", true],
	["a crash is an illegal instruction", N, "? EV.fault : EV.illegal);\n		if (e instanceof W.Exception)", "? EV.illegal : EV.illegal);\n		if (e instanceof W.Exception)", "programs"],
	["programs that ended keep their memory", N, "a?.no(OVER);", "", "programs"],
	["a bad address isn't one", N, "if (!len) return n;", "if (!len) return 0;", "programs"],
	["the child's errno is lost", N, "return BigInt(-e); }", "return 0n; }", "programs"],
	["files are opened in the parent's order, newest first", N, "role.actions.unshift(", "role.actions.push(", "programs"],
	["the program's random bytes are zeros", N, "words.push(k, b); }", "words.push(k, b.fill(0)); }", "runs", "ends as it did"],
];
const part = process.argv[2] ?? "", share = /^(\d+)\/(\d+)$/.exec(part), wanted = plants.filter(([n], i) => (share ? i % Number(share[2]) === Number(share[1]) : part.split("|").some((p) => n.includes(p)))), missed: string[] = [];
const unfit = plants.filter(([, file, from]) => !readFileSync(`${engine}${file}`, "utf8").includes(from)).map(([n]) => n);
if (unfit.length) { console.error(`the code has moved on from these, so change them: ${unfit.join("; ")}`); process.exit(1); }
const next = wanted[Symbol.iterator]();
await Promise.all(Array.from({ length: 3 }, async () => {
	for (const [name, file, from, to, test, only, hangs] of next) {
		const dir = mkdtempSync(join(tmpdir(), "plant-"));
		for (const d of ["machine/src", "machine/wasm", "trace/src", "trace/wasm", "library/src", "aot/src", "aot/test"]) cpSync(`${engine}${d}`, `${dir}/${d}`, { recursive: true });
		cpSync(`${engine}library/package.json`, `${dir}/library/package.json`);
		if (from) writeFileSync(`${dir}/${file}`, readFileSync(`${dir}/${file}`, "utf8").replace(from, () => to));
		const [bad, out] = await new Promise<[boolean, string]>((ok) => {
			let s = "", late = false;
			const p = spawn(process.execPath, ["--test", "--test-reporter=spec", ...(only ? [`--test-name-pattern=${only}`] : []), `${dir}/aot/test/${test}.test.ts`], { env: { ...process.env, NODE_TEST_CONTEXT: undefined }, detached: true }), end = (): void => { try { process.kill(-p.pid!, "SIGKILL"); } catch { /* it has ended */ } }, timer = setTimeout(() => { late = true; end(); }, 100e3);
			p.stdout.on("data", (b) => { s += b; if (/^\s*✖/m.test(s)) end(); });
			p.stderr.on("data", (b) => (s += b));
			p.on("close", (c) => { clearTimeout(timer); ok(late && !/✖/.test(s) ? [!!hangs, "✖ it hangs or takes too long"] : [/✖/.test(s) || c !== 0, s]); });
		});
		const right = bad === (from !== "") && !/NOT CHECKED|SyntaxError/.test(out);
		if (!right) missed.push(name);
		console.log(`${right ? "ok    " : "MISSED"} ${name}${/✖/.test(out) ? `   (${/✖ (.*)/.exec(out)?.[1]?.slice(0, 90)})` : ""}`);
		rmSync(dir, { recursive: true, force: true });
	}
}));
console.log(missed.length ? `${missed.length} of ${wanted.length} not noticed` : `all ${wanted.length} as they should be`);
process.exit(missed.length ? 1 : 0);

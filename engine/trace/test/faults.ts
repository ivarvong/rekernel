// SPDX-License-Identifier: MIT
// Each fault that the observer has had, as a program that brings it out (guest/faults.c). Every row fails on the version before its fix.
//   faults.ts [only=NAME] [verbose]
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Machine } from "../.machine/src/machine.ts";
import { loadImage } from "../.machine/src/node.ts";
import { type Call, explain, type Known, Observer, type ObserverOptions, type Rec } from "../src/observer.ts";
import { loadRecorder, OBSERVER_KERNEL } from "../src/node.ts";
import { arg, has, initrd, run } from "../bin/run.ts";

const here = fileURLToPath(new URL("..", import.meta.url)), PROG = "/bin/faults", files = { [PROG]: `${here}guest/build/faults` }, text = (b: Uint8Array | undefined): string => new TextDecoder().decode(b);
let fail = 0, n = 0;
const check = (name: string, ok: boolean, why: unknown = ""): void => { n++; if (!ok) fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok && !has("verbose") ? "" : `: ${typeof why === "string" ? why : JSON.stringify(why, (_, v) => (typeof v === "bigint" ? String(v) : v))}`}`); };
const go = async (mode: string, observe: Omit<ObserverOptions, "recorder">): Promise<{ rec: Observer; said: string; same: boolean }> => {
	const one = async (o: Omit<ObserverOptions, "recorder"> | false) => run({ files, cmd: `${PROG} ${mode}; sleep 0.2`, observe: o });
	const a = await one(false), b = await one({ programs: [PROG], ...observe }), key = (m: Machine): string => JSON.stringify([m.digest(), m.console]);
	return { rec: b.rec!, said: b.m.console.replace(/\r/g, ""), same: key(a.m) === key(b.m) };
};
const boot = async (cmd: string, observe: Omit<ObserverOptions, "recorder">) => {
	const image = { ...loadImage({ kernel: OBSERVER_KERNEL, memoryMiB: 64 }), exact: true }; image.initrd = initrd(files, cmd, image.initrd);
	const rec = new Observer({ recorder: loadRecorder(), ...observe }); return { image, rec, m: await Machine.boot({ image, seed: 1, observer: rec }) };
};
const decided = (r: Rec): boolean => r.use !== "" && (r.b === 0x5eed1n || r.a === 0x5eed1n) || r.kind === "sub" && r.a >> 4n === 0x5eedn;

const tests: Record<string, () => Promise<void>> = {
	// A copy of a machine, watched with its system calls: what its kernel still has to say about programs that started long ago isn't news.
	async fork() {
		const N = 40, want = Array.from({ length: N }, (_, i) => String(i)), kids = want.filter((_, i) => i % 5 === 2);
		for (const at of [6, 14, 23, 37, 52]) for (const how of ["with known()", "without"]) {
			const { image, rec, m } = await boot(`${PROG} fork ${N}`, { programs: [PROG], classes: ["branch"], calls: true });
			await m.run({ until: at * 1e6 }); const s = await m.snapshot(), known: Known | undefined = how === "without" ? undefined : structuredClone(rec.known()); rec.finish(); m.dispose();
			const two = new Observer({ recorder: loadRecorder(), programs: how === "without" ? undefined : [PROG], classes: ["branch"], calls: true, known }), f = await Machine.restore(s, { image, observer: two });
			await f.run({ console: /init: done \d+/, until: 60e9 }); two.finish();
			const plain = await Machine.restore(s, { image }); await plain.run({ console: /init: done \d+/, until: 60e9 });
			const all: Call[] = [...rec.calls(), ...two.calls()], wrote = (c: Call): boolean => c.name === "write" && c.tgid !== 1 && (how === "without" ? /^\d+$/.test(text(c.given[0])) : c.files[0] === "/run/log");
			const starts = all.filter((c) => c.name === "start" && c.paths[1] === "child").map((c) => c.paths[2]!), said = all.filter(wrote).map((c) => text(c.given[0])), st = two.stats();
			const odd = two.calls().filter((c) => c.name === "start" && c.paths[0] !== PROG && !(how === "without" && c.paths.length < 9));
			check(`a copy from ${at} ms, ${how}: each write and each start once, the run as without`, String(said) === String(want) && String(starts) === String(kids) && !odd.length && JSON.stringify(plain.digest()) === JSON.stringify(f.digest()) && !st.gaps && !st.wrongWay, { said, starts, odd: odd.length, copy: two.calls().length, st });
			f.dispose(); plain.dispose();
		}
	},
	// Flags from MSR NZCV that equal the last comparison's: they aren't its flags.
	async msr() {
		const { rec, same } = await go("msr 300", { distinct: false }), r = [...rec.records()], odd = r.filter((x) => x.use === "branch" && x.a === 77n && x.b === 77n), un = r.filter((x) => x.kind === "flags");
		check("flags put back by the program: no comparison is named", same && !odd.length && un.length === 300 && r.filter((x) => x.use === "select" && x.a === 77n).length === 300, { odd: odd.length, unknown: un.length, first: odd[0] && explain(odd[0]) });
	},
	// Not watched for a while: what a thread compared before that is over. It has to stop and go on between the comparison and the
	// branch for that to show, so this tries both places of a loop of two instructions for each.
	async pause() {
		let odd = 0, seen = 0, first = ""; const between: number[] = [];
		for (let k = 0; k < 8; k++) {
			const { m, rec } = await boot(`${PROG} count 900000`, { programs: [PROG], distinct: false });
			while (![...rec.records()].some((r) => r.kind === "sub" && r.b === 1n && r.a === 899_000n) && m.vtime < 5e9) await m.run({ insns: m.icount + 1000, until: 60e9 });
			await m.run({ insns: m.icount + 100_000 + (k & 1), until: 60e9 }); rec.on = false; await m.run({ insns: m.icount + 500_000 + (k >> 1 & 1), until: 60e9 }); const from = m.icount; rec.on = true;
			await m.run({ insns: from + 100_000, until: 60e9 }); rec.finish();
			const r = [...rec.records()], i = r.findIndex((x) => x.at >= from), a = r[i]!, b = r[i + 1]!; seen += +!!b; if (a.kind === "flags") between.push(k);
			if (a.kind !== "flags" && a.a !== b.a + 1n) { odd++; first ||= `${explain(a)}, then ${explain(b)}`; }
			m.dispose();
		}
		check("the first decision after a pause: its own values or none", !odd && seen === 8 && between.length > 0, { odd, seen, between, first });
	},
	// Programs started with vfork, posix_spawn, system and popen run before the kernel says that they were made.
	async start() {
		const N = 30, kids = 20, more = { "/bin/kid": files[PROG]! };
		for (const programs of [["/bin/kid"], undefined]) {
			const { m, rec } = await run({ files: { ...files, ...more }, cmd: `${PROG} start ${N}; sleep 0.1`, observe: { programs, classes: ["branch", "select"], distinct: false, calls: true } });
			const r = [...rec!.records()].filter((x) => x.kind === "sub" && x.b === 0x5eed1n), w = rec!.calls().filter((c) => c.name === "write" && c.files[0] === "/run/kid"), left = rec!.known().procs.filter((p) => p.path !== "/bin/busybox");
			check(`${kids} of ${N} programs started in five ways, ${programs ? "only those watched" : "all watched"}: each decision and write under its own name, none left at the end`, /done 0/.test(m.console) && r.length === 40 * kids && r.every((x) => x.file === "/bin/kid") && w.length === kids && !left.length, { decisions: r.length, names: [...new Set(r.map((x) => x.file))], writes: w.length, left });
			m.dispose();
		}
		// Copies taken along the way, and where the host took the start of a program out of the kernel's buffer after the observer's last look at it.
		const image: any = { ...loadImage({ kernel: OBSERVER_KERNEL, memoryMiB: 64 }), exact: true }; image.initrd = initrd({ ...files, ...more }, `${PROG} start ${N}; sleep 0.1`, image.initrd);
		const mk = (known?: Known): Observer => new Observer({ recorder: loadRecorder(), programs: ["/bin/kid"], classes: ["branch", "select"], distinct: false, calls: true, known });
		// Is there a program's start (type 3) between what the observer had read and what the host has taken? It is rare at one moment, so
		// what was known a little before the snapshot is used for some copies: they have to catch up from the kernel's buffer in the same way.
		const one = mk(); let gap = (_: Known): boolean => false;
		const m = await Machine.boot({ image, seed: 1, faults: { preempt: { everyNs: 100_000, maxNs: 50_000 } }, observer: { attach: (h: any) => {
			gap = (k) => {
				const d = new DataView(h.memory.buffer), t = h.telemetry(), ring = d.getUint32(t + 16, true), tail = d.getUint32(t + 28, true);
				for (let a = k.seen ?? tail; (tail - a | 0) > 0;) { const p = ring + (a & 0xfffff); if (d.getUint16(p, true) === 3) return true; a += d.getUint16(p + 2, true) || 0x100000 - (a & 0xfffff); }
				return false;
			};
			return one.attach(h);
		} } });
		const taken: { s: any; known: Known; at: number; gap: boolean }[] = []; let steps = 0, before: Known | undefined;
		while (!/init: done/.test(m.console) && taken.filter((x) => x.gap).length < 8) {
			await m.run({ insns: m.icount + 8000, until: 60e9 }); let s: any; try { s = await m.snapshot(); } catch { continue; } // refused while a program is being changed
			const now = structuredClone(one.known()), g = !!before && gap(before); if (g || ++steps % 25 === 0) taken.push({ s, known: g ? before! : now, at: m.icount, gap: g });
			if (g || !before || (now.seen! - before.seen! | 0) > 500_000) before = now;
		}
		await m.run({ console: /init: done \d+/, until: 60e9 }); one.finish(); const behind = taken.filter((x) => x.gap).length; let wrong = 0, first = "", far = 0;
		for (const { s, known, at } of taken) {
			const two = mk(known), f = await Machine.restore(s, { image, observer: two }); await f.run({ console: /init: done \d+/, until: 60e9 }); two.finish();
			const r = [...[...one.records()].filter((x) => x.at < at), ...two.records()].filter((x) => x.kind === "sub" && x.b === 0x5eed1n), names = new Set(r.map((x) => x.file)); const missed = two.stats().missed; far += +!!missed;
			if (!missed && (r.length !== 40 * kids || names.size !== 1 || !names.has("/bin/kid"))) { wrong++; first ||= `at ${at}: ${r.length} decisions of ${[...names]}`; }
			f.dispose();
		}
		m.dispose();
		check(`${taken.length} copies, ${behind} of them where the host took a program's start first: the same count in the original and its copy together, or the copy says that it missed something`, !wrong && taken.length > behind && behind > far, { copies: taken.length, behind, far, wrong, first, missed: one.stats().missed });
		const old = mk({ ...taken.at(-1)!.known, seen: 0 }), f = await Machine.restore(taken.at(-1)!.s, { image, observer: old }); await f.run({ insns: f.icount + 10_000, until: 60e9 });
		check("a copy that is told what was known much earlier says that it missed something", old.stats().missed > 0, old.stats()); f.dispose();
	},
	// The main thread leaves with pthread_exit(), the others go on.
	async leader() {
		const { rec, said, same } = await go("leader", { distinct: false, calls: true }), r = [...rec.records()].filter(decided), w = rec.calls().filter((c) => c.name === "write" && Number(c.args[0]) === 3), t = new Set(r.map((x) => x.tid));
		check("a program whose main thread ended first: 200 decisions, 20 writes, 4 threads", same && /done 0/.test(said) && r.length === 200 && t.size === 4 && !t.has(r[0]!.tgid) && w.length === 20 && r.filter((x) => (x.cond === "eq") === x.taken ? x.a === 0x5eed1n : x.a !== 0x5eed1n).length === 200 && rec.history.filter((h) => h.path === PROG).length === 1, { decisions: r.length, threads: t.size, writes: w.length, history: rec.history });
		check("it is over when the last one ends", !rec.known().procs.some((p) => p.path === PROG), rec.known().procs);
	},
	// Lengths that the kernel cuts down or refuses.
	async long() {
		const { rec, said, same } = await go("long", { classes: [], calls: true }), c = rec.calls().filter((x) => x.args[1] !== undefined && ["write", "writev", "ppoll"].includes(x.name) && Number(x.args[0]) !== 1);
		check("lengths of terabytes: the run goes on, what is there is recorded, the rest counts as cut", same && /write 2147479552\nwritev 2147479552\nminus -1\nppoll -1\niov -1\n/.test(said) && c.length === 5 && c.slice(0, 4).every((x) => x.cut > 0) && c[0]!.given[0]!.length >= 65536 && text(c[1]!.given[0]) === "abc" && c[1]!.given[1]!.length >= 65536 && !c[4]!.cut && !c[4]!.given.length, { said: said.slice(-200), c: c.map((x) => [x.name, x.ret, x.cut, x.given.slice(0, 4).map((g) => g.length)]) });
	},
	// A result may say how much there was, not how much the program got.
	async got() {
		const { rec, said, same } = await go("got", { classes: [], calls: true }), of = (k: string): Call => rec.calls().find((c) => c.name === k)!, s = rec.callStats()!;
		check("the runs are the same", same && /recv 20\nfionread 3\nselect 1\nname 16\nsendfile 2600\ncopied 2600\n/.test(said), said.slice(-200));
		check("recv with MSG_TRUNC: the 4 bytes that fit, of 20", text(of("recvfrom").got[0]) === "0123" && of("recvfrom").ret === 20n, of("recvfrom").got.map(text));
		check("an address longer than its buffer: the 4 bytes that fit, of 16", of("getsockname").got[0]?.length === 4, of("getsockname").got.map((g) => g.length));
		const io = rec.calls().find((c) => c.name === "ioctl" && c.args[1] === 0x541bn);
		check("ioctl(FIONREAD) and select: with their results", io?.got[0]?.[0] === 3 && !io.noData && of("pselect6").got[0]?.length === 8 && !of("pselect6").noData && of("pselect6").got[0]!.some((x) => x), [io?.got[0], of("pselect6").got]);
		check("sendfile and copy_file_range: say that their data isn't here, and are counted", of("sendfile").noData && of("copy_file_range").noData && s.noData >= 2 && !of("recvfrom").noData, s);
	},
	// Many mappings of code.
	async many() {
		const { rec, said, same } = await go("many 3000", { code: "all", distinct: false }), r = [...rec.records()], v = r.filter((x) => x.file === "/run/code" && x.use === "select");
		check("3,000 pieces of code: all watched", same && /many 2\n/.test(said) && v.length === 3000 && v.every((x, i) => x.a === BigInt(i) && x.offset === 4) && r.some(decided), { seen: v.length, said: said.slice(-120) });
	},
	// The program writes over its code.
	async code() {
		const { rec, same } = await go("code", { code: "all", distinct: false }), r = [...rec.records()].filter((x) => x.file === "/run/code"), st = rec.stats();
		check("changed code: not under the old instruction, but counted", same && r.length === 1 && r[0]!.a === 1n && st.changed === 1, { r: r.map(explain), changed: st.changed });
	},
	// What the recorder has no record for.
	async vec() {
		const o: Omit<ObserverOptions, "recorder"> = { classes: ["load", "cas"], distinct: false }, a = await go("not", o), b = await go("vec", o); // libc has some of its own
		check("LD1, LD1R and CASP are counted", a.same && b.same && b.rec.stats().unseen - a.rec.stats().unseen === 3, [a.rec.stats().unseen, b.rec.stats().unseen]);
	},
};
for (const [k, f] of Object.entries(tests)) {
	if (arg("only") && arg("only") !== k) continue;
	if (has("here")) { try { await f(); } catch (e) { check(k, false, String(e).slice(0, 300)); } continue; }
	// In a process of its own, since one of these faults was that a run never ended.
	const p = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), `only=${k}`, "here", ...(has("verbose") ? ["verbose"] : [])], { encoding: "utf8", timeout: 120_000, killSignal: "SIGKILL" });
	process.stdout.write(p.stdout); process.stderr.write(p.stderr);
	n += p.stdout.split("\n").filter((l) => /^(ok|FAIL)/.test(l)).length; fail += (p.stdout.match(/^FAIL/gm) ?? []).length;
	if (p.signal) { n++; fail++; console.log(`FAIL ${k}: didn't end`); } else if (p.status !== 0 && !/^FAIL/m.test(p.stdout)) { n++; fail++; console.log(`FAIL ${k}: ended with ${p.status}`); }
}
if (!n) { console.error("NOT CHECKED: no such test"); process.exit(2); }
if (!has("here")) console.log(`${n - fail} of ${n}\n${fail ? "FAILED" : "OK"}`);
process.exit(fail ? 1 : 0);

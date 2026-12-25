// SPDX-License-Identifier: MIT
// node test.mjs [PART ...]: the parts are off, sweep, see, start, files, misses, clock, replay, plants. Without one, all of them.
import fs from "node:fs"; import { Filter, names } from "./filter.mjs"; import { Machine, start, run, dir } from "./kit.mjs";
const systems = (process.env.OS ?? "linux freebsd").split(" "), wanted = process.argv.slice(2), t0 = performance.now(); let bad = 0, n = 0;
const check = (what, ok, saw = "") => { n++; if (!ok) bad++; console.log(`${ok ? "ok " : "NOT"} ${what}${saw === "" ? "" : `: ${saw}`}`); return ok; };
const part = (name, f) => { if (!wanted.length || wanted.includes(name)) { console.log(`== ${name}`); for (const os of systems) f(os); } };
let r_ = false; const one = (s) => s.replace(/\n/g, " | "), same = (a, b) => JSON.stringify(a) === JSON.stringify(b), MARK = 0x5157n;

/** A symbol of the guest's kernel. */
const symbol = (os, name) => {
	const b = fs.readFileSync(`${dir}/${os === "linux" ? "linux.map" : "freebsd.kernel"}`); if (os === "linux") return BigInt(`0x${b.toString("latin1").match(new RegExp(`^(\\S+) \\S ${name}$`, "m"))[1]}`);
	const u = (o) => Number(b.readBigUInt64LE(o)); for (let k = 0; k < b.readUInt16LE(60); k++) { const s = u(40) + 64 * k; if (b.readUInt32LE(s + 4) !== 2) continue; const str = u(u(40) + 64 * b.readUInt32LE(s + 40) + 24);
		for (let o = u(s + 24); o < u(s + 24) + u(s + 32); o += 24) { const p = str + b.readUInt32LE(o); if (b.toString("latin1", p, p + name.length + 1) === `${name}\0`) return b.readBigUInt64LE(o + 8); } }
};
/** The numbers for which this kernel has code, from the table in the running guest's memory. */
export const implemented = (os) => {
	const m = start(os), linux = os === "linux", size = linux ? 8 : 32, count = linux ? 473 : 595, at = symbol(os, linux ? "sys_call_table" : "sysent"), none = (linux ? ["__arm64_sys_ni_syscall"] : ["nosys", "lkmnosys"]).map((s) => symbol(os, s));
	const k = m.x.peek(at, size * count), b = Buffer.from(m.x.memory.buffer.slice(m.x.peek_ptr(), m.x.peek_ptr() + k)); return Array.from({ length: count }, (_, i) => i).filter((i) => !none.includes(b.readBigUInt64LE(i * size)));
};
const marked = (kind) => ({ "*": (c) => c.args[5] !== MARK ? c.go() : kind === "deny" ? c.fail(77 + c.nr % 50) : c.reply(0x1234567800000000n + BigInt(c.nr), c.nr + 5) });
const swept = (said) => { const l = [...said.matchAll(/: (\d+) of (\d+) (denied|faked)/g)]; return l.length > 0 && l.every(([, a, b]) => a === b); };
const secret = (path, os) => ({ openat: (c) => c.text(1) === path && (c.args[2] & 3n) === 0n ? c.fail("ENOENT") : c.go(), ...(os === "linux" ? { openat2: (c) => c.text(1) === path ? c.fail("ENOENT") : c.go() } : {}) });

part("off", (os) => { // seed 3, from power on, so that the boot is in it too
	const work = os === "linux" ? "for i in 1 2 3; do (echo $i; cat /data/secret; date) & done; wait; sqlite3 /data/a.db 'create table t(a); insert into t select hex(randomblob(9)); select a from t'" : "for i in 1 2 3; do (echo $i; cat /etc/hosts; date) & done; wait; od -N 9 -tx1 /dev/random > /data/r; fsync /data/r; cat /data/r";
	const go = (wasm, f) => { const m = Machine.boot(os, 3, wasm); const g = f?.(m); m.ready().type(work).run(1e12); return { ...m.end(), stops: g?.stops ?? 0, said: m.said }; };
	const a = go("released"), b = go("filter"), c = go("filter", (m) => new Filter(m, os, { "*": (c) => c.go() })), s = c.stops; delete a.stops; delete b.stops; delete c.stops;
	check(`${os}: with the filter off, the machine ends as the released one`, same(a, b), JSON.stringify({ ...b, said: undefined }));
	check(`${os}: and also when every call since power on stops and is let go`, same(a, c) && s > 100, `${s} calls`);
});

part("sweep", (os) => {
	const has = implemented(os); check(`${os}: the kernel's own table has ${has.length} calls, and names for all`, has.every((i) => names(os)[i]), has.filter((i) => !names(os)[i]).join(" "));
	for (const kind of ["deny", "fake"]) { const seen = new Set(), rule = marked(kind)["*"]; const r = run(os, `probe sweep ${kind} 1022`, { "*": (c) => { if (c.args[5] === MARK) seen.add(c.nr); rule(c); } });
		const real = has.filter((i) => os === "linux" || (i !== 0 && i !== 198)); check(`${os}: each of ${real.length} calls ${kind === "deny" ? "denied" : "faked"}, x0 to x30 and the flags compared`, swept(r.said) && real.every((i) => seen.has(i)), one(r.said)); }
});

part("see", (os) => { // the kernel's own count of calls against ours
	const rules = (f) => ({ "*": f }); let gone = 0, answered = 0, mark = 0; const got = [];
	if (os === "freebsd") { // `sysctl` prints how many calls the kernel has had since power on, its own included
		const m = Machine.boot(os), f = new Filter(m, os, rules((c) => { if (c.name === "getppid") { answered++; return c.fail("EIO"); } gone++; if (c.name === "__sysctl") mark = gone; if (c.name === "write") { const t = c.bytes(c.args[1], Number(c.args[2])).toString().trim(); if (/^\d{3,}$/.test(t)) got.push([Number(t), mark]); } }));
		m.ready().type("sysctl -n vm.stats.sys.v_syscall; probe loop 500; cat /etc/hosts; sysctl -n vm.stats.sys.v_syscall").run(1e12); const all = f.stops;
		check(`${os}: the kernel counts the calls that we let go, all of them, and none that we answered`, got.length === 2 && got.every(([a, b]) => a === b) && answered >= 500, `kernel ${got.map((g) => g[0])}, host ${got.map((g) => g[1])}, answered ${answered}, all ${all}`);
	} else { // the kernel's tracepoint for calls, switched on and off by a write each
		let on = false, count = 0; const r = run(os, "mount -t tracefs t /sys/kernel/tracing; cd /sys/kernel/tracing/events/raw_syscalls/sys_enter; echo 1 > enable; probe loop 500; cat /etc/passwd > /dev/null; ls / > /dev/null; echo 0 > enable; cat ../../../per_cpu/cpu0/stats | grep -E '^(entries|overrun)'", rules((c) => {
			if (c.name === "getppid") { answered++; return c.fail("EIO"); } if (on) count++; if (c.name === "write") { const t = c.bytes(c.args[1], Number(c.args[2])).toString(); if (t === "1\n") on = true; if (t === "0\n") on = false; } }));
		const k = [...r.said.matchAll(/(?:entries|overrun): (\d+)/g)].reduce((a, b) => a + +b[1], 0); check(`${os}: the kernel's tracepoint sees the calls that we let go, all of them, and none that we answered`, k === count && count > 50 && answered >= 500, `kernel ${k}, host ${count}, answered ${answered}`);
	}
});

part("start", (os) => {
	const linux = os === "linux"; let r = run(os, "probe first; probe exec /bin/probe", { getppid: (c) => c.fail("EIO") });
	check(`${os}: the first call of a program, of a forked and a vforked child`, r.said.split("\n").filter((l) => l === "program -5 child -5 vfork child -5").length === 2, one(r.said));
	let k = 0; r = run(os, "probe restart", { read: (c) => c.args[2] === MARK && ++k === 4 ? c.fail("EIO") : c.go() }); check(`${os}: a call that the kernel makes again after a signal comes by us each time`, r.said.startsWith("read said -5 after signals: 3"), one(r.said));
	r = run(os, "probe exit; echo $?", { [linux ? "exit_group" : "exit"]: (c) => c.args[0] === 5n ? c.fail("EPERM") : c.go() }); check(`${os}: a refused exit comes back to the program`, r.said.includes("exit said -1"), one(r.said));
	r = run(os, "probe clock; echo $?", { clock_gettime: (c) => c.end(42) }); check(`${os}: the program ends at its call`, /^42$/m.test(r.said) && !r.said.includes("seconds"), one(r.said));
	r = run(os, "probe sigreturn; echo $?", { [linux ? "rt_sigreturn" : "sigreturn"]: (c) => c.fail("EPERM") }, 20e6); check(`${os}: a refused return from a signal handler (care: the program is lost)`, !r.said.includes("after 1"), `${one(r.said)}${r.off ? "" : " (still running, at the same call again and again)"}, ${r.f.stops} calls`);
	r = run(os, "probe step", { getppid: (c) => c.fail("EIO") }); const real = run(os, "probe step"), steps = (s) => Number(/steps (\d+)/.exec(s)?.[1]); check(`${os}: ${linux ? "DIFFERS, a debugger that steps over an answered call gets one stop less than for a real one, where Linux adds one of its own" : "a debugger steps over an answered call as over a real one"}`, /refused 20/.test(r.said) && /refused 0/.test(real.said) && steps(r.said) > 60 && steps(r.said) + (linux ? 20 : 0) === steps(real.said), `${one(r.said)}; without the rule: ${one(real.said)}`);
	r = run(os, "probe odd; echo $?", { getppid: (c) => c.fail("EIO") }); check(`${os}: \`svc 1\` ${linux ? "is a call like any other" : "is no call for this kernel, and stays an illegal instruction"}`, linux ? r.said.includes("svc 1 said -5") : /^132$/m.test(r.said), one(r.said));
});

part("files", (os) => {
	const linux = os === "linux", file = linux ? "/data/secret" : "/etc/hosts"; let r = run(os, `cat ${file} | wc -c; cat ${linux ? "/etc/hosts" : "/etc/services"} | wc -c; test -e ${file} && echo there`, secret(file, os));
	check(`${os}: cat is told that a file isn't there, and others are`, /No such file/.test(r.said) && /^ *0$/m.test(r.said) && /^ *[1-9]\d+$/m.test(r.said) && /^there$/m.test(r.said), one(r.said));
	const eio = { fsync: (c) => c.fail("EIO"), fdatasync: (c) => c.fail("EIO") }, one_ = linux ? "sqlite3 /data/a.db 'create table t(a); insert into t values(1)'" : "echo x > /data/x; fsync /data/x";
	r = run(os, `${one_}; echo $?`, eio); const free = run(os, `${one_}; echo $?`); check(`${os}: ${linux ? "sqlite3" : "fsync(1)"} hears of a failed fsync`, /I\/O error|Input\/output error/i.test(r.said) && /^0$/m.test(free.said), `${one(r.said)}; without the rule: ${one(free.said)}`);
	r = run(os, "redis-server --appendonly yes --appendfsync always --save '' --daemonize yes --dir /data --logfile /data/log > /dev/null; until redis-cli ping | grep -q PONG; do sleep 0.1; done; redis-cli set a 1; grep -i fsync /data/log", { "*": (c) => { if (r_ && /^f(data)?sync$/.test(c.name)) return c.fail("EIO"); if (c.name === "write" && c.args[2] < 200n && c.bytes(c.args[1], Number(c.args[2])).includes("PONG")) r_ = true; } }); check(`${os}: Redis stops when its fsync fails`, /Can't persist AOF for fsync error/.test(r.said), one(r.said).slice(0, 300)); r_ = false;
});


part("misses", (os) => {
	const linux = os === "linux"; let r;
	if (linux) {
		r = run(os, "probe ring /data/secret; cat /data/secret", secret("/data/secret", os)); check(`${os}: MISSED, io_uring opens and reads a file without the call openat`, r.said.includes("by io_uring 9 a secret") && r.said.includes("No such file"), one(r.said));
		r = run(os, "probe ring /data/secret", { io_uring_setup: (c) => c.fail(38) }); check(`${os}: a rule for io_uring_setup closes that way`, r.said.includes("io_uring_setup -38"), one(r.said));
		r = run(os, "echo fine > /fine; echo SECRET > /secret; rules ptrace; rules race; rules race2; rules absent", secret("/secret", os)); check(`${os}: MISSED, a debugger in the guest changes the name after we looked`, r.said.includes("debugger 1"), one(r.said));
		check(`${os}: another thread that changes the name all the time wasn't quicker than us (which proves nothing: nobody holds it back)`, r.said.split("\n").filter((l) => /^secret 0 told/.test(l)).length === 2);
		check(`${os}: a name in a page that isn't in memory is found all the same`, r.said.split("\n").filter((l) => l === "secret -1 2 fine 1").length === 3 && r.f.faults > 0, `${r.f.faults} page faults`);
	} else { r = run(os, "kldload linux64; probe first; probe-linux first", { getppid: (c) => c.fail("EIO") }); check(`${os}: MISSED, a Linux program on FreeBSD has Linux's numbers`, r.said.includes("program -5") && /program \d+/.test(r.said), one(r.said)); }
	r = run(os, "probe bad", secret("/x", os)); check(`${os}: DIFFERS, a rule that reads a name at a bad address: the program dies, where the kernel says EFAULT`, !r.said.includes("said -14"), one(r.said));
	const m = start(os), has = m.x.peek(symbol(os, linux ? "compat_sys_call_table" : "freebsd32_sysent"), 64); r = run(os, "thirtytwo; echo $?", { "*": (c) => c.go() });
	check(`${os}: the kernel has a table for 32 bit programs, but the processor says it can't run them, and the kernel refuses one`, has === 64 && !/^7$/m.test(r.said) && (linux || /Exec format error/.test(r.said)), one(r.said));
});

part("clock", (os) => {
	for (const clock of [undefined, "calls"]) { let k = 0; const b = Buffer.alloc(16); b.writeBigInt64LE(946684800n); const r = run(os, "date; probe clock; date", { clock_gettime: (c) => { k++; c.write(c.args[1], b); c.reply(0); } }, 60e9, { clock });
		const old = r.said.split("\n").filter((l) => /UTC 2000/.test(l)).length; check(`${os}: ${clock ? "with { clock: \"calls\" }, `date` asks and is told 2000" : "MISSED, `date` reads the time without a call; a program that makes the call is told 2000"}`, r.said.includes("seconds 946684800") && old === (clock ? 2 : 0) && (clock ? k > 2 : k === 1), `${k} calls; ${one(r.said)}`); }
});

part("replay", (os) => {
	const linux = os === "linux", file = linux ? "/data/secret" : "/etc/hosts", work = `for i in 1 2 3 4; do (cat ${file}; probe loop 300; probe first; echo $i; probe save /data/$i) & done; wait; od -N 9 -tx1 /dev/urandom`;
	const rules = { ...secret(file, os), getppid: (c) => c.fail("EIO"), fsync: (c) => c.x.icount() & 1n ? c.fail("EIO") : c.go() }, go = (seed, pieces, on = true) => { const m = start(os); m.x.reseed(BigInt(seed)); m.x.interruptions(200_000n, 1_000_000n); if (on) new Filter(m, os, rules); m.type(work); const t = Number(m.x.vtime()); if (pieces) for (let k = seed, at = t; !m.run(at); k = (k * 48271) % 2147483647) at = Number(m.x.vtime()) + 1 + k % 90000; else m.run(1e12); return { ...m.end(), said: m.said, module: undefined }; };
	const seeds = [1, 2, 3, 4], a = seeds.map((s) => go(s, false)), b = seeds.map((s) => go(s, true)); check(`${os}: the same seed and rules, in one go and in pieces`, a.every((x, i) => same(x, b[i])), `${a.filter((x, i) => same(x, b[i])).length} of ${seeds.length} the same, ${new Set(a.map((x) => x.ram)).size} different ends; ram ${a[0].ram}`);
	const m = start(os), f = new Filter(m, os, rules); m.x.interruptions(200_000n, 1_000_000n); m.type(work); const t = Number(m.x.vtime()), middle = []; let at = t; const run_ = m.x; // stop half way, once between calls and once while a call waits for its answer
	while (f.stops < 300) m.run(at += 50_000); middle.push(m.snapshot()); m.x.stop_at(linux ? 173 : 39, 1); while (run_.run(BigInt(at += 5_000)) !== 2); middle.push(m.snapshot()); f.decide(); m.run(1e12); const whole = m.end();
	const ends = middle.map((s) => { const c = Machine.restore(s), g = new Filter(c, os, rules); if (c.x.waits() >= 0) g.decide(); c.run(1e12); return c.end(); }); check(`${os}: from a snapshot in the middle, and from one while a call waits`, ends.every((e) => same(e, whole)), `${ends.filter((e) => same(e, whole)).length} of 2 as the original that ran on, at 300 of ${f.stops} calls`);
	check(`${os}: and without the rules it's another end`, go(1, false, false).ram !== a[0].ram);
});

part("plants", (os) => { // mistakes on purpose: does the sweep notice?
	const freebsd = os === "freebsd", sweep = (kind, change, wasm, limit = 1e9) => { const m = wasm ? Machine.boot(os, 1, wasm).ready() : start(os), f = new Filter(m, os, marked(kind)); change?.(f, m); m.type(`probe sweep ${kind} 1022`); const off = m.run(Number(m.x.vtime()) + limit); return { ok: off && swept(m.said), said: one(m.said).slice(0, 150) }; };
	const noticed = (what, r) => check(`${os}: noticed: ${what}`, !r.ok, r.said); check(`${os}: nothing planted`, sweep("deny").ok && sweep("fake").ok);
	if (freebsd) noticed("an error without the carry flag", sweep("deny", (f) => { const x = f.m.x; f.m = { x: { ...x, answer: (a, b) => x.answer(a, b, 0) } }; }));
	noticed("a second result where there is none", sweep(freebsd ? "deny" : "fake", (f) => { const x = f.m.x; f.m = { x: { ...x, answer: (a, b, k) => { x.set_reg(1, 5n); x.answer(a, b, k); } } }; }));
	noticed("number 300 forgotten", sweep("deny", (f, m) => m.x.stop_at(300, 0)));
	if (freebsd) noticed("syscall() and __syscall() forgotten", sweep("deny", (f) => { f.freebsd = false; f.rules.set("*", (c) => c.args[5] === MARK ? c.x.answer(BigInt(77 + c.nr % 50), 0n, 2) : c.go()); }));
	if (fs.existsSync(`${dir}/planted.wasm`)) noticed("the program counter stays at the call (planted.wasm)", sweep("deny", null, "planted", 20e6)); else check("planted.wasm is there", false);
});
console.log(`${n - bad} of ${n} as expected, ${((performance.now() - t0) / 1000).toFixed(0)} s`); process.exitCode = bad ? 1 : 0;

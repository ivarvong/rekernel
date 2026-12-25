// SPDX-License-Identifier: MIT
// Rules for a guest's system calls, from outside: the kernel hears only of the calls that a rule lets go.
//   const f = new Filter(machine, "linux", { openat: (c) => c.text(1) === "/etc/secret" ? c.fail("ENOENT") : c.go(), fsync: (c) => c.fail("EIO") });
//   machine.run(...) works as before. A rule for "*" gets every call that has no rule of its own.
// A rule ends with one of: go(), fail(error), reply(x0, x1), end(code). A rule that returns nothing lets the call go.
import fs from "node:fs";
const here = (f) => JSON.parse(fs.readFileSync(new URL(f, import.meta.url)));
const errors = { EPERM: 1, ENOENT: 2, EINTR: 4, EIO: 5, EBADF: 9, ENOMEM: 12, EACCES: 13, EINVAL: 22, ENOSPC: 28, EROFS: 30 }; // the same on both
/** Names by number. */
export const names = (os) => os === "linux" ? here("linux-7.3.json") : Object.fromEntries(Object.entries(here("../freebsd/freebsd-14.5.json").calls).map(([n, c]) => [n, c.name]));
class Absent { constructor(va, n, write) { Object.assign(this, { va, n, write }); } }

class Call {
	constructor(f) {
		const x = f.m.x, r = (i) => BigInt.asUintN(64, x.reg(i)); let nr = Number(r(8) & 0xffffffffn), first = 0;
		// FreeBSD's syscall() and __syscall(): the number is the first argument, and the others move up.
		if (f.freebsd && (nr === 0 || nr === 198)) { this.by = nr; nr = Number(r(0) & 0xffffffffn); first = 1; }
		Object.assign(this, { f, x, nr, name: f.names[nr] ?? `call_${nr}`, args: Array.from({ length: first ? 7 : 6 }, (_, i) => r(i + first)), done: false });
	}
	/** Bytes of the program's memory. A page that isn't there yet is brought by the guest's own kernel first, and then the rule runs again. */
	bytes(va, n) { va = BigInt.asUintN(64, va); const k = this.x.peek(va, n); if (k < n) throw new Absent(va, n, 0); return Buffer.from(new Uint8Array(this.x.memory.buffer, this.x.peek_ptr(), k)); }
	/** The text that argument i points to. */
	text(i, cap = 4096) { let va = this.args[i], out = Buffer.alloc(0); while (out.length < cap) { const b = this.bytes(va, 4096 - Number(va & 4095n)), z = b.indexOf(0); if (z >= 0) return Buffer.concat([out, b.subarray(0, z)]).toString("latin1"); out = Buffer.concat([out, b]); va += BigInt(b.length); } return out.toString("latin1", 0, cap); }
	/** Puts bytes into the program's memory, for a made-up result. */
	write(va, b) { va = BigInt.asUintN(64, va); const p = this.x.poke_buffer(b.length); new Uint8Array(this.x.memory.buffer, p, b.length).set(b); if (!this.x.poke(va)) throw new Absent(va, b.length, 1); }
	go() { this.x.release(); this.done = "go"; }
	fail(e) { e = BigInt(errors[e] ?? e); if (this.f.freebsd) this.x.answer(e, 0n, 2); else this.x.answer(-e, 0n, 0); this.done = "fail"; }
	reply(x0, x1 = 0) { if (this.f.freebsd) this.x.answer(BigInt(x0), BigInt(x1), 1); else this.x.answer(BigInt(x0), 0n, 0); this.done = "reply"; }
	/** The call becomes the one that ends the whole program. */
	end(code = 1) { this.x.set_reg(8, BigInt(this.f.freebsd ? 1 : 94)); this.x.set_reg(0, BigInt(code)); this.x.release(); this.done = "end"; }
}

export class Filter {
	constructor(m, os, rules = {}, { clock } = {}) {
		Object.assign(this, { m, freebsd: os === "freebsd", names: names(os), clock, seen: new Set(), rules: new Map(), stops: 0, faults: 0 }); const run = m.x.run;
		const nr = Object.fromEntries(Object.entries(this.names).map(([n, s]) => [s, +n]));
		for (let i = 0; i < 1024; i++) m.x.stop_at(i, 0);
		for (const [k, rule] of Object.entries(rules)) { const n = k === "*" ? k : /^\d+$/.test(k) ? +k : nr[k]; if (n === undefined) throw new Error(`${os} has no call ${k}`); this.rules.set(n, rule); if (n !== "*") m.x.stop_at(n, 1); else for (let i = 0; i < 1024; i++) m.x.stop_at(i, 1); }
		if (this.freebsd && this.rules.size) { m.x.stop_at(0, 1); m.x.stop_at(198, 1); }
		m.x.filter(this.rules.size || clock ? 1 : 0);
		if (clock === "calls") for (let i = 0; i < 1024; i++) m.x.stop_at(i, 1);
		m.run = (until) => { for (until = BigInt(Math.floor(Number(until))); ;) { const r = run(until); if (r !== 2) return r === 1; this.decide(); } };
	}
	/** For { clock: "calls" }. Both kernels give programs a page from which the C library reads the time without a call, and name it in the list that a new program
	 *  finds on its stack. At a program's first call that entry is struck out, so that the library asks the kernel. The counter register itself stays readable. */
	hide() {
		const x = this.m.x, nr = Number(x.reg(8) & 0xffffffffn), ends = this.freebsd ? [1, 59, 492] : [93, 94, 221, 281]; if (ends.includes(nr)) return this.seen.clear(); // a new program may get an old one's page tables
		const space = x.reg(36); if (this.seen.has(space)) return; this.seen.add(space); const entry = this.freebsd ? 22n : 33n;
		for (let a = BigInt.asUintN(64, x.reg(34)) & ~4095n, i = 0; i < 64; i++, a += 4096n) {
			const n = x.peek(a, 8192) || x.peek(a, 4096); if (!n) return; const w = new BigUint64Array(x.memory.buffer.slice(x.peek_ptr(), x.peek_ptr() + n)), at = w.findIndex((v, k) => v === 6n && w[k + 1] === 4096n); // AT_PAGESZ
			if (at < 0) continue; for (let k = Math.max(at & 1, at - 80); k < at + 80; k += 2) if (w[k] === entry && w[k + 1] > 4096n && !(w[k + 1] & 7n)) { new BigUint64Array(x.memory.buffer, x.poke_buffer(8), 1)[0] = 1n; this.hidden = (this.hidden ?? 0) + x.poke(a + BigInt(8 * k)); return; } // AT_IGNORE
		}
	}
	decide() {
		this.stops++; const x = this.m.x; if (this.freebsd && x.waits() !== 0) return x.release(); // FreeBSD takes only `svc 0` for a call
		if (this.clock === "calls") this.hide();
		const c = new Call(this), rule = this.rules.get(c.nr) ?? this.rules.get("*"); if (!rule) return x.release();
		try { rule(c); } catch (e) {
			if (!(e instanceof Absent) || c.done) throw e; this.faults++; // the first page that is missing: the program takes the fault, and makes its call again
			for (let a = e.va; a < e.va + BigInt(e.n); a = (a | 4095n) + 1n) if (!x.reach(a, e.write)) return; throw new Error("a page is there and can't be read");
		}
		if (!c.done) c.go();
	}
}

// SPDX-License-Identifier: MIT
// The same diskette and hard disk in QEMU and in the machine: the files that come out are compared.
import { spawn } from "node:child_process"; import fs from "node:fs"; import net from "node:net"; import os from "node:os"; import path from "node:path"; import { Fat } from "../fat.mjs"; import { scancodes } from "../host.mjs";
/** QEMU's names for the keys that scancodes() makes: qcode numbers are set 1 codes, extended ones with bit 7. */
const keyEvents = (codes) => { const v = []; let ext = 0; for (const c of codes) { if (c === 0xe0) { ext = 0x80; continue; } v.push({ type: "key", data: { down: !(c & 128), key: { type: "number", data: (c & 127) | ext } } }); ext = 0; } return v; };
/** keys: typed one after the other as soon as `ready` (a file on C: can't be seen, so: after `after` ms). */
// slow: QEMU counts instructions to keep time. single: it translates one instruction at a time, because 8.2.2 gets a run of MASM wrong otherwise (CLAIMS.md, P6).
export async function qemu(a, c, { keys, after = 6000, gap = 40, limit = 120, cpu = "486", clock = "1990-06-01T09:00:00", slow = true, single = false } = {}) {
	const d = fs.mkdtempSync(path.join(os.tmpdir(), "q-")), fa = path.join(d, "a.img"), fc = path.join(d, "c.img"), qmp = path.join(d, "qmp"); fs.writeFileSync(fa, a); fs.writeFileSync(fc, c);
	const p = spawn("qemu-system-i386", ["-cpu", cpu, "-m", "1", "-display", "none", "-nodefaults", "-vga", "std", "-boot", "a", "-drive", `file=${fa},format=raw,if=floppy`, "-drive", `file=${fc},format=raw,if=ide`, "-device", "isa-debug-exit,iobase=0x501,iosize=1", "-rtc", `base=${clock},clock=vm`, ...(slow ? ["-icount", "shift=6,sleep=off"] : []), ...(single ? ["-accel", "tcg,one-insn-per-tb=on"] : []), "-qmp", `unix:${qmp},server=on,wait=off`], { stdio: ["ignore", "pipe", "pipe"] });
	let err = ""; p.stderr.on("data", (x) => (err += x)); const done = new Promise((r) => p.on("exit", r)), timer = setTimeout(() => p.kill("SIGKILL"), limit * 1000);
	if (keys) { await new Promise((r) => setTimeout(r, after)); const s = net.connect(qmp), send = (o) => s.write(JSON.stringify(o) + "\n"); s.on("data", () => {}); s.on("error", () => {}); send({ execute: "qmp_capabilities" }); for (const e of keyEvents(typeof keys === "string" ? scancodes(keys) : keys)) { send({ execute: "input-send-event", arguments: { events: [e] } }); await new Promise((r) => setTimeout(r, gap)); } }
	const code = await done; clearTimeout(timer); const out = fs.readFileSync(fc); fs.rmSync(d, { recursive: true }); return { code, err, files: Object.fromEntries(new Fat(out).files()), disk: out };
}

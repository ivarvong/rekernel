#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// The same machines in Node and in a Durable Object under a local workerd: are they the same, byte for byte?
//   node workerd/compare.ts [matrix] [memory] [selftest]    default: all three
//   node workerd/compare.ts --plant clock:500 [scenario]    drift on the workerd side only: must fail
// matrix     every scenario on every seed, one Durable Object each; then nine of them at once in one isolate.
// memory     how small a guest can be, what it costs the process and the isolate, and how big a snapshot is.
// selftest   plants four kinds of drift in workerd, and passes only if each is found.
// Exits 0 if everything holds. Env: WORKERD (the binary), SEEDS=1,2,3.
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { build } from "./build.ts";
import type { Job, JobResult, Step } from "./steps.ts";

const WORKERD = process.env.WORKERD ?? "workerd";
const SEEDS = (process.env.SEEDS ?? "1,2,3,a-fourth").split(",").map((s) => (/^\d+$/.test(s) ? Number(s) : s));

// ---- what runs -----------------------------------------------------------------------------------------------------------

const PROMPT = "~ # $", S = 1e9;
const digest: Step = { op: "digest" }, prompt: Step = { op: "run", console: PROMPT, until: 600 * S };
const sh = (text: string): Step[] => [{ op: "input", text: `${text}\n` }, prompt, digest];
const boot: Step[] = [prompt, digest];

const scenarios: Record<string, Omit<Job, "seed">> = {
	boot: { steps: boot },
	// Clock, entropy, timers, scheduling, float and crypto instructions, and bytes that aren't UTF-8.
	shell: {
		memoryMiB: 64,
		steps: [
			...boot,
			...sh("uname -a; date; head -c 32 /dev/urandom | od -An -tx1; cat /proc/sys/kernel/random/uuid"),
			...sh("sleep 5; date +%s; cat /proc/uptime /proc/interrupts; cat /proc/self/maps | head -4"),
			...sh("for i in 1 2 3 4; do (for j in 1 2 3; do echo $i.$j; usleep $((RANDOM % 900)); done) & done; wait"),
			...sh("awk 'BEGIN { for (i = 0; i < 1500; i++) x += sin(i) / (i + 1); print x, exp(1), log(3) }'; seq 1 1500 | sort -r | sha256sum"),
			...sh("printf '\\377\\303(\\342\\202x\\360\\237\\230\\200\\n'"),
			{ op: "run", for: 3600 * S }, digest,
		],
	},
	// Cut runs at arbitrary points, snapshot, go on, then go back twice: on the same path and on another.
	snapshot: {
		memoryMiB: 64,
		steps: [
			...boot,
			{ op: "input", text: "(while :; do usleep 700; head -c 8 /dev/urandom | od -An -tx1 >> /tmp/log; done) &\n" },
			{ op: "run", for: 12_345_678 }, digest,
			{ op: "snapshot" }, digest,
			{ op: "run", for: 20_000_001 }, digest,
			...sh("wc -l /tmp/log; sha256sum /tmp/log"),
			{ op: "restore" }, digest, { op: "run", for: 20_000_001 }, digest,
			{ op: "restore", seed: "fork" }, digest, { op: "run", for: 20_000_001 }, digest,
			...sh("wc -l /tmp/log; sha256sum /tmp/log"),
		],
	},
	// Block I/O with jittery, slow and failing disks, preemption at seeded instructions, a data module as a disk and one as
	// an initramfs.
	faults: {
		memoryMiB: 64, initrd: ["hello.cpio"], disks: [{ size: 1 << 20 }, { data: "pattern.img", readOnly: true }],
		faults: { disk: { jitterNs: 300_000, slowPpm: 50_000, slowNs: 5_000_000, eioPpm: 20_000 }, preempt: { everyNs: 400_000, maxNs: 3_000_000 } },
		steps: [
			...boot,
			...sh("cat /hello.txt; sha256sum /dev/wdb; ls -l /dev/wd*"),
			...sh("dd if=/dev/urandom of=/dev/wda bs=64k count=9 conv=fsync 2>/dev/null; echo $?; (dd if=/dev/wdb of=/dev/wda bs=4k seek=170 conv=fsync 2>/dev/null; echo $?) & sha256sum /dev/wda; wait; echo 3 > /proc/sys/vm/drop_caches; sha256sum /dev/wda"),
			{ op: "snapshot", dropCaches: true }, digest,
			...sh("sha256sum /dev/wda; dmesg | tail -3"),
		],
	},
	halt: { memoryMiB: 64, steps: [...boot, { op: "input", text: "poweroff -f\n" }, { op: "run", until: 600 * S }, digest] },
	panic: { memoryMiB: 64, steps: [...boot, { op: "input", text: "echo c > /proc/sysrq-trigger\n" }, { op: "run", until: 600 * S }, digest] },
};

/** A cpio archive (newc) with one file. */
function cpio(name: string, text: string): Uint8Array {
	const pad = (b: Buffer): Buffer => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
	const entry = (n: string, mode: number, body: string): Buffer => {
		const f = [0, mode, 0, 0, 1, 0, body.length, 0, 0, 0, 0, n.length + 1, 0].map((x) => x.toString(16).padStart(8, "0")).join("");
		return Buffer.concat([pad(Buffer.from(`070701${f}${n}\0`)), pad(Buffer.from(body))]);
	};
	return new Uint8Array(Buffer.concat([entry(name, 0o100644, text), entry("TRAILER!!!", 0, "")]));
}
const pattern = Uint8Array.from({ length: 1 << 18 }, (_, i) => (Math.imul(i, 2654435761) >>> 13) & 255);

// ---- both hosts ----------------------------------------------------------------------------------------------------------

const store = mkdtempSync(`${tmpdir()}/compare-`);
const dir = build({ "hello.cpio": cpio("hello.txt", "from a data module\n"), "pattern.img": pattern });
const steps = (await import(`${dir}steps.js`)) as typeof import("./steps.ts");
const data = ((await Promise.all(["hello.cpio", "pattern.img"].map(async (n) => [n, new Uint8Array(readFileSync(`${dir}data/${n}`))] as const))));
declare const WebAssembly: any;
const kernel = new WebAssembly.Module(readFileSync(`${dir}unkernel.wasm`)), hash = new WebAssembly.Module(readFileSync(`${dir}hash.wasm`));
const ms = steps.real.perf;
const inNode = (job: Job): Promise<JobResult> => steps.runJob(job, { kernel, hash, data: Object.fromEntries(data), now: async () => (await new Promise((r) => setImmediate(r)), ms()) });

class Workerd {
	child: ChildProcess;
	port = 0;
	inspector = 0;
	log = "";
	constructor(child: ChildProcess) { this.child = child; }
	static async start(): Promise<Workerd> {
		// Port 0: the system picks free ones, and workerd reports them on fd 3.
		const child = spawn(WORKERD, ["serve", `${dir}config.capnp`, "--socket-addr", "http=127.0.0.1:0", "--inspector-addr", "127.0.0.1:0", "--control-fd=3", "--directory-path", `storage=${store}`], { stdio: ["ignore", "pipe", "pipe", "pipe"] });
		const w = new Workerd(child);
		running.add(w);
		for (const s of [child.stdout!, child.stderr!]) s.on("data", (b) => (w.log += b));
		await new Promise<void>((ok, no) => {
			child.on("error", no);
			child.on("exit", (c, sig) => no(new Error(`workerd ended (${c ?? sig}): ${w.log}`)));
			createInterface(child.stdio[3] as any).on("line", (l) => {
				const e = JSON.parse(l);
				if (e.event === "listen-inspector") w.inspector = e.port;
				if (e.event === "listen" && e.socket === "http") { w.port = e.port; }
				if (w.port && w.inspector) ok();
			});
		});
		return w;
	}
	async run(job: Job, id: string): Promise<JobResult> {
		const r = await fetch(`http://127.0.0.1:${this.port}/run?id=${id}`, { method: "POST", body: JSON.stringify(job) });
		const j = (await r.json()) as JobResult & { error?: string };
		if (j.error) throw new Error(`workerd: ${j.error}`);
		return j;
	}
	/** Of the process, from the kernel: the peak and the current resident size, in MiB. */
	rss(): { peak: number; now: number } {
		const s = readFileSync(`/proc/${this.child.pid}/status`, "utf8"), f = (k: string): number => Number(new RegExp(`${k}:\\s+(\\d+)`).exec(s)![1]) / 1024;
		return { peak: f("VmHWM"), now: f("VmRSS") };
	}
	/** Of the isolate, from V8: the JS heap and the ArrayBuffers and wasm memories it holds, in MiB. Asks while `f` runs. */
	async heapDuring<T>(f: () => Promise<T>): Promise<{ value: T; heap: number; backing: number }> {
		const [t] = (await (await fetch(`http://127.0.0.1:${this.inspector}/json`)).json()) as { webSocketDebuggerUrl: string }[];
		const ws = new WebSocket(t!.webSocketDebuggerUrl);
		await new Promise((r, no) => { ws.onopen = r; ws.onerror = () => no(new Error("inspector")); });
		let heap = 0, backing = 0, id = 0, waiting: (() => void) | null = null;
		ws.onmessage = (m) => {
			const r = JSON.parse(String(m.data)).result;
			if (r?.usedSize !== undefined) { heap = Math.max(heap, r.usedSize); backing = Math.max(backing, r.backingStorageSize ?? 0); }
			waiting?.();
		};
		let over = false;
		const poll = (async () => {
			while (!over) {
				ws.send(JSON.stringify({ id: ++id, method: "Runtime.getHeapUsage" }));
				await new Promise<void>((r) => (waiting = r));
			}
		})();
		const value = await f();
		over = true;
		await poll;
		ws.close();
		return { value, heap: heap / 1048576, backing: backing / 1048576 };
	}
	stop(): void { running.delete(this); this.child.removeAllListeners("exit"); this.child.kill("SIGKILL"); }
}
const running = new Set<Workerd>();
process.on("exit", () => { for (const w of running) w.stop(); rmSync(store, { recursive: true, force: true }); });
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(130));

// ---- comparing -----------------------------------------------------------------------------------------------------------

/** Every field that differs, as "step 3 digest.mem: x != y". Real time is the only thing allowed to (and a
 *  compressor's output, which isn't the machine's). */
function differences(a: JobResult, b: JobResult): string[] {
	const out: string[] = [];
	const walk = (path: string, x: any, y: any): void => {
		if (x && y && typeof x === "object" && typeof y === "object") {
			for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (k !== "ms" && k !== "gzipBytes") walk(path ? `${path}.${k}` : k, x[k], y[k]);
		} else if (x !== y && !(path === "console" || path.startsWith("trace"))) out.push(`${path}: ${JSON.stringify(x)} != ${JSON.stringify(y)}`);
	};
	walk("", { ...a, trace: 0, steps: a.steps.map((s) => ({ ...s })) }, { ...b, trace: 0 });
	if (a.console !== b.console) {
		let i = 0;
		while (a.console[i] === b.console[i]) i++;
		out.push(`console, at ${i}: ${JSON.stringify(a.console.slice(i, i + 40))} != ${JSON.stringify(b.console.slice(i, i + 40))}`);
	}
	return out;
}
/** Digests agreed on, of how many: mem, dev, trace, vtime and icount of each digest step, and each snapshot's. */
function digests(a: JobResult, b: JobResult): [number, number] {
	let same = 0, n = 0;
	const cmp = (x: unknown, y: unknown): void => { n++; if (x === y) same++; };
	a.steps.forEach((s, i) => {
		const t = b.steps[i];
		if (s.digest) for (const k of ["mem", "dev", "trace", "vtime", "icount"] as const) cmp(s.digest[k], t?.digest?.[k]);
		if (s.snapshot) cmp(s.snapshot.digest, t?.snapshot?.digest);
	});
	return [same, n];
}
const total = (r: JobResult): number => r.steps.reduce((n, s) => n + s.ms, 0);
const last = (r: JobResult) => r.steps.findLast((s) => s.digest)!.digest!;

function table(head: string[], rows: (string | number)[][]): void {
	const w = head.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
	const line = (r: (string | number)[]): string => r.map((c, i) => (typeof c === "number" || /^[\d.,/]+$/.test(c) ? String(c).padStart(w[i]!) : String(c).padEnd(w[i]!))).join("  ").trimEnd();
	console.log(line(head));
	console.log(w.map((n) => "-".repeat(n)).join("  "));
	for (const r of rows) console.log(line(r));
}
let failed = 0;
const fail = (s: string): void => { failed++; console.log(`FAIL  ${s}`); };

/** Runs both again with the whole trace kept, and shows the first event that isn't the same. */
async function firstDivergence(w: Workerd, job: Job, theirs: Job): Promise<string> {
	const a = (await inNode({ ...job, trace: true })).trace!, b = (await w.run({ ...theirs, trace: true }, "trace")).trace!;
	const i = a.findIndex((e, k) => JSON.stringify(e) !== JSON.stringify(b[k]));
	if (i < 0) return a.length === b.length ? "the traces are the same: only state differs" : `the traces are the same for ${a.length} events, then one goes on`;
	const show = (e?: unknown[]): string => (e ? `${e[0]} t=${e[1]} icount=${e[2]} reads=${e[3]} a=${e[4]} b=${e[5]}` : "(none)");
	return `first at trace event ${i}:\n        node     ${show(a[i])}\n        workerd  ${show(b[i])}`;
}

async function matrix(): Promise<void> {
	const w = await Workerd.start();
	const rows: (string | number)[][] = [], nodeResults = new Map<string, JobResult>();
	for (const [name, sc] of Object.entries(scenarios))
		for (const seed of SEEDS) {
			const job: Job = { ...sc, seed }, key = `${name}/${seed}`;
			const a = await inNode(job), b = await w.run(job, key);
			nodeResults.set(key, a);
			const d = differences(a, b), [same, n] = digests(a, b), l = last(a);
			rows.push([name, seed, `${same}/${n}`, d.length ? "DIFFERENT" : "same", l.mem, l.trace, l.vtime, l.icount, l.events, Math.round(total(a)), Math.round(total(b))]);
			const calls = [...a.steps, ...b.steps].reduce((k, s) => k + s.outside, 0);
			if (calls) fail(`${key}: ${calls} calls of a clock, a timer or an entropy source`);
			if (d.length) fail(`${key}: ${d.length} differences\n        ${d.slice(0, 4).join("\n        ")}\n        ${await firstDivergence(w, job, job)}`);
		}
	console.log("\nEach machine in Node, then in its own Durable Object. Hashes, vtime and counts are Node's at the last digest.");
	rows.push(["total", "", "", "", "", "", "", "", "", rows.reduce((n, r) => n + Number(r[9]), 0), rows.reduce((n, r) => n + Number(r[10]), 0)]);
	table(["scenario", "seed", "digests", "all else", "mem", "trace", "vtime ns", "insns", "events", "node ms", "workerd ms"], rows);

	// All at once: one isolate, one thread, machines taking turns at every step.
	const t0 = ms(), jobs = ["shell", "snapshot", "faults"].flatMap((name) => SEEDS.slice(0, 3).map((seed) => [`${name}/${seed}`, { ...scenarios[name]!, seed } as Job] as const));
	const together = await Promise.all(jobs.map(async ([key, job]) => [key, await w.run(job, `together/${key}`)] as const));
	const bad = together.filter(([key, r]) => differences(nodeResults.get(key)!, r).length);
	console.log(`\nAll ${jobs.length} at once in one isolate, taking turns: ${jobs.length - bad.length} the same as alone in Node (${Math.round(ms() - t0)} ms)`);
	for (const [key] of bad) fail(`${key}: differs when run beside others`);

	const seen = new Set(rows.filter((r) => r[0] === "shell").map((r) => r[4]));
	if (seen.size !== SEEDS.length) fail("different seeds gave the same machine: the digests show nothing");
	w.stop();
}

async function memory(): Promise<void> {
	const rows: (string | number)[][] = [], mib = (n: number): string => (n / 1048576).toFixed(1);
	for (const memoryMiB of [18, 19, 20, 24, 32, 48, 64, 96, 128]) {
		const job: Job = { seed: 1, memoryMiB, gzip: true, steps: [prompt, digest, ...sh("free -k | tail -2 | head -1"), { op: "snapshot" }, digest] };
		const w = await Workerd.start(); // a new process for each: its peak is this machine's
		try {
			const idle = w.rss().now;
			// A machine that dies on the way can't be snapshotted: take only the boot then.
			const probe = await inNode({ ...job, steps: [prompt, digest] });
			const full = probe.steps[1]!.stop === "console" ? job : { ...job, steps: [prompt, digest] as Step[] };
			const a = await inNode(full), h = await w.heapDuring(() => w.run({ ...full, gzip: false }, "m")), rss = w.rss();
			const d = differences(a, h.value), [same, n] = digests(a, h.value);
			if (d.length) fail(`${memoryMiB} MiB: ${d.slice(0, 3).join("; ")}`);
			const s = a.steps.find((x) => x.snapshot)?.snapshot;
			rows.push([memoryMiB, a.exit ? `${a.exit.kind}: ${a.exit.message.slice(0, 34)}` : "boots", `${same}/${n}`, s ? mib(s.bytes) : "-", s ? mib(s.gzipBytes) : "-",
				h.backing.toFixed(1), h.heap.toFixed(1), Math.round(idle), Math.round(rss.peak), /Mem:.*?(\d+)\s*\n/.exec(a.console)?.[1] ?? "-"]);
		} finally { w.stop(); }
	}
	console.log("\nGuest memory. Sizes in MiB. buffers and heap: the isolate's peaks as V8 reports them, polled between\nsteps (buffers leaves out the guest's own wasm memory). rss: the whole workerd process.");
	table(["guest", "", "digests", "snapshot", "gzip", "buffers", "heap", "rss idle", "rss peak", "KiB available"], rows);
}

const PLANTS = ["clock:500", "rand:1", "blk:5", "mem:3000000"];
async function planted(spec: string, name = spec.startsWith("blk") ? "faults" : "shell", w?: Workerd): Promise<boolean> {
	const own = w ?? (await Workerd.start());
	const [kind, n] = spec.split(":"), job: Job = { ...scenarios[name]!, seed: SEEDS[0]! };
	if (!scenarios[name]) throw new Error(`no scenario ${name}`);
	const theirs: Job = { ...job, plant: { kind: kind as "clock", n: Number(n) } };
	const a = await inNode(job), b = await own.run(theirs, "plant"), d = differences(a, b), [same, of] = digests(a, b);
	// The host digest covers the plant's own counter, so a plant that never struck shows there. That doesn't count.
	const found = d.some((x) => !/digest\.dev:|snapshot\.digest:/.test(x));
	console.log(`\nPlant ${spec} in workerd only, ${name}, seed ${job.seed}: ${found ? "FOUND" : "NOT FOUND"}, ${of - same} of ${of} digests differ`);
	if (d.length) console.log(`        ${d[0]}\n        ${await firstDivergence(own, job, theirs)}`);
	if (!w) own.stop();
	return found;
}

// ---- main ----------------------------------------------------------------------------------------------------------------

const args = process.argv.slice(2), t0 = ms();
if (args[0] === "--plant") {
	if (await planted(args[1] ?? PLANTS[0]!, args[2])) failed++;
} else {
	const want = args.length ? args : ["matrix", "memory", "selftest"];
	if (want.some((x) => !["matrix", "memory", "selftest"].includes(x))) throw new Error("usage: compare.ts [matrix] [memory] [selftest] | --plant kind:n [scenario]");
	if (want.includes("matrix")) await matrix();
	if (want.includes("memory")) await memory();
	if (want.includes("selftest")) {
		const w = await Workerd.start();
		for (const p of PLANTS) if (!(await planted(p, undefined, w))) fail(`the planted ${p} went unnoticed`);
		w.stop();
	}
}
console.log(`\n${failed ? `${failed} FAILED` : "OK"}, ${((ms() - t0) / 1000).toFixed(1)} s`);
process.exit(failed ? 1 : 0);

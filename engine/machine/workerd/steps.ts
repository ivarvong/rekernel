// SPDX-License-Identifier: MIT
// Runs a list of steps on one machine. The same file runs in Node and in workerd: only the Host differs.
// @ts-ignore: written by build.ts
import { exact, kernelId } from "./kernel.js";
import { type Digest, type Exit, type Faults, type Image, Machine, type Plant, type Snapshot, type Stop } from "./machine.ts";

export interface Job {
	seed: string | number;
	name?: string;
	cmdline?: string;
	memoryMiB?: number;
	epoch?: number;
	/** Data modules, unpacked over the kernel's own initramfs. */
	initrd?: string[];
	/** `data`: a data module as the base image. Without it: `size` bytes of zeros. */
	disks?: { data?: string; size?: number; readOnly?: boolean }[];
	faults?: Faults;
	plant?: Plant;
	steps: Step[];
	/** Also measure each snapshot gzipped. */
	gzip?: boolean;
	/** Also return every trace event of the last machine. */
	trace?: boolean;
}
export type Step =
	/** Until vtime `until`, or `for` ns from now, or until new console output matches `console` (a RegExp's source). */
	| { op: "run"; until?: number; for?: number; console?: string }
	/** Console input, `after` ns from now. Later matches look only at what is printed from here on. */
	| { op: "input"; text: string; after?: number }
	| { op: "snapshot"; dropCaches?: boolean }
	/** Throw the machine away and go on from the last snapshot; with a seed, on another path. */
	| { op: "restore"; seed?: string | number }
	| { op: "digest" };

/** Everything that must be equal on every host, except `ms`. */
export interface StepResult {
	op: Step["op"] | "boot";
	stop?: Stop;
	digest?: Digest;
	snapshot?: { digest: string; pages: number; bytes: number; diskBytes: number; gzipBytes: number };
	/** Calls of the host's clocks, timers and entropy sources during the step. Zero, or the machine isn't sealed. */
	outside: number;
	/** Real time it took. */
	ms: number;
}
export interface JobResult {
	banner: string;
	steps: StepResult[];
	console: string;
	exit: Exit | null;
	stats: Machine["stats"];
	trace?: unknown[][];
}

export interface Host {
	kernel: any;
	hash: any;
	data: Record<string, Uint8Array>;
	/** Milliseconds, after a turn of the event loop. */
	now(): Promise<number>;
}

/** The real clocks and timers, for the hosts' own use. Everybody else's calls are counted. */
export const real = { Date, now: Date.now.bind(Date), perf: performance.now.bind(performance), setTimeout };
let outside = 0;
{
	const g = globalThis as any, count = (f: any) => function (this: any, ...a: any[]): any { outside++; return f.apply(this, a); };
	g.Date = new Proxy(Date, {
		apply: (t, self, a) => (outside++, Reflect.apply(t, self, a)),
		construct: (t, a, n) => (a.length || outside++, Reflect.construct(t, a, n)),
	});
	Date.now = count(Date.now);
	Math.random = count(Math.random);
	for (const [o, k] of [[performance, "now"], [crypto, "getRandomValues"], [crypto, "randomUUID"], [g, "setTimeout"], [g, "setInterval"]] as [any, string][])
		Object.defineProperty(o, k, { value: count(o[k]), configurable: true, writable: true });
}

declare const WebAssembly: any, CompressionStream: any, Blob: any, performance: any, crypto: any, setTimeout: any;

const module = (h: Host, name: string): Uint8Array => {
	const d = h.data[name];
	if (!d) throw new Error(`no data module "${name}"`);
	return d;
};

function imageOf(job: Job, h: Host): Image {
	const image: Image = { kernel: h.kernel, kernelId, exact, hash: h.hash, cmdline: job.cmdline ?? "console=hvc0 rdinit=/init kw.root=base", memoryMiB: job.memoryMiB ?? 128 };
	if (job.epoch !== undefined) image.epoch = job.epoch;
	image.disks = (job.disks ?? []).map((d) => ({ base: d.data ? module(h, d.data) : new Uint8Array(0), ...(d.size ? { size: d.size } : {}), readOnly: !!d.readOnly }));
	if (job.initrd?.length) {
		// Archives one after the other, each on a 4-byte boundary.
		const parts = [new Uint8Array(WebAssembly.Module.customSections(h.kernel, "unkernel.initrd")[0]), ...job.initrd.map((n) => module(h, n))];
		const at: number[] = [];
		let size = 0;
		for (const p of parts) { size = (size + 3) & ~3; at.push(size); size += p.length; }
		image.initrd = new Uint8Array(size);
		parts.forEach((p, i) => image.initrd!.set(p, at[i]!));
	}
	return image;
}

async function gzipSize(b: Uint8Array): Promise<number> {
	const s = new Blob([b]).stream().pipeThrough(new CompressionStream("gzip"));
	let n = 0;
	for await (const c of s) n += c.length;
	return n;
}

export async function runJob(job: Job, h: Host): Promise<JobResult> {
	const image = imageOf(job, h);
	const opts = { image, name: job.name, faults: job.faults, plant: job.plant };
	const steps: StepResult[] = [];
	let m!: Machine, snap: Snapshot | null = null, text = "";

	const step = async (op: StepResult["op"], f: () => Promise<Partial<StepResult> | void>): Promise<void> => {
		const t0 = await h.now(), o0 = outside;
		const r = await f(), calls = outside - o0;
		steps.push({ op, ...r, outside: calls, ms: (await h.now()) - t0 });
	};

	try {
		await step("boot", async () => { m = await Machine.boot({ ...opts, seed: job.seed }); });
		const banner = m.banner;
		for (const s of job.steps) {
			await step(s.op, async () => {
				switch (s.op) {
					case "run": {
						const until = s.until ?? (s.for === undefined ? undefined : m.vtime + s.for);
						return { stop: await m.run({ ...(until === undefined ? {} : { until }), ...(s.console === undefined ? {} : { console: new RegExp(s.console) }) }) };
					}
					case "input":
						m.consoleMark();
						m.input(s.text, m.vtime + (s.after ?? 0));
						return;
					case "digest": return { digest: m.digest() };
					case "snapshot": {
						snap = null; // two at once wouldn't fit in 128 MB
						const x = (snap = await m.snapshot({ dropCaches: !!s.dropCaches }));
						const diskBytes = x.host.disks.reduce((n, d) => n + 4096 * new Set([...d.view.values(), ...d.durable.values()]).size + d.cache.reduce((k, w) => k + w.data.length, 0), 0);
						return { snapshot: { digest: x.digest, pages: x.pages.length, bytes: x.data.length + x.pages.byteLength, diskBytes, gzipBytes: 0 } };
					}
					case "restore": {
						if (!snap) throw new Error("restore: no snapshot");
						text += m.console;
						m.dispose();
						m = await Machine.restore(snap, { ...opts, ...(s.seed === undefined ? {} : { seed: s.seed }) });
						return;
					}
				}
			});
			// Not part of the step's time.
			if (s.op === "snapshot" && job.gzip) steps.at(-1)!.snapshot!.gzipBytes = await gzipSize(snap!.data);
		}
		return { banner, steps, console: text + m.console, exit: m.exit, stats: m.stats, ...(job.trace ? { trace: events(m) } : {}) };
	} finally {
		m?.dispose();
	}
}

function events(m: Machine): unknown[][] {
	return Array.from({ length: m.trace.n }, (_, i) => {
		const e = m.trace.at(i);
		return [e.kind, e.t, e.icount, e.reads, e.a, e.b, e.prefix];
	});
}

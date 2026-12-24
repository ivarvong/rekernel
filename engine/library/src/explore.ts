// SPDX-License-Identifier: MIT
// One test, many seeds: what else could have happened? For Node, on all cores.
import { availableParallelism, platform, totalmem } from "node:os";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { show } from "./time.ts";
import { HostFailure, NotReached, type Recipe, type World, type WorldSpec } from "./api.ts";
import type { Api } from "./make.ts";
import { seedOf } from "./world.ts";

/** A world and what to do in it. */
export interface Scenario extends WorldSpec {
	/** Done once: up to the point where the runs part. Every run goes on from a snapshot of it, with a seed of its own. */
	setup?(world: World): Promise<void>;
	/** Done for every seed. The run fails if a property is broken or if this throws. If waitFor() waits in vain, it is inconclusive. */
	test(world: World): Promise<void>;
}
/** A type for a scenario in a file of its own. Answers with its argument. */
export const defineScenario = (s: Scenario): Scenario => s;

export interface ExploreOptions {
	/** How many (100 means 1 to 100), or which: "17", "1-500", "3,17,20-30", or an array, also of words. Default 100. */
	seeds?: number | string | (string | number)[];
	/** Threads. Default: one for each core, but no more than the memory is enough for. They need the scenario as a file. */
	workers?: number;
	/** Give up on a run whose world has stood still for so many milliseconds, by this computer's clock. Default 60,000. */
	stallMs?: number;
	/** Called as each run ends, in any order. */
	onRun?: (r: Run) => void;
	/** Called about once a second. Virtual time is how far the setup has come, while it isn't done. */
	onProgress?: (p: { setup: boolean; t: number; done: number; of: number }) => void;
	/** Stop at so many failures. The report has those of the lowest seeds, however many threads there are. Default: never. */
	maxFailures?: number;
	/** So many inconclusive runs still make a pass. Default 0. */
	tolerate?: number;
}
export type Result = "passed" | "failed" | "inconclusive";
export interface Run {
	seed: string;
	/**
	 * `failed`: a property is broken, or the test threw. `inconclusive`: it says nothing about the software, since something that the test waited for never came
	 * (waitFor), a property judged nothing, or this computer failed.
	 */
	result: Result;
	/** The property that is broken, or that judged nothing. */
	property?: string;
	/** Why it didn't pass. */
	message?: string;
	/** Virtual time at the end, or when the property broke. */
	t: number;
	/** The properties of the kind `sometimes` that happened. */
	found: string[];
	/** By property of the kind `always`: how many events it judged. */
	judged: Record<string, number>;
	/** What the programs did that no event shows, and how often. */
	unseen: Record<string, number>;
	/** For a run that didn't pass: replay(recipe, scenario) makes it again. */
	recipe?: Recipe;
}
export interface Report {
	/** `passed`: at least one run was made, all passed (but for those tolerated), and every `sometimes` happened. `failed`: at least one run failed. */
	result: Result;
	/** Each reason why it isn't "passed", in words. */
	why: string[];
	runs: number; passed: number;
	/** How many threads made them. */
	workers: number;
	/** In the order of the seeds. */
	failed: Run[]; inconclusive: Run[];
	/** Properties of the kind `sometimes` that happened in no run. */
	never: string[];
	/** By property of the kind `sometimes`: in how many runs it happened. One in a thousand says that the test hardly tests that. */
	happened: Record<string, number>;
	/** The most in one run, of what no event shows. */
	unseen: Record<string, number>;
	/** All runs share the boot and what `setup` did, up to this moment: a fault in that part had one chance to show, and not one for each seed. */
	shared: number;
}

export function seedsOf(s: ExploreOptions["seeds"] = 100): string[] {
	if (Array.isArray(s)) return s.map((x) => seedOf(x, "seeds"));
	if (typeof s === "number") s = `1-${s}`;
	if (s.includes(",")) return s.split(",").flatMap((x) => seedsOf(x.trim()));
	if (!/^\d+$/.test(s) && !(/^\d+-\d+$/.test(s) && Number(s.split("-")[0]) <= Number(s.split("-")[1]))) throw new RangeError(`seeds are a count from 1 on, or a list like "3,17,20-30", not ${JSON.stringify(s.replace(/^1-/, ""))}`);
	const m = /^(\d+)-(\d+)$/.exec(s);
	return m ? Array.from({ length: Math.max(0, Number(m[2]) - Number(m[1]) + 1) }, (_, i) => String(Number(m[1]) + i)) : [s];
}
class Stuck extends Error {}
const OPEN = "it ended while something that it had started on the world was still going: await every call";
/** Wait for `work`, unless the world stands still for so long: then it waits for something that never comes. */
async function unless(w: World, stall: number, work: unknown, who: string): Promise<void> {
	let was = "", since = performance.now(), timer: NodeJS.Timeout | undefined;
	const stuck = new Promise<never>((_, no) => (timer = setInterval(() => {
		const now = w.pulse;
		if (now !== was) { was = now; since = performance.now(); } else if (performance.now() - since > stall) no(new Stuck(`the world has stood still for ${stall / 1000} s: the test waits for something that doesn't come`));
	}, Math.min(1000, stall / 4))));
	let said: unknown;
	try { said = await Promise.race([work, stuck]); } finally { clearInterval(timer); }
	// The types allow no answer, but Node doesn't check them, and a run that isn't right mustn't pass.
	if (said === false || said instanceof Error) throw new TypeError(`${who} answered with ${said === false ? "false" : `an error (${said.message})`}, and an answer means nothing: throw an error if something is wrong`);
}
/** Makes the runs of one scenario, one after the other. */
export async function runner(boot: Api["boot"], s: Scenario, watch?: (w: World) => void, stall = 60_000): Promise<{ shared: number; run: (seed: string, o?: { look?: (w: World) => void; end?: (w: World) => void; recipe?: boolean }) => Promise<Run> }> {
	const first = await boot({ ...s, seed: "setup" });
	watch?.(first);
	try { await unless(first, stall, s.setup?.(first), "setup()"); if (first.open) throw new Error(OPEN); } catch (e) { throw new Error(`setup() failed at ${show(first.t)}: ${e instanceof Error ? e.message : e}`, { cause: e }); }
	const start = await first.snapshot(), broken = first.violations[0];
	if (broken) throw new Error(`${broken.property}: ${broken.message}, at ${show(broken.t)}, before any seed had a say: in the boot, or in what setup() did`);
	await first.dispose();
	const run = async (seed: string, o: { look?: (w: World) => void; end?: (w: World) => void; recipe?: boolean } = {}): Promise<Run> => {
		const world = await start.branch({ seed });
		o.look?.(world);
		try {
			let error: unknown;
			try { await unless(world, stall, s.test(world), "test()"); } catch (e) { error = e ?? new Error("the test threw nothing"); }
			o.end?.(world);
			const v = world.violations[0], of = { seed, t: v?.t ?? world.t, found: world.found, judged: world.judged, unseen: world.unseen }, idle = Object.entries(world.judged).find(([, n]) => !n)?.[0];
			const message = error instanceof Error ? error.message : String(error);
			if (error instanceof HostFailure || error instanceof Stuck) return { ...of, result: "inconclusive", message };
			if (world.open) return v ? { ...of, result: "failed", property: v.property, message: v.message } : { ...of, result: "inconclusive", message: error === undefined ? OPEN : `${message} (${OPEN})` };
			const recipe = await world.recipe();
			if (v) return { ...of, result: "failed", property: v.property, message: v.message, recipe };
			// A signal goes by the clock of this computer, which says nothing about the software.
			if (error instanceof NotReached || (error instanceof DOMException && /^(Timeout|Abort)Error$/.test(error.name))) return { ...of, result: "inconclusive", message, recipe };
			if (error !== undefined) return { ...of, result: "failed", message, recipe };
			if (world.fault) return { ...of, result: "failed", message: `a property threw an error, which the test caught: ${world.fault.e instanceof Error ? world.fault.e.message : world.fault.e}`, recipe };
			if (idle !== undefined) return { ...of, result: "inconclusive", property: idle, message: "it judged nothing in this run", recipe };
			const [due] = world.due;
			if (due) return { ...of, result: "inconclusive", message: `the test ended before the power cut of ${due.machine} that it asked for`, recipe };
			return { ...of, result: "passed", ...(o.recipe ? { recipe } : {}) };
		} finally { await world.dispose(); }
	};
	return { shared: start.t, run };
}
const lost = (seed: string, message: string): Run => ({ seed, result: "inconclusive", message, t: 0, found: [], judged: {}, unseen: {} });
const sometimesOf = (s: Scenario): string[] => (s.properties ?? []).filter((p) => p.kind === "sometimes").map((p) => p.name);

/** What other threads may take. A Mac calls nearly all of its memory used, whatever it could give back. */
const room = (): number => (platform() === "darwin" ? totalmem() / 2 : process.availableMemory() * 0.9);
/** Run a scenario with many seeds. Give it the module that has the scenario as its default export, as a URL or as a path from the current directory, and it uses all cores. */
export async function exploreWith(boot: Api["boot"], what: Scenario | URL | string, o: ExploreOptions = {}): Promise<Report> {
	const seeds = seedsOf(o.seeds), done = new Map<string, Run>();
	let names: string[] | undefined, shared = 0, fails = 0, workers = 1, said = performance.now();
	if (new Set(seeds).size !== seeds.length) throw new Error("a seed is there twice");
	// Seeds are given out in order, and a run that has begun is finished. So when it stops at a failure, all seeds before that one have been run.
	const enough = (): boolean => fails >= (o.maxFailures ?? Infinity);
	const note = (r: Run): void => { done.set(r.seed, r); if (r.result === "failed") fails++; o.onRun?.(r); };
	if (!(what instanceof URL) && typeof what !== "string") {
		names = sometimesOf(what);
		if (seeds.length) {
			let at = { t: 0 }, setup = true;
			const timer = setInterval(() => o.onProgress?.({ setup, t: at.t, done: done.size, of: seeds.length }), 1000);
			try {
				const r = await runner(boot, what, (w) => (at = w), o.stallMs);
				setup = false;
				shared = r.shared;
				for (const s of seeds) { if (enough()) break; note(await r.run(s)); }
			} finally { clearInterval(timer); }
		}
	} else {
		const url = typeof what === "string" && !/^[a-z][a-z0-9+.-]+:/i.test(what) ? pathToFileURL(what).href : String(what), next = seeds[Symbol.iterator](), before = process.memoryUsage.rss();
		const most = Math.min(o.workers ?? availableParallelism(), seeds.length);
		let first = true;
		const alive = new Set<Worker>();
		/** `ready`: called once the thread has done setup(). */
		const thread = (ready?: () => void): Promise<void> => new Promise<void>((ok, no) => {
			// A guest can hang its thread for ever in a loop that never asks the host for anything. Only from outside can that be ended.
			let w: Worker, seed: string | undefined, timer: NodeJS.Timeout | undefined, over = false;
			const stall = o.stallMs ?? 60_000, end = (): void => { over = true; clearTimeout(timer); void w.terminate(); };
			const watch = (): void => { clearTimeout(timer); if (!over) timer = setTimeout(silent, stall); };
			const silent = (): void => {
				void w.terminate();
				if (seed === undefined) { over = true; return no(new Error(`nothing heard from setup() for ${stall / 1000} s`)); }
				note(lost(seed, `nothing heard from the run for ${stall / 1000} s`));
				start();
			};
			const give = (): void => { const n = enough() ? { done: true, value: undefined } : next.next(); if (n.done) { end(); return ok(); } seed = n.value!; w.postMessage(seed); watch(); };
			const start = (): void => {
				seed = undefined;
				w = new Worker(new URL(`./explore-worker${import.meta.url.slice(import.meta.url.lastIndexOf("."))}`, import.meta.url), { workerData: { url, stall }, stdout: true });
				const mine = w;
				alive.add(w);
				w.once("exit", () => alive.delete(mine));
				w.stdout.pipe(process.stderr, { end: false }); // the scenario's own words, out of the way of the report
				watch();
				w.on("message", (m: { ready?: { names: string[]; shared: number }; run?: Run; alive?: number }) => {
					if (over || mine !== w) return;
					if (m.alive !== undefined) {
						if (performance.now() - said > 950) { said = performance.now(); o.onProgress?.({ setup: !names, t: m.alive, done: done.size, of: seeds.length }); }
						return watch();
					}
					if (m.ready) { ({ names, shared } = m.ready); if (first) { first = false; ready?.(); } } else note(m.run!);
					give();
				});
				w.on("error", (e) => {
					if (over || mine !== w) return;
					// A thread that runs out of memory ends like this. That is this computer's doing.
					if (seed !== undefined && (e as { code?: string }).code === "ERR_WORKER_OUT_OF_MEMORY") { clearTimeout(timer); note(lost(seed, `the thread of the run ended: ${(e as Error).message}`)); return start(); }
					end(); no(e);
				});
			};
			start();
		});
		// How much memory a thread needs follows from the machines. The first one shows it: by our measurements, a thread takes up to 2.3 times what it has after setup().
		const others = Promise.withResolvers<void>();
		try {
			if (most) await Promise.all([others.promise, thread(() => {
				workers = o.workers === undefined ? Math.min(most, 1 + Math.max(0, Math.floor(room() / (2.3 * Math.max(process.memoryUsage.rss() - before, 1e8))))) : most;
				Promise.all(Array.from({ length: workers - 1 }, () => thread())).then(() => others.resolve(), others.reject);
			})]);
		} finally { for (const w of alive) void w.terminate(); }
	}
	let runs = seeds.flatMap((s) => done.get(s) ?? []);
	// Threads may have begun seeds past the last failure that counts. Which ones is a matter of luck, so they are left out.
	if (enough()) { let n = 0; const last = runs.findIndex((r) => r.result === "failed" && ++n === o.maxFailures); runs = runs.slice(0, last + 1); }
	const by = (x: Result): Run[] => runs.filter((r) => r.result === x), failed = by("failed"), inconclusive = by("inconclusive"), found = new Set(runs.flatMap((r) => r.found)), never = (names ?? []).filter((n) => !found.has(n)), happened = Object.fromEntries((names ?? []).map((n) => [n, runs.filter((r) => r.found.includes(n)).length]));
	const unseen: Record<string, number> = {}, reasons = new Map<string, Run[]>();
	for (const r of runs) for (const [k, n] of Object.entries(r.unseen)) unseen[k] = Math.max(unseen[k] ?? 0, n);
	for (const r of [...failed, ...inconclusive]) { const k = `${r.result}: ${r.property ? `${r.property}: ` : ""}${r.message?.split("\n")[0]}`; reasons.set(k, [...(reasons.get(k) ?? []), r]); }
	const list = [...reasons].slice(0, 5), more = reasons.size - list.length, why = [...list.map(([k, l]) => `${l.length} ${l.length === 1 ? "run" : "runs"} ${k} (seed ${l[0]!.seed})`), ...(more ? [`and ${more} other reasons`] : []), ...(failed.length ? [] : never.map((n) => `never happened: ${n}`)), ...(runs.length ? [] : ["no run was made"])];
	const result: Result = failed.length ? "failed" : runs.length && by("passed").length && inconclusive.length <= (o.tolerate ?? 0) && !never.length ? "passed" : "inconclusive";
	return { result, why, runs: runs.length, passed: by("passed").length, workers, failed, inconclusive, never, happened, unseen, shared };
}

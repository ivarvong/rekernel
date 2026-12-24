// SPDX-License-Identifier: MIT
// The commands of `rekernel`. They do nothing that the library doesn't.
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { type Event, explain, explainWaiting, explore, replay, type Recipe, type Result, type Run, type Scenario, show, type Violation, type Waiting, type World } from "./node.ts";
import { prepare } from "../../aot/src/prepare.ts";
import { runner, seedsOf } from "./explore.ts";
import { boot, folded } from "./node.ts";

const EVERY = 10_000;
const HELP = `rekernel explore <scenario.ts> [--seeds 100 or 5-20,31] [--max-failures <n>] [--tolerate <n>] [--workers <n>] [--json]
    Runs the scenario with every seed, on all cores. A scenario is the default export of the file.
    Ends with 0 if all runs passed, 1 if one failed, 2 if the runs don't tell, 3 if they couldn't be made: a mistake in the command or the scenario, or this computer failed.

rekernel show <scenario.ts> <seed> [--type output,power] [--machine <name>] [--program <path>] [--file <path>]
              [--last <n>] [--save <recipe.json>] [--profile <out.folded>]
    Makes the run of that seed again and prints what happened, one event a line. Types: call, start, exit, output, disk, frame, interrupt,
    power, end, compare, or the names of system calls. --program and --file show only what has to do with that program or file, and the types that you name. --save writes the run as a recipe: 'show' takes that file in place of the seed, and replay() reads it.
    --profile writes where the programs spent their instructions, one sample in ${EVERY} of them, for flame graph tools such as speedscope.app. The setup isn't in it if you give a seed.

rekernel prepare <program> <out.wasm>
    Makes a program that rk-cc compiled ahead of time fit for a machine, as boot() does with bytes. A Worker needs it done before: it can't compile while it runs.`;
const EXIT: Record<Result, number> = { passed: 0, failed: 1, inconclusive: 2 };
class Usage extends Error {}

const line = (r: Run): string => `${r.result.padEnd(12)}  seed ${r.seed.padEnd(6)}  ${show(r.t).padStart(14)}  ${r.property ? `${r.property}: ` : ""}${(r.message ?? "").trimEnd().replaceAll("\n", "\n    ")}`.trimEnd();
const whole = (name: string, x: string | undefined): number | undefined => { if (x !== undefined && !/^\d+$/.test(x)) throw new Usage(`--${name} is a whole number, not ${x}`); return x === undefined ? undefined : Number(x); };
const load = async (url: URL): Promise<Scenario> => { const s = ((await import(url.href)) as { default?: Scenario }).default; if (!s?.machines || !s.test) throw new Usage(`${url.pathname} has no scenario as its default export`); return s; };

export async function main(args: string[]): Promise<void> {
	try {
		const { values: o, positionals: [what, file, seed, ...more] } = parseArgs({ args, allowPositionals: true, options: {
			seeds: { type: "string" }, "max-failures": { type: "string" }, tolerate: { type: "string" }, workers: { type: "string" }, json: { type: "boolean" },
			type: { type: "string" }, machine: { type: "string" }, program: { type: "string" }, file: { type: "string" }, last: { type: "string" }, save: { type: "string" }, profile: { type: "string" }, help: { type: "boolean", short: "h" },
		} });
		if (o.help || !what || what === "help") return console.log(HELP);
		if (what === "prepare") {
			if (!file || !seed || more.length) throw new Usage(HELP);
			if (!existsSync(file)) throw new Usage(`there is no file ${file}`);
			if (statSync(file).isDirectory()) throw new Usage(`${file} is a folder, not a program`);
			const ready = await prepare(new Uint8Array(readFileSync(file))).catch((e: unknown) => { throw new Usage(`${file} can't be made ready: ${(e as Error).message}`); });
			try { writeFileSync(seed, ready); } catch (e) { throw new Usage(`can't write ${seed}: ${(e as Error).message}`); }
			return;
		}
		if ((what !== "explore" && what !== "show") || !file || more.length || (what === "show") !== (seed !== undefined)) throw new Usage(HELP);
		if (!existsSync(file)) throw new Usage(`there is no file ${file}`);
		if (/[\\/]node_modules[\\/].*\.[cm]?ts$/.test(file)) throw new Usage(`Node doesn't run TypeScript inside node_modules: copy ${file} into a folder of your own first`);
		const url = pathToFileURL(file);
		if (what === "explore") {
			const seeds = seedsOf(/^\d+$/.test(o.seeds ?? "") ? Number(o.seeds) : o.seeds), workers = whole("workers", o.workers), t = performance.now();
			let shown = 0, told = t;
			// To the error output, so that it isn't in the way of --json.
			const onProgress = (p: { setup: boolean; t: number; done: number; of: number }): void => { if (performance.now() - told > 10_000) { told = performance.now(); console.error(p.setup ? `still in the boot or setup(), at ${show(p.t)} of virtual time` : `${p.done} of ${p.of} runs done`); } };
			const report = await explore(url, { seeds, onProgress, ...(workers ? { workers } : {}), maxFailures: whole("max-failures", o["max-failures"]), tolerate: whole("tolerate", o.tolerate), onRun: (r) => { if (!o.json && r.result !== "passed" && shown++ < 20) console.log(line(r)); } });
			process.exitCode = EXIT[report.result];
			if (o.json) return console.log(JSON.stringify(report, null, 2));
			const bad = report.failed[0] ?? report.inconclusive[0];
			if (shown > 20) console.log(`and ${shown - 20} more`);
			console.log(`\n${report.result.toUpperCase()}: ${report.runs} ${report.runs === 1 ? "run" : "runs"}, ${report.passed} passed, ${report.failed.length} failed, ${report.inconclusive.length} inconclusive, in ${((performance.now() - t) / 1000).toFixed(1)} s on ${report.workers} ${report.workers === 1 ? "thread" : "threads"}. They share the boot and the setup, the first ${show(report.shared)}.`);
			if (!report.failed.length) for (const n of report.never) console.log(`Never happened: ${n}`);
			for (const [k, n] of Object.entries(report.unseen)) console.log(`Not shown by any event: ${k} (up to ${n} times in a run)`);
			for (const [k, n] of Object.entries(report.happened)) if (n) console.log(`Happened in ${n} of ${report.runs} runs: ${k}`);
			if (bad) console.log(`See what happened: npx rekernel show ${file} ${bad.seed}`);
			return;
		}
		const plain = await load(url), s: Scenario = o.profile ? { ...plain, watch: { profile: EVERY, ...plain.watch } } : plain, types = o.type?.split(","), last = whole("last", o.last), lines: string[] = [];
		let programs: string[] | undefined;
		// A link, as /usr/bin/redis-server often is one, stands for the program that it leads to.
		const know = (w: World): void => { if (o.program) { programs = w.real(o.program); if (!programs.length) throw new Usage(`no machine has a program ${o.program}: give its absolute path`); } };
		const wanted = (e: Event): boolean => (!types || types.includes(e.type) || (e.type === "call" && types.includes(e.name))) && (!o.machine || e.machine === o.machine) && (!programs || ("program" in e && e.program !== undefined ? programs.includes(e.program) : !!types?.includes(e.type))) && (!o.file || (e.type === "call" ? [...e.files, ...e.paths].includes(o.file) : !!types?.includes(e.type)));
		const put = (x: string): void => { if (last === undefined) console.log(x); else { lines.push(x); if (lines.length > last) lines.shift(); } };
		let told = 0, matched = false;
		const had: Record<string, number> = {};
		const say = (e: Event, vs: readonly Violation[]): void => { had[e.type] = (had[e.type] ?? 0) + 1; if (e.type === "call") had[e.name] = (had[e.name] ?? 0) + 1; if (wanted(e)) { matched = true; put(explain(e)); } for (; told < vs.length && vs[told]!.event === e; told++) put(`${" ".repeat(17)}*** broken: ${vs[told]!.property}: ${vs[told]!.message}`); };
		const nothing = (): void => { if (!matched) console.log(`No event matches.${types?.includes("compare") && !had.compare ? " Comparisons are recorded of the programs in `watch: { compare: [...] }` of the scenario." : ""} This run has: ${Object.entries(had).map(([k, n]) => `${k} ${n}`).join(", ")}`); };
		const keep = (w: World): void => { if (o.profile && !w.open) { writeFileSync(o.profile, folded(w.profile())); lines.push(`The profile: ${o.profile}`); } };
		if (seed!.endsWith(".json")) {
			const w = await replay(JSON.parse(readFileSync(seed!, "utf8")) as Recipe, s);
			know(w);
			for (const e of w.events) say(e, w.violations);
			keep(w);
			for (const l of lines) console.log(l);
			nothing();
			await w.dispose();
			return;
		}
		let waiting: Waiting[] = [];
		const r = await (await runner(boot, s)).run(seed!, { look: (w) => { know(w); w.on("all", (e) => say(e, w.violations)); }, end: (w) => { waiting = w.waiting.filter((x) => (!programs || programs.includes(x.program)) && (!o.machine || x.machine === o.machine)); keep(w); }, recipe: !!o.save });
		for (const l of lines) console.log(l);
		nothing();
		if (r.result !== "passed" && waiting.length) { console.log("\nStill under way at the end:"); for (const x of waiting.slice(0, 20)) console.log(explainWaiting(x)); if (waiting.length > 20) console.log(`and ${waiting.length - 20} more`); }
		console.log(`\n${line(r)}`);
		if (r.result === "passed") console.log("If explore saw this seed fail, the scenario or its environment variables were others.");
		if (o.save) { writeFileSync(o.save, `${JSON.stringify(r.recipe)}\n`); console.log(`The run, as a recipe: ${o.save}`); }
		process.exitCode = EXIT[r.result];
	} catch (e) {
		process.exitCode = 3;
		if (e instanceof Usage || (e as { code?: string }).code?.startsWith("ERR_PARSE_ARGS")) return console.error((e as Error).message);
		console.error(e);
	}
}

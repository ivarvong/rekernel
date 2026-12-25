#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// `bloodline`: run a session and look into it, or look closer at a run that was kept.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { type Recipe, type Time, type World, type WorldSpec, boot, ns, replay, show } from "../../library/src/node.ts";
import { NoFunction } from "./line.ts";
import { type Files, type Look, allocated, bloodline, cpu, cpuPprof, folded, functions, heapPprof, held, page, peak, perfetto, show as place, sites } from "./index.ts";

/** For a shell. */
const quoted = (s: string): string => (/^[\w./:@%+,=-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);

/** What a session file exports by default. */
export interface Session extends WorldSpec {
	/** The Blood programs in it, by their path in the machine. */ programs: Record<string, Files>;
	/** What to do with the world while it runs. Without it, it runs for `for`. */ drive?: (world: World) => Promise<void>;
	for?: Time; seed?: string | number;
	/** What to look for, if the command doesn't say. */ look?: Look;
}
const HELP = `bloodline <session.ts> [--run <run.json>] [--from <time>] [--until <time>] [--cpu <n>] [--no-heap] [--calls 'todo.*,sql.*'] [--out <folder>]
    Runs the session and looks into its Blood programs while they run: the processor, one sample in so many instructions (--cpu, 1000 if you don't say), the memory,
    and the functions that you name. Between --from and --until, if you say so: "4.5ms", or a number of nanoseconds.
    Everything that was done to the run is kept in <folder>/run.json. With --run, that same run is made again, instruction for instruction, so you can look closer at a part
    that you saw: --cpu 1 is every instruction.
    It writes, into bloodline-out if you don't say: index.html (all on one timeline), cpu.folded and heap.folded (flame graph tools), cpu.pb and heap.pb (go tool pprof),
    trace.json (ui.perfetto.dev) and run.json.`;
const when = (name: string, x: string | undefined): Time | undefined => { if (x === undefined) return undefined; const t = (/^\d+$/.test(x) ? Number(x) : x) as Time; try { ns(t); } catch (e) { throw new Usage(`--${name}: ${(e as Error).message}`); } return t; };
class Usage extends Error {}

export async function main(args: string[]): Promise<void> {
	const { values: o, positionals: [file, ...more] } = parseArgs({ args, allowPositionals: true, options: { run: { type: "string" }, from: { type: "string" }, until: { type: "string" }, cpu: { type: "string" }, "no-heap": { type: "boolean" }, calls: { type: "string" }, out: { type: "string" }, help: { type: "boolean", short: "h" } } });
	if (o.help || !file) return console.log(HELP);
	if (more.length) throw new Usage(HELP);
	if (!existsSync(file)) throw new Usage(`there is no file ${file}`);
	const s = ((await import(pathToFileURL(resolve(file)).href)) as { default?: Session }).default;
	if (!s?.machines || !s.programs) throw new Usage(`${file} has no session as its default export: { machines, programs, drive }`);
	if (o.cpu !== undefined && !/^\d+$/.test(o.cpu)) throw new Usage(`--cpu is a whole number, not ${o.cpu}`);
	const { programs, drive, for: long, seed, look: usual, ...spec } = s, out = resolve(o.out ?? "bloodline-out"), blood = bloodline(programs);
	const every = o.cpu === undefined ? usual?.cpu ?? 1000 : Number(o.cpu), heap = !o["no-heap"] && usual?.heap !== false, calls = o.calls?.split(",") ?? usual?.calls;
	const look: Look = { ...(every ? { cpu: every } : {}), heap, ...(calls ? { calls } : {}) }, part = { from: when("from", o.from), until: when("until", o.until) }, watch = { ...spec.watch, layer: blood.layerFor(look, part) };
	let world: World;
	if (o.run) world = await replay(JSON.parse(readFileSync(o.run, "utf8")) as Recipe, spec, { watch });
	else { world = await boot({ ...spec, watch, ...(seed === undefined ? {} : { seed }) }); if (drive) await drive(world); else await world.run({ for: long ?? "1s" }); }
	const line = blood.on(world).detach();
	mkdirSync(out, { recursive: true });
	const kept = join(out, "run.json"), put = (f: string, x: string | Uint8Array): void => writeFileSync(join(out, f), x);
	if (!o.run) put("run.json", `${JSON.stringify(await world.recipe())}\n`);
	const rel = (f: string): string => { const r = relative(process.cwd(), f); return r.startsWith("..") ? f : r; }, me = rel(join(import.meta.dirname, "cli.ts"));
	put("index.html", page(line, { title: `Bloodline: ${Object.keys(programs).join(", ")}`, every, command: ["node", me, rel(resolve(file)), "--run", rel(o.run ? resolve(o.run) : kept)].map(quoted).join(" ") }));
	put("trace.json", perfetto(line));
	for (const [i, r] of line.runs.entries()) {
		const n = i ? `-${i}` : "", w = cpu(r);
		if (every) { put(`cpu${n}.folded`, folded(r, w)); put(`cpu${n}.pb`, cpuPprof(r, every)); }
		console.log(`${r.path}, process ${r.pid} on ${r.machine}: looked at from ${show(r.from)} to ${show(r.to)}, ${r.instructions.toLocaleString("en-US")} instructions`);
		for (const f of functions(r, w).slice(0, 8)) console.log(`  ${((100 * f.self) / r.samples.length).toFixed(1).padStart(5)}%  ${f.fn}${f.file ? `  ${f.file}` : ""}`);
		if (r.heap) {
			put(`heap${n}.folded`, folded(r, allocated(r).map((a) => [a.stack, a.bytes] as const))); put(`heap${n}.pb`, heapPprof(r));
			const t = r.heap.told, now = held(r), p = peak(r);
			console.log(!t.allocs ? "  no allocations" : `  ${t.allocs.toLocaleString("en-US")} allocations of ${t.bytes.toLocaleString("en-US")} bytes${r.heap.agrees() ? ", each of them seen" : `: ONLY ${r.heap.seen.allocs} OF ${r.heap.seen.bytes} BYTES WERE SEEN, don't trust the profile`}. At most ${p.bytes.toLocaleString("en-US")} bytes held, at ${show(p.t)}; ${now.reduce((n, a) => n + a.bytes, 0).toLocaleString("en-US")} at the end`);
			for (const x of sites(r, now).slice(0, 5)) console.log(`  ${String(x.bytes).padStart(10)} bytes in ${x.count} held  ${place(x.site)}`);
			if (r.heap.unplaced()) console.log(`  Of ${r.heap.unplaced()} it isn't known which block they got, so not how long they are held either.`);
		}
	}
	if (!line.runs.length) console.log("None of the programs ran while they were looked at.");
	console.log(`\n${rel(join(out, "index.html"))} shows it on one timeline`);
	await world.dispose();
}
if (import.meta.main) try { await main(process.argv.slice(2)); } catch (e) { process.exitCode = 3; console.error(e instanceof Usage || e instanceof NoFunction || (e as { code?: string }).code?.startsWith("ERR_PARSE_ARGS") ? (e as Error).message : e); }

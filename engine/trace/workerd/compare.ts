// SPDX-License-Identifier: MIT
// The same runs in Node and in a Durable Object of local workerd, watched and not: one digest, one stream of records, one list of calls.
//   WORKERD=<binary> compare.ts [seeds=1-3]
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { initrd, seedsOf } from "../bin/run.ts";
import { loadImage } from "../.machine/src/node.ts";
import { loadRecorder, OBSERVER_KERNEL } from "../src/node.ts";
import { type Job, job } from "./job.ts";

const seeds = seedsOf("1-3");
const root = fileURLToPath(new URL("..", import.meta.url)), dir = mkdtempSync(`${tmpdir()}/trace-workerd-`);
const files = { "/bin/a": `${root}guest/build/branches`, "/bin/b": `${root}guest/build/branches-glibc`, "/bin/calls": `${root}guest/build/calls` };
const rd = initrd(files, "/bin/a 7 150 & /bin/b 9 150 | md5sum; wait; /bin/calls main | cat");
const src = [...readdirSync(`${root}.machine/src`).filter((f) => f !== "node.ts").map((f) => `${root}.machine/src/${f}`), ...["native", "prepare"].map((f) => `${root}../aot/src/${f}.ts`), `${root}src/observer.ts`, `${root}src/calls.ts`, `${root}workerd/job.ts`, `${root}workerd/worker.ts`];
const js = src.map((f) => { const n = f.slice(f.lastIndexOf("/") + 1).replace(/ts$/, "js"); writeFileSync(`${dir}/${n}`, stripTypeScriptTypes(readFileSync(f, "utf8")).replace(/(\b(?:from|import)\s*")[^"]*\/([\w-]+)\.ts"/g, '$1./$2.js"')); return n; });
copyFileSync(OBSERVER_KERNEL, `${dir}/unkernel.wasm`); copyFileSync(`${root}.machine/wasm/hash.wasm`, `${dir}/hash.wasm`); copyFileSync(`${root}wasm/recorder.wasm`, `${dir}/recorder.wasm`); writeFileSync(`${dir}/initrd.bin`, rd);
writeFileSync(`${dir}/config.capnp`, `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [(name = "main", worker = .main), (name = "nowhere", network = (allow = [])), (name = "storage", disk = (path = "${dir}/storage", writable = true))],
  sockets = [(name = "http", address = "127.0.0.1:0", http = (), service = "main")],
);
const main :Workerd.Worker = (compatibilityDate = "2026-12-23", globalOutbound = "nowhere", durableObjectNamespaces = [(className = "Run", uniqueKey = "trace-run", enableSql = true)], durableObjectStorage = (localDisk = "storage"), bindings = [(name = "RUN", durableObjectNamespace = "Run")],
  modules = [(name = "worker.js", esModule = embed "worker.js"), ${js.filter((n) => n !== "worker.js").map((n) => `(name = "${n}", esModule = embed "${n}")`).join(", ")},
    ${["unkernel", "hash", "recorder"].map((n) => `(name = "${n}.wasm", wasm = embed "${n}.wasm")`).join(", ")}, (name = "initrd.bin", data = embed "initrd.bin")]);
`);
mkdirSync(`${dir}/storage`);
const child = spawn(process.env.WORKERD ?? "workerd", ["serve", `${dir}/config.capnp`, "--control-fd=3"], { stdio: ["ignore", "inherit", "inherit", "pipe"] });
const port = await new Promise<number>((ok, no) => { let s = ""; child.stdio[3]!.on("data", (b: Buffer) => { s += b; const m = /"event":"listen","socket":"http","port":(\d+)/.exec(s); if (m) ok(+m[1]!); }); child.on("exit", () => no(new Error("workerd ended"))); });
const image = loadImage({ kernel: OBSERVER_KERNEL }), parts = { kernel: image.kernel, hash: image.hash, recorder: loadRecorder(), initrd: rd };
let fail = 0;
try {
	const rows: Record<string, [number, number]> = {}, row = (n: string, ok: boolean): void => { const r = (rows[n] ??= [0, 0]); r[1]++; r[0] += +ok; fail += +!ok; };
	for (const seed of seeds) {
		let first: string | undefined;
		for (const watch of ["no", "idle", "decisions", "all"] as Job["watch"][]) {
			const n: any = JSON.parse(JSON.stringify(await job({ seed, watch }, parts))), w: any = await (await fetch(`http://127.0.0.1:${port}/?id=${seed}-${watch}`, { method: "POST", body: JSON.stringify({ seed, watch }) })).json();
			if (w.error) throw new Error(w.error);
			const run = (x: any): string => JSON.stringify([x.digest, x.console]); first ??= run(n);
			row("the run, Node against workerd", run(n) === run(w)); row("the run, watched against not, in workerd", run(w) === first && /init: done 0/.test(w.console));
			if (watch !== "no") row("records, calls and counts, Node against workerd", JSON.stringify(n) === JSON.stringify(w) && (watch === "idle" || (n.stats.records > 1000 && n.callStats.calls > 300)));
			if (seed === seeds[0]) console.log(`  seed ${seed} ${watch}: ${w.stats?.records ?? 0} records, ${w.callStats?.calls ?? 0} calls`);
		}
	}
	for (const [k, [x, y]] of Object.entries(rows)) console.log(`${x === y ? "ok  " : "FAIL"} ${x}/${y} ${k}`);
} finally { child.kill(); rmSync(dir, { recursive: true, force: true }); }
console.log(fail ? "FAILED" : "OK"); process.exit(fail ? 1 : 0);

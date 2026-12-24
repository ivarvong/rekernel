// SPDX-License-Identifier: MIT
// The numbers in README.md, on this computer. One thread, nothing else running.   node tools/measure.ts   (about a minute; needs examples/build.sh)
import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import { type Watch, boot, explore, loadKernel, printed } from "../src/node.ts";

const ms = (x: number): string => `${x.toFixed(x < 10 ? 1 : 0)} ms`, mid = (x: number[]): number => x.toSorted((a, b) => a - b)[x.length >> 1]!;
const timed = async <T>(f: () => Promise<T>): Promise<[number, T]> => { const t = performance.now(), r = await f(); return [performance.now() - t, r]; };
const say = (what: string, x: string): void => console.log(`${what.padEnd(58)} ${x}`);
const kv = readFileSync(new URL("../examples/kv/kv", import.meta.url)), rss = (): number => process.memoryUsage().rss / 2 ** 20;

console.log(`Node ${process.version}, ${cpus()[0]!.model}`);
const before = rss();
{
	const w = await boot({ machines: { m: {} } });
	await w.exec("m", "true");
	const a = rss(), b = await w.branch();
	await b.exec("m", "true");
	say("memory: Node, with one machine, with a second one", `${Math.round(before)}, ${Math.round(a)}, ${Math.round(rss())} MB`);
	await w.dispose(); await b.dispose();
}
say("load and compile the kernel, once in a process", ms((await timed(() => loadKernel()))[0]));
const one = { machines: { m: {} } };
await (await boot(one)).exec("m", "true");
const boots: number[] = [];
for (let i = 0; i < 7; i++) boots.push((await timed(async () => { const w = await boot(one); await w.exec("m", "true"); await w.dispose(); }))[0]);
say("boot a machine and run a command in it", ms(mid(boots)));

// A server and three clients that write to it.
const load = "until wget -q -O /dev/null http://127.0.0.1:8080/; do sleep 0.01; done; echo connected; for me in a b c; do (for i in $(seq 40); do wget -q -O /dev/null --post-data v$i http://127.0.0.1:8080/$me$i; done) & done; wait; echo finished";
const server = { machines: { m: { files: { "/bin/kv": kv, "/load.sh": load }, run: "kv /data/log & sh /load.sh", disk: true } } };
const w = await boot(server);
await w.waitFor(printed("connected"));
const snaps: number[] = [], s = await w.snapshot();
for (let i = 0; i < 7; i++) snaps.push((await timed(() => w.snapshot()))[0]);
say("snapshot of a running Go server", `${ms(mid(snaps))}, ${(s.encode().length / 2 ** 20).toFixed(0)} MB as bytes`);
const branches: number[] = [];
for (let i = 0; i < 15; i++) branches.push((await timed(async () => { const b = await s.branch({ seed: i }); await b.run({ for: "1us" }); await b.dispose(); }))[0]);
say("branch from it, up to its first instruction", ms(mid(branches)));

const work = async (watch: Watch): Promise<number> => { const x = await boot({ ...server, watch }); await x.waitFor(printed("connected")); const [t] = await timed(() => x.waitFor(printed("finished"))); await x.dispose(); return t; };
const kinds: Record<string, Watch> = { "nothing": { calls: false }, "calls, network, disk (the default)": {}, "nothing but a sample in 10,000 instructions": { calls: false, profile: 10_000 }, "also every comparison of the server": { compare: ["/bin/kv"] } }, took: Record<string, number[]> = {};
for (let i = 0; i < 5; i++) for (const [k, watch] of Object.entries(kinds)) if (!watch.compare || i < 1) (took[k] ??= []).push(await work(watch));
for (const k of Object.keys(kinds)) say(`120 requests to it, watching ${k}`, `${ms(mid(took[k]!))}, ${(mid(took[k]!) / mid(took.nothing!)).toFixed(2)} times`);

const count = async (x: Awaited<ReturnType<typeof boot>>): Promise<number> => (await x.digests()).m!.icount, c = await boot({ ...one, watch: { calls: false } });
await c.exec("m", "true");
const i0 = await count(c), [t] = await timed(() => c.exec("m", "i=0; while [ $i -lt 60000 ]; do i=$((i + 1)); done", { for: "1h" }));
say("instructions of the guest in a second", `${(((await count(c)) - i0) / t / 1000).toFixed(0)} million`);

for (const [f, seeds] of [["counter.ts", 40], ["flaky.ts", 40], ["crash.ts", 20]] as const) {
	process.env.ONLY_LOSS = "1";
	const [all, r] = await timed(() => explore(new URL(`../examples/${f}`, import.meta.url), { seeds, workers: 1 })), [start] = await timed(() => explore(new URL(`../examples/${f}`, import.meta.url), { seeds: 1, workers: 1 }));
	say(`runs of ${f} on one core`, `${Math.round((r.runs - 1) / (all - start) * 3_600_000).toLocaleString("en")} an hour, ${ms((all - start) / (r.runs - 1))} each`);
}

// SPDX-License-Identifier: MIT
// Programs of the tests (tools/build-tests.sh makes them, into the folder in BLOODLINE_PROGRAMS), and worlds with them.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Watch, type World, boot } from "../../library/src/node.ts";
import { type Bloodline, bloodline } from "../src/index.ts";

export const at = process.env.BLOODLINE_PROGRAMS ?? "";
if (!existsSync(join(at, "known"))) throw new Error("BLOODLINE_PROGRAMS is the folder that tools/build-tests.sh has put the programs into");
export const bytes = (f: string): Uint8Array => new Uint8Array(readFileSync(join(at, f)));
const kept = new Map<string, ReturnType<typeof load>>();
const load = (name: string, own: boolean) => ({ file: bytes(own ? `${name}.own` : name), names: own ? undefined : bytes(`${name}.names`), lines: bytes(`${name}.lines`) });
/** `own`: the build that Blood's own profiler works in, too. */
export const files = (name: string, own = false) => { const k = `${name} ${own}`; let x = kept.get(k); if (!x) kept.set(k, (x = load(name, own))); return x; };

export interface Known { blood: Bloodline; world: World; /** Let it do the next part, and wait until it asks for the one after that. */ next(ready: string): Promise<void> }
/** test/known, waiting before its first part. */
export async function known(o: { seed?: number; every?: `${number}us`; watch?: (b: Bloodline) => Watch; own?: boolean; env?: string } = {}): Promise<Known> {
	const p = files("known", o.own), blood = bloodline({ "/bin/known": p });
	const world = await boot({ seed: o.seed ?? 1, machines: { m: { files: { "/bin/known": p.file }, env: { BLOOD_THREADS: "4" }, ...(o.every ? { faults: { interrupt: { every: o.every } } } : {}), run: `mkfifo /tmp/f; ${o.env ?? ""} known <>/tmp/f 2>&1` } }, watch: o.watch ? o.watch(blood) : { layer: blood.layer } });
	const until = async (s: string): Promise<void> => { const is = (text: string): boolean => text.includes(s); if (!world.events.some((e) => e.type === "output" && is(e.text))) await world.waitFor((e) => e.type === "output" && is(e.text), { for: "20s" }); };
	await until("ready keep");
	return { blood, world, next: async (ready) => { await world.exec("m", "echo > /tmp/f"); await until(ready); } };
}
export const PARTS = ["ready churn", "ready boxes", "ready large", "ready grow", "ready aside", "ready threads", "ready free", "ready many", "ready sizes", "ready share", "ready end", "100 62252 500 14 18890 8 76600 15"];

const url = "http://127.0.0.1:3000/todos";
export const requests = (n: number): string => `i=0; while [ $i -lt ${n} ]; do wget -qO- --header 'Content-Type: application/json' --post-data '{"title":"buy '$i'","order":'$i'}' ${url} >/dev/null; i=$((i+1)); done; wget -qO- ${url} | wc -c`;
/** Blood's to-do server, up. */
export async function server(watch: (b: Bloodline) => Watch = (b) => ({ layer: b.layer })): Promise<{ blood: Bloodline; world: World }> {
	const p = files("todo"), blood = bloodline({ "/bin/todo": p });
	const world = await boot({ machines: { m: { files: { "/bin/todo": p.file, "/w/.keep": "" }, run: "cd /w && exec todo" } }, watch: watch(blood) });
	await world.waitFor((e) => e.type === "output" && /starting on/.test(e.text), { for: "20s" });
	return { blood, world };
}

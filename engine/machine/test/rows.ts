// SPDX-License-Identifier: MIT
// The rows that state.ts and edges.ts print, and the guests they use.
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { arg, has, meshOptions } from "../bin/mesh.ts";
import { type Image, type Machine } from "../src/machine.ts";
import { loadImage } from "../src/node.ts";
import { Hash64 } from "../src/util.ts";

export type Part = [what: string, ok: boolean];
const only = arg("only");
let bad = 0, ran = 0;
/** A row is the list of its parts. One with none fails, and so does one that throws. */
export const row = async (name: string, f: () => Promise<{ parts: Part[]; note?: string }>): Promise<void> => {
	if (!name.includes(only)) return;
	let parts: Part[] = [], note = "";
	ran++;
	try { ({ parts, note = "" } = await f()); } catch (e) { parts = [[`threw ${(e as Error).message}`, false]]; }
	const failed = parts.filter(([, ok]) => !ok).map(([w]) => w);
	if (failed.length || !parts.length) bad++;
	console.log(`${name.padEnd(76)} ${`${parts.length - failed.length}/${parts.length}`.padStart(7)}  ${failed.length ? `FAILED: ${failed.slice(0, 6).join("; ")}` : note}`);
	if (bad && has("bail")) finish();
};
export const finish = (): never => { console.log(bad ? `FAILED: ${bad} rows` : ran ? "OK" : "FAILED: no such row"); process.exit(bad || !ran ? 1 : 0); };

export const build = fileURLToPath(new URL("../guest/build/", import.meta.url)), hash = (b: Uint8Array): string => new Hash64().bytes(new Uint8Array(b)).hex();
export const base = loadImage({ initrdExtra: [`${build}test.cpio`], memoryMiB: 64 }), data = new Uint8Array(readFileSync(`${build}data.img`));
export const guest = (run: string, more: Partial<Image> = {}): Image => ({ ...base, cmdline: `console=hvc0 rdinit=/init run=${run} me=0 nodes=1 n=40`, ...more });
/** The kernel bundle's own root, with a shell on the console. */
export const shell: Image = { ...loadImage(), memoryMiB: 64, cmdline: "console=hvc0 rdinit=/init kw.root=base" };
export const net = { mac: Uint8Array.of(2, 0, 0, 0, 0, 1), send(): void {} };
export const options = (seed: string | number, link = {}, n = 60): ReturnType<typeof meshOptions> => { const o = meshOptions({ seed, nodes: 3, n }); return { ...o, link: { ...o.link, ...link } }; };
export const refuses = async (f: () => unknown): Promise<boolean> => { try { await f(); return false; } catch { return true; } };
export const events = (m: Machine): ReturnType<Machine["trace"]["at"]>[] => Array.from({ length: m.trace.n }, (_, i) => m.trace.at(i));
/** Everything the guest did and when, without the telemetry's own events. */
export const doing = (m: Machine): string => {
	const h = new Hash64();
	for (const e of events(m)) if (e.kind !== "tel") h.str(e.kind).num(e.t).num(e.icount).num(e.reads).num(e.a).num(e.b);
	return h.hex();
};

// SPDX-License-Identifier: MIT
// What was done to a run, read from its recipe. A shared run can come from anyone, so nothing about it is taken on trust: only steps that this page makes itself are let in.
import type { BranchOptions, Faults, Recipe } from "rekernel";
import { CALM, type Conditions, type Mark } from "./protocol.ts";
import { KEYS, MINE, PTY } from "./telemetry.ts";

/** The machines of a run, and which of them have a disk. The first one is the server. */
export interface Machines { names: string[]; disks: string[] }

/** Conditions as the library wants them. */
export function branchOf(c: Conditions, { names, disks }: Machines): BranchOptions {
	const faults: Record<string, Faults> = Object.fromEntries(names.map((n) => [n, {
		...(c.interrupts ? { interrupt: { every: Math.round(1e9 / c.interrupts), upTo: "5ms" } } : {}),
		...(disks.includes(n) && (c.diskErrors || c.slowDisk) ? { disk: { error: c.diskErrors / 100, slow: { chance: c.slowDisk / 100, upTo: "50ms" } } } : {}),
	} satisfies Faults]));
	if (names.length < 2) return { faults };
	const latency = `${c.latency}ms` as const;
	return { faults, network: { latency, links: Object.fromEntries(names.flatMap((a) => names.filter((b) => b !== a).map((b) => [`${a}>${b}`, { latency, loss: (a === names[0] ? c.lossBack : c.lossThere) / 100 }]))) } };
}
/** And back. */
function conditionsOf(o: BranchOptions, { names, disks }: Machines): Conditions {
	const [server, other] = names, f = o.faults?.[disks[0] ?? server!], percent = (x: number | undefined): number => Math.round((x ?? 0) * 1e4) / 100, links = o.network?.links;
	return {
		interrupts: f?.interrupt ? Math.round(1e9 / Number(f.interrupt.every)) : 0, diskErrors: percent(f?.disk?.error), slowDisk: percent(f?.disk?.slow?.chance),
		lossBack: percent(links?.[`${server}>${other}`]?.loss), lossThere: percent(links?.[`${other}>${server}`]?.loss), latency: o.network ? parseFloat(String(o.network.latency)) : CALM.latency,
	};
}
export const label = (c: Conditions, many: boolean): string => {
	const on = [c.interrupts ? `${c.interrupts} interruptions a second` : "", c.diskErrors ? `${c.diskErrors}% disk errors` : "", c.slowDisk ? `${c.slowDisk}% slow disk` : "", many && c.lossThere ? `${c.lossThere}% of requests lost` : "", many && c.lossBack ? `${c.lossBack}% of answers lost` : "", many && c.latency !== CALM.latency ? `${c.latency} ms latency` : ""].filter(Boolean);
	return on.length ? on.join(", ") : "Faults off";
};
export const powerLabel = (machine: string, many: boolean): string => (many ? `Power cut, ${machine}` : "Power cut");
export const cutLabel = (cut: boolean): string => (cut ? "Network cut" : "Network mended");

/** The two commands that the page gives to a machine: to open a shell, and to type. The size of the screen is a phone's. */
export const OPEN = `${MINE} rm -f ${KEYS}; mkfifo ${KEYS}; cd /; ${PTY} ${KEYS} 60 20 /bin/sh -i > /dev/null 2>&1 &`;
/** Opened for reading as well, so that it ends even if nobody listens any more. */
export const typing = (keys: string): string => `${MINE} printf '${[...new TextEncoder().encode(keys)].map((b) => `\\${b.toString(8).padStart(3, "0")}`).join("")}' 1<> ${KEYS}`;
const TYPED = /^: panel; printf '(\\[0-7]{3})*' 1<> \/tmp\/\.keys$/;

export interface Past { marks: Mark[]; conditions: Conditions; cut: boolean; /** Machines with a shell that lives. */ shells: Set<string>; /** When the conditions were last changed. */ changed: number }
export const nothing = (): Past => ({ marks: [], conditions: CALM, cut: false, shells: new Set(), changed: 0 });
type Step = { at: number } & Record<string, unknown>;
/** Throws if there is a step that this page doesn't make. */
export function past(r: Recipe, m: Machines): Past {
	const p = nothing(), many = m.names.length > 1, odd = (s: Step, why: string): never => { throw new Error(`a step that this page doesn't make: ${String(s.do)}, ${why}`); };
	let from: number | undefined;
	for (const s of r.steps as Step[]) {
		if (typeof s?.at !== "number") throw new Error("a step without a time");
		if (!(s.at >= 0 && s.at <= r.t)) odd(s, "at a time that isn't in the run"); // the library doesn't come to it, and the page would show it as done
		if (s.do !== "snapshot" && s.do !== "branch") from = undefined;
		if (s.machine !== undefined && !m.names.includes(s.machine as string)) odd(s, "a machine that isn't there");
		switch (s.do) {
			case "input": {
				const command = new TextDecoder().decode(Uint8Array.from(atob(String(s.data).trim().split(" ")[1] ?? ""), (c) => c.charCodeAt(0)));
				if (command === OPEN) p.shells.add(s.machine as string); else if (!TYPED.test(command)) odd(s, "another command");
				break;
			}
			case "power":
				if (s.when !== null || s.mode !== "torn") odd(s, "another kind of power cut");
				p.marks.push({ t: s.at, what: "power", machine: s.machine as string, label: powerLabel(s.machine as string, many) }); p.shells.delete(s.machine as string);
				break;
			case "partition": case "heal":
				p.cut = s.do === "partition";
				if (p.cut && JSON.stringify([s.a, s.b, s.oneWay]) !== JSON.stringify([m.names.slice(0, 1), m.names.slice(1), false])) odd(s, "another cut");
				p.marks.push({ t: s.at, what: "cut", label: cutLabel(p.cut) });
				break;
			// A change of conditions is a snapshot, or a few that are refused, and then a branch.
			case "snapshot": from ??= s.at; break;
			case "branch": {
				const { faults, network } = s as BranchOptions, c = conditionsOf({ faults, network }, m), same = (x: BranchOptions): string => JSON.stringify([x.faults, x.network]);
				if (s.seed !== undefined || same({ faults, network }) !== same(branchOf(c, m))) odd(s, "other faults");
				p.conditions = c; p.changed = s.at;
				p.marks.push({ t: from ?? s.at, what: "conditions", label: label(c, many) });
				from = undefined;
				break;
			}
			default: odd(s, "unknown");
		}
	}
	return p;
}

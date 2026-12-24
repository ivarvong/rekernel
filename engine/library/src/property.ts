// SPDX-License-Identifier: MIT
import type { Event } from "./events.ts";

/** Something that must hold in every run, or that must happen in one of them at least. */
export interface Property<S = any> {
	kind: "always" | "sometimes";
	name: string;
	/** The state a run starts with. Plain data: a snapshot takes a copy, and each branch goes on with its own. */
	start: S;
	/** Sees each event once, in order. It may change `state`. */
	check(event: Event, state: S): unknown;
}
/**
 * Must hold in every run. `check` sees every event in the order of virtual time. It answers with a text when the property is broken, which says how; with
 * `true` when it judged this event and the property held; and with nothing for an event that doesn't concern it. A run in which it never judged anything
 * is inconclusive, and not a pass. What it wants to remember goes into `state`, which must be plain data: each branch goes on with a copy.
 *
 *     always("nothing panics", {}, (e) => (e.type !== "output" ? undefined : /^panic: /.test(e.text) ? e.text : true))
 */
export function always<S extends object>(name: string, start: S, check: (event: Event, state: S) => string | true | undefined | void): Property<S> {
	return { kind: "always", name, start, check };
}
/** Must happen in at least one of the runs that explore() makes: that a power cut found unflushed writes, say. It fails a test that tests nothing. */
export function sometimes<S extends object>(name: string, start: S, check: (event: Event, state: S) => boolean | undefined | void): Property<S> {
	return { kind: "sometimes", name, start, check };
}
export interface Violation { property: string; message: string; t: number; event: Event }

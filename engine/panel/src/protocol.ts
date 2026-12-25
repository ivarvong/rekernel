// SPDX-License-Identifier: MIT
// What the page and the machine's side say to each other. All of it is plain data, so the machine can be in a Web Worker, as now, or behind a WebSocket.

/** What is wrong with the world outside the programs. Everything is off at first. */
export interface Conditions {
	/** Disk requests that fail with EIO, in percent. */ diskErrors: number;
	/** Disk requests that take up to 50 ms, in percent. */ slowDisk: number;
	/** How often whoever has the CPU loses it, in times per virtual second. */ interrupts: number;
	/** Frames that get lost on the way to the server, in percent. */ lossThere: number;
	/** And on the way back. */ lossBack: number;
	/** One way, in ms. */ latency: number;
}
export const CALM: Conditions = { diskErrors: 0, slowDisk: 0, interrupts: 0, lossThere: 0, lossBack: 0, latency: 0.2 };

/** From the page. */
export type Ask =
	| { do: "open"; scenario: string; options?: Record<string, string>; seed?: string; pace?: number; paused?: boolean }
	/** A run that somebody shared. */
	| { do: "openShared"; text: string }
	| { do: "play" } | { do: "pause" }
	/** To the next event. */
	| { do: "step" }
	/** Virtual seconds for each of yours. 0: as fast as it goes. */
	| { do: "pace"; pace: number }
	| { do: "shell"; machine: string }
	/** Keys, for the shell. */
	| { do: "type"; machine: string; keys: string }
	| { do: "power"; machine: string }
	| { do: "conditions"; conditions: Conditions }
	| { do: "cut"; cut: boolean }
	/** Go back to a moment. What came after it is gone, and can be made again. */
	| { do: "back"; t: number }
	/** Make the whole run again from the start, and compare. */
	| { do: "again" }
	| { do: "share" };

export type Lane = "call" | "write" | "flush" | "frame" | "fault";
export const LANES: Lane[] = ["call", "write", "flush", "frame", "fault"];
/** One event for the list. `kind`: its type. */
export interface Row { t: number; kind: string; machine: string; text: string; bad?: boolean }
export interface Line { t: number; machine: string; text: string }
/** What the terminal of a machine showed. `text` undefined: the power went, and the shell with it. */
export interface Shown { t: number; machine: string; text?: string }
/** Something that was done to the world, or that broke. */
export interface Mark { t: number; what: "power" | "conditions" | "cut"; machine?: string; label: string; /** A hash of everything, just before it. */ digest?: string; /** What the disk's own cache held, and what no flush covered. */ atRisk?: number }
export interface AtRisk { machine: string; file: string; writes: number }

/** `loading` and `busy`: it answers nothing until it is done. To stop it, end the Worker. */
export type State = "loading" | "running" | "paused" | "busy" | "ended" | "failed";
/** To the page. */
export type Tell =
	| { say: "state"; state: State; why?: string }
	/** Bytes of the machine and its programs that have come, of so many. */
	| { say: "loading"; got: number; of: number }
	/** How far a run that is made again has got. */
	| { say: "progress"; t: number; of: number }
	/** A new run. Everything that was shown is over. */
	| { say: "begin"; scenario: string; options: Record<string, string>; seed: string; machines: string[]; disk: string[]; memory: number; pace: number; system: string }
	| { say: "news"; t: number; marks: Partial<Record<Lane, number[]>>; rows: Row[]; /** Events that `rows` leaves out. */ skipped: number; lines: Line[]; shown: Shown[]; atRisk: AtRisk[]; events: number }
	/** As folded stacks, with how many instructions one sample stands for. */
	| { say: "profile"; t: number; folded: string; every: number; /** From when on, if not from the start. */ since: number }
	| { say: "mark"; mark: Mark }
	| { say: "conditions"; t: number; conditions: Conditions; cut: boolean }
	/** The world stands at `t` again. `was` and `is`: the hash of everything then and now, if it was taken then. The next news has everything up to there once more. */
	| { say: "back"; t: number; was?: string; is: string; ms: number; /** What was done to this run up to now. */ marks: Mark[] }
	| { say: "again"; same: boolean; t: number; events: number; digest: string; ms: number; why?: string }
	| { say: "shared"; text: string; bytes: number }
	/** Something that was asked for couldn't be done. The run goes on. */
	| { say: "no"; why: string };

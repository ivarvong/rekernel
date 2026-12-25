// SPDX-License-Identifier: MIT
// What `rekernel` exports in every runtime.
import type { WorldSpec } from "./world.ts";
export { always, type Property, sometimes, type Violation } from "./property.ts";
export { type CallEvent, type CompareEvent, type DiskEvent, type EndEvent, type Event, type EventOf, type ExitEvent, type FrameEvent, type InterruptEvent, type OutputEvent, type PowerEvent, type StartEvent, type Waiting, explain, explainWaiting, printed, received, sent, text } from "./events.ts";
export { type Write, type Writes, seeWrites, unflushed, writes, written } from "./writes.ts";
export { type BranchOptions, type BootOptions, type Compiled, ExecFailed, type Faults, HostFailure, type Kernel, type Link, type MachineSpec, Mismatch, type Network, NotReached, RUN, type Recipe, type RunOptions, Snapshot, type SnapshotParts, SnapshotRefused, type Stop, Violated, type Watch, World, type WorldSpec } from "./world.ts";
export type { Paged, Scratch } from "../../machine/src/disk.ts";
export { type Arg, CALLS, type Rule } from "./rules.ts";
export { Unsupported } from "./kernels.ts";
export { type Frame, type Profile, type Sample, folded } from "./profile.ts";
export type { File } from "./guest.ts";
export { ns, show, type Time } from "./time.ts";

/** A type for a spec in a file of its own. Answers with its argument. */
export const defineWorld = <S extends WorldSpec>(spec: S): S => spec;

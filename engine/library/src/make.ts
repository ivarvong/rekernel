// SPDX-License-Identifier: MIT
// boot(), loadSnapshot() and replay(), for a runtime that has found the kernel.
import { type BootOptions, type Kernel, type Recipe, Snapshot, type SnapshotParts, type Watch, World, type WorldSpec } from "./world.ts";
import type { Time } from "./time.ts";

export interface Api {
	/** Make a world. Its machines are about to execute their first instruction. */
	boot(o: BootOptions): Promise<World>;
	/** Read what Snapshot.encode() or parts() gave. `spec`: the same machines. */
	loadSnapshot(bytes: Uint8Array | SnapshotParts, spec: WorldSpec): Promise<Snapshot>;
	/** Make the run that a recipe describes, or its beginning up to `until`. `watch`: look closer this time. */
	replay(recipe: Recipe, spec: WorldSpec, o?: { until?: Time; watch?: Watch }): Promise<World>;
}
export const make = (kernel: () => Promise<Kernel>): Api => ({
	boot: async (o) => World.boot(o, o.kernel ?? (await kernel()), o.seed),
	loadSnapshot: async (bytes, spec) => World.load(spec, spec.kernel ?? (await kernel()), bytes),
	replay: async (recipe, spec, o) => World.replay(recipe, spec, spec.kernel ?? (await kernel()), o),
});

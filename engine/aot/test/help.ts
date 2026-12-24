// SPDX-License-Identifier: MIT
import { existsSync, readFileSync } from "node:fs";
import type { WorldSpec } from "../../library/src/node.ts";
import * as s from "./story.ts";

const at = (f: string): Uint8Array => {
	const u = new URL(`guest/${f}`, import.meta.url);
	if (!existsSync(u)) throw new Error(`NOT CHECKED: run test/build.sh first (${f} is missing)`);
	return new Uint8Array(readFileSync(u));
};
/** t.c, jq 1.8.1 and args.c, as rk-cc made them. */
export const t = at("t.wasm"), jq = at("jq.wasm"), args = at("args.wasm");

/** One machine with both programs. */
export const machine = (memory = 64, more = {}) => ({ machines: { m: { compiled: { "/bin/t": { program: t, memory }, "/bin/jq": jq }, ...more } } });
/** The story of story.ts. */
export const story = (): WorldSpec => s.story(t, jq);
export { state, tell } from "./story.ts";

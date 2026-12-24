// SPDX-License-Identifier: MIT
// Prints the state in which the story ends, for other settings of V8: node [options] test/state.ts [seed]
import { boot } from "../../library/src/node.ts";
import { state, story, tell } from "./help.ts";
console.log(await state(await tell(await boot({ ...story(), seed: process.argv[2] ?? 7 }))));
process.exit(0);

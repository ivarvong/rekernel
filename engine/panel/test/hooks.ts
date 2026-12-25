// SPDX-License-Identifier: MIT
// `rekernel`, for the tests in Node: the library beside this folder. The page has its version for browsers.
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(s === "rekernel" ? new URL("../../library/src/node.ts", import.meta.url).href : s, c) });

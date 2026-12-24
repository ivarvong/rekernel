#!/usr/bin/env node
// SPDX-License-Identifier: MIT
import { unsupported } from "./runtime.ts";
const why = unsupported();
if (why) { console.error(why); process.exitCode = 2; } else await (await import("./command.ts")).main(process.argv.slice(2));

// SPDX-License-Identifier: MIT
// node one.mjs plain|dtrace "command" [seed]: boots, types the command, prints everything
import { Machine } from "./host.mjs"; const [, , kind, cmd, seed = 1] = process.argv, t0 = performance.now();
const m = Machine.boot(seed, kind); if (!m.until("READY")) throw new Error(m.console); const t1 = performance.now(); if (cmd) m.type(cmd); m.type("exit"); m.until("exit 0");
process.stdout.write(m.console.replace(/\r/g, "")); console.log(JSON.stringify({ why: m.why, boot_s: +((t1 - t0) / 1000).toFixed(1), all_s: +((performance.now() - t0) / 1000).toFixed(1), ...m.state() }));

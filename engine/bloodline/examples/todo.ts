// SPDX-License-Identifier: MIT
// Blood's own to-do server (bench/everyday/todobackend: HTTP, SQL and a database, all in Blood), while it answers requests.
//   . ~/bloodline-inputs/env.sh && (cd "$BLOOD_SOURCE" && <here>/../tools/build-blood.sh bench.everyday.todobackend.main /tmp/todo)
//   TODO=/tmp/todo node ../src/cli.ts todo.ts
import { readFileSync } from "node:fs";
import type { Session } from "../src/cli.ts";
const at = process.env.TODO ?? "/tmp/todo", file = readFileSync(at), url = "http://127.0.0.1:3000/todos";
const add = (n: number): string => `i=0; while [ $i -lt ${n} ]; do wget -qO- --header 'Content-Type: application/json' --post-data '{"title":"buy '$i'","order":'$i'}' ${url} >/dev/null; i=$((i+1)); done; wget -qO- ${url} | wc -c`;
export default {
	machines: { m: { files: { "/bin/todo": file, "/work/.keep": "" }, run: "cd /work && exec todo" } },
	programs: { "/bin/todo": { file, names: readFileSync(`${at}.names`), lines: readFileSync(`${at}.lines`) } },
	look: { calls: ["http.received_dispatch_mode", "bench.*", "bsqlite.step*"] },
	drive: async (world) => { await world.waitFor((e) => e.type === "output" && /starting on/.test(e.text), { for: "20s" }); await world.exec("m", add(20)); },
} satisfies Session;

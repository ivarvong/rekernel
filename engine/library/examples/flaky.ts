// SPDX-License-Identifier: MIT
// A Go test that fails now and then, unchanged.
//
//   cd flaky && CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go test -c -o flaky.test . && cd ..
//   npx rekernel explore flaky.ts --max-failures 1
//   FIXED=1 npx rekernel explore flaky.ts        passes: with a lock
import { readFileSync } from "node:fs";
import { defineScenario } from "rekernel";

export default defineScenario({
	machines: {
		m: {
			files: { "/bin/flaky.test": readFileSync(new URL("flaky/flaky.test", import.meta.url)), "/etc/app.conf": "name = example\n" },
			env: { GOMAXPROCS: "4", FIXED: process.env.FIXED ?? "" }, // there is one CPU, and this has Go use four threads
			faults: { interrupt: { every: "100us", upTo: "1ms" } },
		},
	},
	async test(world) {
		const r = await world.exec("m", "flaky.test");
		if (r.code !== 0) throw new Error(r.output);
	},
});

// SPDX-License-Identifier: MIT
// Does a server keep what it has confirmed when the power goes?
//
//   bash build.sh                                       builds the server for arm64 Linux
//   npx rekernel explore crash.ts                       fails: the server has a bug
//   SAFE=1 npx rekernel explore crash.ts                passes: with the bug fixed
//   ONLY_LOSS=1 npx rekernel explore crash.ts           fails too, by asking the server afterwards what it still has
import { readFileSync } from "node:fs";
import { always, printed, received, defineScenario, seeWrites, sent, sometimes, writes, written } from "rekernel";

// Three clients that write at the same time, and say which writes the server has confirmed.
const clients = `
until wget -q -O /dev/null http://server:8080/; do sleep 0.01; done; echo connected
for me in a b c; do
	(i=0; while i=$((i + 1)); do wget -q -O /dev/null -T 1 --post-data v$i http://server:8080/$me$i && echo "confirmed $me$i=v$i"; done) &
done; wait`;

// Seen in every run, without a power cut. It follows each write from the request to the log, the flush and the answer.
const flushedFirst = always("a write is flushed before it is confirmed", { log: writes(), asked: {} as Record<string, string> }, (e, s) => {
	if (e.machine !== "server") return;
	seeWrites(s.log, e);
	const request = received(e), answer = sent(e), post = /^POST (\S+)/.exec(request?.text ?? "");
	if (post) s.asked[request!.socket] = post[1]!;
	const key = answer && s.asked[answer.socket];
	if (!key || !answer.text.startsWith("HTTP/1.1 200")) return;
	delete s.asked[answer.socket];
	// The newest one: a server that flushes the first write to a key and not the second would pass otherwise.
	const write = written(s.log, "server", "/data/log").findLast((w) => w.text.includes(`"K":"${key}"`));
	return !write ? `${key} is confirmed, and was never written` : !write.flushed ? `${key} is confirmed, and isn't flushed` : true;
});

export default defineScenario({
	machines: {
		server: { files: { "/bin/kv": readFileSync(new URL("kv/kv", import.meta.url)) }, run: "kv /data/log", disk: true, env: { SAFE: process.env.SAFE ?? "" } },
		client: { files: { "/clients.sh": clients }, run: "sh /clients.sh" },
	},
	network: { latency: "200us", jitter: "300us", loss: 0.002 },
	properties: [
		...(process.env.ONLY_LOSS ? [] : [flushedFirst]),
		sometimes("a power cut finds a write to the log that isn't flushed", { log: writes() }, (e, s) => {
			const open = e.type === "power" && written(s.log, "server", "/data/log").some((w) => !w.flushed);
			if (e.machine === "server") seeWrites(s.log, e);
			return open;
		}),
	],
	async setup(world) {
		await world.waitFor(printed("connected"));
	},
	async test(world) {
		await world.waitFor(printed(/^confirmed/));
		await world.powerCut("server", { at: world.t + world.random(50_000_000) });
		await world.waitFor((e) => e.type === "power");
		const confirmed = world.events.flatMap((e) => (e.type === "output" && /^confirmed (\S+)/.exec(e.text)?.[1]) || []);
		await world.waitFor(printed(/^ready/, "server"), { for: "5s", orFail: "the server didn't come back" });
		const lost = await world.exec("server", `for x in ${confirmed.join(" ")}; do [ "$(wget -q -O - http://127.0.0.1:8080/\${x%=*})" = "\${x#*=}" ] || echo "\${x%=*}"; done`);
		if (lost.output) throw new Error(`lost ${lost.output.trim().split("\n").join(", ")}, of ${confirmed.length} confirmed writes`);
	},
});

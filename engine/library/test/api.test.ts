// SPDX-License-Identifier: MIT
// What the README and the reference promise, call by call.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type Event, ExecFailed, Mismatch, SnapshotRefused, always, boot, explain, ns, show, sometimes, text } from "../src/node.ts";
import { seedsOf } from "../src/explore.ts";
import { untar } from "../src/guest.ts";
import { BOOT, DISK, FREEBSD, OFF, SH, SLEEP, TRUE, one } from "./help.ts";

const plain = { machines: { m: {} } };
const elf = (machine: number, type = 2): Uint8Array => { const b = new Uint8Array(128); b.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]); b[16] = type; b[18] = machine; return b; };

describe("running", { concurrency: 4 }, () => {
	test("exec answers with the exit code and all output, and time passes only in the machine", async () => {
		const w = await boot(plain), t = performance.now();
		assert.deepEqual(await w.exec("m", "echo out; echo err >&2; exit 7"), { code: 7, output: "out\nerr\n" });
		await w.exec("m", "sleep 3600", { for: "2h" });
		assert.ok(w.t > ns("1h") && performance.now() - t < (BOOT ? 120_000 : 20_000));
		const big = await w.exec("m", "seq 20000; printf 'no newline'");
		assert.equal(big.output, `${Array.from({ length: 20000 }, (_, i) => `${i + 1}\n`).join("")}no newline`);
		assert.deepEqual(await Promise.all([w.exec("m", "true")]), [{ code: 0, output: "" }]);
	});
	test("what programs print can't be mistaken for an answer, and one command can outlast another", async () => {
		const w = await boot({ machines: { m: { run: "while :; do printf 'noise without end '; echo; sleep 0.0001; done" } } });
		await w.exec("m", "sleep 0.05; echo late > /tmp/late &");
		assert.equal((await w.exec("m", "for i in $(seq 300); do echo line $i; done | md5sum")).output, (await w.exec("m", "for i in $(seq 300); do echo line $i; done | md5sum")).output);
		assert.equal((await w.exec("m", "seq 2000 | tail -1")).output, "2000\n");
		assert.ok(w.events.filter((e) => e.type === "output").every((e) => e.type === "output" && e.text === "noise without end "));
	});
	test("exec fails when it runs out of time, and when the power goes", async () => {
		const w = await boot({ machines: { m: {} } });
		await assert.rejects(w.exec("m", "sleep 10", { for: "1s" }), (e: Error) => e instanceof ExecFailed && /hasn't finished within 1\.0/.test(e.message));
		await w.powerCut("m", { at: w.t + ns("1s") });
		await assert.rejects(w.exec("m", "sleep 10"), (e: Error) => e instanceof ExecFailed && /lost power/.test(e.message));
		assert.equal((await w.exec("m", "echo back")).output, "back\n");
		await assert.rejects(w.exec("m", "x".repeat(3000)), /at most/);
		await assert.rejects(w.exec("n", "true"), /no machine "n"/);
	});
	test("exec on a machine that has ended says so at once, and a power cut starts it again", async () => {
		const w = await boot(plain), t = w.t;
		await assert.rejects(w.exec("m", OFF), /has ended \(halt/);
		await assert.rejects(w.exec("m", "true"), /has ended \(halt/);
		assert.ok(w.t - t < 1e9);
		await w.powerCut("m");
		assert.equal((await w.exec("m", "echo back")).output, "back\n");
	});
	test("one machine of two can end: it is an event, and the other goes on", async () => {
		const w = await boot({ machines: { a: { run: `sleep 1; ${OFF}` }, b: {} } });
		const e = await w.waitFor((x) => x.type === "end");
		assert.ok(e.machine === "a" && e.t > 1e9 && e.t < 1.1e9 + BOOT);
		await assert.rejects(w.exec("a", "true"), /a has ended \(halt/);
		assert.equal((await w.exec("b", "echo here")).output, "here\n");
		await assert.rejects(w.snapshot(), (x: Error) => x instanceof SnapshotRefused && /a has ended .*powerCut/.test(x.message));
		await w.exec("b", OFF).catch(() => undefined);
		assert.deepEqual(await w.run({ for: "1s" }), { why: "ended" });
	});
	test("run says why it stopped", async () => {
		const w = await boot({ machines: { m: { run: `sleep 1; echo one; sleep 1; echo two; sleep 1; ${OFF}` } }, properties: [always("no two", {}, (e) => (e.type === "output" && e.text === "two" ? "it said two" : undefined))] });
		const a = await w.run({ for: "10s", stop: (e) => e.type === "output" });
		assert.ok(a.why === "event" && a.event.type === "output" && a.event.text === "one" && w.t - a.event.t < 1e6);
		assert.deepEqual(await w.run({ for: "1ms" }), { why: "time" });
		const b = await w.run({ for: "10s" });
		assert.ok(b.why === "violation" && b.violation.property === "no two" && b.violation.message === "it said two" && b.violation.event.type === "output");
		assert.deepEqual(await w.run({ for: "10s" }), { why: "ended" });
		assert.equal(w.violations.length, 1);
		assert.equal(w.events.at(-1)?.type, "end");
		await assert.rejects(w.run({} as { for: 1 }), /needs a limit/);
	});
	test("a program that never waits can be given up on, and the world goes on", async () => {
		const w = await boot({ machines: { m: { run: "while :; do :; done" } } });
		let turns = 0;
		const timer = setInterval(() => turns++, 10);
		await assert.rejects(w.run({ for: "1h", signal: AbortSignal.timeout(700) }), { name: "TimeoutError" });
		clearInterval(timer);
		assert.ok(turns >= 2, `the caller's timer had ${turns} turns`);
		const t = w.t;
		assert.equal((await w.run({ for: "1ms" })).why, "time");
		assert.ok(w.t > t);
	});
	test("an error in the caller's own function reaches the caller, and the world goes on", async () => {
		const w = await boot({ machines: { m: { run: "while :; do echo x; sleep 0.01; done" } } });
		await assert.rejects(w.run({ for: "1s", stop: (e) => { if (e.type === "output") throw new Error("mine"); } }), /mine/);
		assert.equal((await w.run({ for: "50ms" })).why, "time");
	});
});

describe("machines", { concurrency: 4 }, () => {
	test("files, modes, environment, disk, network names", async () => {
		const w = await boot({ machines: { a: { files: { "/tmp/a/b": "in tmp", "/run/c": "", "/etc/conf": { data: "secret", mode: 0o600 }, "/bin/hi": "#!/bin/sh\necho hi $NAME" }, env: { NAME: "it's me" }, disk: true }, b: {} } });
		assert.equal((await w.exec("a", `hi; cat /tmp/a/b /run/c; echo; stat ${FREEBSD ? "-f %Lp" : "-c %a"} /etc/conf /bin/hi; hostname; df -T /data | tail -1 | awk '{ print $2 }'`)).output, `hi it's me\nin tmp\n600\n755\na\n${FREEBSD ? "ufs" : "ext4"}\n`);
		assert.equal((await w.exec("a", "ping -c 1 b | grep -c '1 packets received'")).output, "1\n");
	});
	test("`run` starts again after a power cut, and the disk keeps what was flushed", async () => {
		const w = await boot({ machines: { m: { run: "echo boot; ls -1 /data", disk: true } } });
		await w.exec("m", "echo x > /data/kept; sync; echo y > /data/lost");
		await w.powerCut("m", { mode: "drop" });
		await w.run({ for: "100ms" });
		assert.deepEqual(w.events.filter((e) => e.type === "output").map((e) => (e.type === "output" ? e.text : "")), ["boot", "lost+found", "boot", "kept", "lost+found"]);
	});
	test("a root file system from a tar archive", async () => {
		const block = (name: string, type: string, data = new Uint8Array(), link = "", mode = "755"): Uint8Array => {
			const h = new Uint8Array(512 + Math.ceil(data.length / 512) * 512), put = (s: string, o: number): void => h.set(new TextEncoder().encode(s), o);
			put(name, 0); put(mode.padStart(7, "0"), 100); put(data.length.toString(8).padStart(11, "0"), 124); put(type, 156); put(link, 157); put("ustar", 257); h.set(data, 512);
			return h;
		};
		const probe = await boot(plain), bb = await probe.exec("m", "wc -c < /bin/busybox");
		assert.ok(Number(bb.output) > 1e5);
		const busybox = new Uint8Array(Buffer.from((await probe.exec("m", "base64 /bin/busybox", { for: "10min" })).output, "base64"));
		const tar = Buffer.concat([block("./", "5"), block("usr/", "5"), block("usr/bin/", "5"), block("usr/bin/busybox", "0", busybox), block("bin", "2", undefined, "usr/bin"), block("usr/bin/sh", "2", undefined, "busybox"), block("usr/bin/cat", "1", undefined, "usr/bin/busybox"), block("etc/", "5"), block("etc/issue", "0", new TextEncoder().encode("my distro\n"), "", "644"), block("tmp/", "5"), new Uint8Array(1024)]);
		assert.equal(untar(tar).length, 9);
		const w = await boot({ machines: { m: { root: tar, run: "cat /etc/issue", files: { "/usr/local/bin/x": "#!/bin/sh\ncat /tmp/y", "/tmp/y": "mine\n" }, disk: true } } });
		assert.equal((await w.exec("m", "x; cat /etc/issue; echo d > /data/f; cat /data/f; busybox ls -1 /")).output, "mine\nmy distro\nd\nbin\ndata\ndev\netc\nproc\nrun\nsys\ntmp\nusr\n");
		assert.ok(w.events.some((e) => e.type === "output" && e.text === "my distro"));
		for (const p of ["/bin", "/usr/bin", "/usr", "/run"]) await assert.rejects(boot({ machines: { m: { root: tar, files: { [p]: "x" } } } }), /is a folder in the machine/);
		await assert.rejects(boot({ machines: { m: { root: new Uint8Array(1024).fill(1) } } }), /not a tar archive/);
	});
	test("what can't run is refused before the boot, in words that help", async () => {
		const bad = async (files: Record<string, Uint8Array | string>, want: RegExp): Promise<void> => assert.rejects(boot({ machines: { m: { files } } }), want);
		await bad({ "/bin/x": elf(62) }, /\/bin\/x is an x86-64 program, and the machine runs arm64 (Linux|FreeBSD)\. Build it for arm64/);
		await bad({ "/bin/x": elf(3) }, /32-bit x86/);
		await bad({ "/bin/x": new Uint8Array([0xcf, 0xfa, 0xed, 0xfe, ...new Uint8Array(100)]) }, /macOS/);
		await bad({ "bin/x": "" }, /starts with "\/"/);
		await bad({ "/init": "" }, /use `run`/);
		// The kernel would leave these out without a word.
		for (const p of ["/bin", "/usr/bin", "/tmp", "/etc/app/"]) await bad({ [p]: "x" }, /is a folder in the machine/);
		await bad({ "/srv": "x", "/srv/www/a": "y" }, /\/srv can't be a file: \/srv\/www\/a makes it a folder/);
		await bad({ "/dev/x": "x" }, /\/dev is the kernel's own/);
		await assert.rejects(boot({ machines: { m: { files: { "/data": "" }, disk: true } } }), /is a folder in the machine/);
		await assert.rejects(boot({ machines: { m: { files: { "/data/x": "" }, disk: true } } }), /\/data is the disk/);
		await assert.rejects(boot({ machines: { "no_good": {} } }), /host name/);
		await assert.rejects(boot({ machines: {} }), /at least one/);
		await assert.rejects(boot({ machines: { m: { memory: 40, files: { "/x": new Uint8Array(3e7) } } } }), /too little|from (64|96) to/);
		await assert.rejects(boot({ machines: { m: { disk: true, faults: { disk: { error: 3 } } } } }), /probability/);
		await assert.rejects(boot({ machines: { m: {}, n: {} }, network: { latency: "5 ms" as "5ms" } }), /not a time/);
	});
	test("files that are many or large fit, and if they don't, that is said", async () => {
		const files = Object.fromEntries(Array.from({ length: 12_000 }, (_, i) => [`/x/${i % 100}/${i}`, "x"])), w = await boot({ machines: { m: { files } } });
		assert.equal((await w.exec("m", "cat /x/*/* | wc -c")).output.trim(), "12000");
		await assert.rejects(async () => { const v = await boot({ machines: { m: { files, memory: 100 } } }); await v.exec("m", "true"); }, /didn't fit in the machine's memory|MiB of memory is too little/);
	});
	test("faults of the disk reach the program", async () => {
		const w = await boot({ seed: 3, machines: { m: { disk: true, faults: { disk: { flush: "50ms" } } } } }), t = w.t;
		await w.exec("m", "echo x > /data/x; sync");
		assert.ok(w.t - t > 50e6);
		const b = await w.branch({ seed: 1, faults: { m: { disk: { error: 1 } } } });
		assert.notEqual((await b.exec("m", `dd if=${DISK} of=/dev/null bs=4096 count=1 skip=9000 2>&1`)).code, 0);
		assert.ok(b.events.some((e) => e.type === "disk" && e.error === 5));
	});
});

describe("events", { concurrency: 4 }, () => {
	test("a call has its data, files, times and errors", async () => {
		const w = await boot(plain);
		await w.exec("m", "cd /tmp; echo hello > a; cat a b; read x < a; cp a c");
		const calls = w.events.filter((e) => e.type === "call"), write = calls.find((e) => e.name === "write" && e.file === "/tmp/a")!;
		assert.equal(text(write.given), "hello\n");
		assert.strictEqual(write.ret, 6);
		assert.equal(write.program, SH);
		assert.ok(write.began <= write.t && write.cut === 0);
		const read = calls.find((e) => e.name === "read" && e.file === "/tmp/a")!;
		assert.equal(read.got.length > 0 && text(read.got)[0], "h");
		assert.ok(calls.some((e) => /^(sendfile|copy_file_range)$/.test(e.name) && e.files.includes("/tmp/a") && e.files.includes("/tmp/c")), "a call that copies names both files");
		assert.equal(calls.find((e) => e.name === "openat" && e.file === "/tmp/b")!.error, "ENOENT");
		assert.ok(w.events.every((e) => !("program" in e) || !e.program?.startsWith("/.rekernel/")), "its own programs don't show");
		const started = w.events.find((e) => e.type === "start" && e.argv?.[0] === "cat");
		assert.ok(started?.type === "start" && started.argv?.join(" ") === "cat a b" && started.env!.includes("HOME=/"));
		const ended = w.events.find((e) => e.type === "exit" && started.type === "start" && e.pid === started.pid);
		assert.ok(ended?.type === "exit" && ended.code === 1);
		assert.ok(w.events.every((e) => explain(e).length > 10));
	});
	test("a signal shows in `exit`", async () => {
		const w = await boot(plain);
		await w.exec("m", "sleep 100 & sleep 0.1; kill -9 $!; sleep 0.1");
		assert.ok(w.events.some((e) => e.type === "exit" && e.signal === 9));
	});
	test("`data` cuts, and says so; `programs` and `keep` leave out", async () => {
		const w = await boot({ ...plain, watch: { data: 10, programs: FREEBSD ? ["/bin/dd"] : [SH] } });
		await w.exec("m", "dd if=/dev/zero of=/tmp/x bs=1000 count=1");
		const e = w.events.find((x) => x.type === "call" && x.name === "write" && x.file === "/tmp/x")!;
		assert.ok(e.type === "call" && e.given[0]!.length === 10 && e.cut === Number(e.ret) - 10);
		const few = await boot({ ...plain, watch: { keep: 20 } });
		await few.exec("m", "seq 10 | while read x; do echo $x; done");
		assert.ok(few.events.length <= 45 && few.dropped > 0);
		const none = await boot({ ...one(), watch: { programs: ["/bin/flaky.test"] } });
		await none.run({ for: "5ms" });
		assert.ok(!none.events.some((x) => x.type === "call"));
	});
	test("a frame's fate, and a partition", async () => {
		const w = await boot({ machines: { a: {}, b: {} } });
		await w.exec("a", "ping -c 1 b");
		await w.partition("a", "b", { oneWay: true });
		assert.notEqual((await w.exec("a", "ping -c 1 -W 1 b")).code, 0);
		assert.ok(w.events.some((e) => e.type === "frame" && e.machine === "a" && e.fate === "cut"));
		await w.heal();
		assert.equal((await w.exec("a", "ping -c 1 b")).code, 0);
		const lossy = await w.branch({ seed: 1, network: { loss: 1 } });
		assert.notEqual((await lossy.exec("a", "ping -c 1 -W 1 b")).code, 0);
	});
	test("on() hears one type or all, until it is told to stop", async () => {
		const w = await boot(plain), got: Event[] = [];
		let all = 0;
		const off = w.on("start", (e) => got.push(e));
		w.on("all", () => all++);
		await w.exec("m", "ls"); const n = got.length; off();
		await w.exec("m", "ls");
		assert.ok(n > 0 && got.length === n && got.every((e) => e.type === "start") && all > n);
	});
	test("a comparison has both values and its place", async () => {
		const w = await boot({ ...plain, watch: { compare: ["/bin/busybox"], calls: false } });
		await w.exec("m", "[ 4711 -gt 4242 ]");
		const c = w.events.find((e) => e.type === "compare" && [e.a, e.b].includes(4711n) && [e.a, e.b].includes(4242n));
		assert.ok(c?.type === "compare" && c.file === "/bin/busybox" && c.offset > 0);
	});
});

describe("properties, branches and small things", { concurrency: 4 }, () => {
	test("each branch goes on with its own copy of a property's state", async () => {
		const w = await boot({ ...plain, properties: [always("three lines at most", { n: 0 }, (e, s) => (e.type === "start" && e.argv?.[0] === TRUE && ++s.n > 3 ? `${s.n}` : undefined)), sometimes("a false", {}, (e) => e.type === "start" && e.argv?.[0] === TRUE.replace("true", "false"))] });
		const some = (n: number): string => Array(n).fill(TRUE).join(";");
		await w.exec("m", some(2));
		const s = await w.snapshot(), a = await s.branch({ seed: 1 }), b = await s.branch({ seed: 2 });
		await a.exec("m", some(2)); await b.exec("m", `${some(1)}; ${TRUE.replace("true", "false")}`);
		assert.deepEqual([w.violations.length, a.violations.length, b.violations.length], [0, 1, 0]);
		assert.deepEqual([w.found, a.found, b.found], [[], [], ["a false"]]);
	});
	test("branch() leaves the original where it is, and a call that waits goes on in the branch", async () => {
		const w = await boot({ machines: { m: { run: "sleep 1; echo woke > /tmp/x; echo done" } } });
		await w.run({ until: "500ms" });
		const b = await w.branch({ seed: "other" });
		assert.equal(w.t, b.t);
		for (const x of [w, b]) {
			const r = await x.run({ for: "2s", stop: (e) => e.type === "output" && e.text === "done" });
			assert.equal(r.why, "event");
			const slept = x.events.find((e) => e.type === "call" && e.name.includes("nanosleep") && e.program === SLEEP);
			assert.ok(slept?.type === "call" && slept.began < 500e6 && slept.t > 999e6, "the sleep began before the branch and ended after it");
			assert.ok(x.events.some((e) => e.type === "call" && e.program === SH && e.file === "/tmp/x"), "programs and files keep their names");
		}
	});
	test("random() follows from the seed", async () => {
		const draw = async (seed: number): Promise<number[]> => { const w = await boot({ ...plain, seed }); return Array.from({ length: 5 }, () => w.random(1000)); };
		assert.deepEqual(await draw(1), await draw(1));
		assert.notDeepEqual(await draw(1), await draw(2));
	});
	test("a snapshot of other machines is refused", async () => {
		const { loadSnapshot } = await import("../src/node.ts"), w = await boot(plain);
		await w.run({ for: "2ms" });
		await assert.rejects(loadSnapshot((await w.snapshot()).encode(), { machines: { m: { memory: 200 } } }), Mismatch);
	});
	test("times and seeds", () => {
		assert.deepEqual([ns("1.5ms"), ns(7), ns("2h"), ns("250us")], [1_500_000, 7, 7.2e12, 250_000]);
		for (const x of ["5", "5 ms", "-1ms", -1, 1.5, NaN]) assert.throws(() => ns(x as number), RangeError);
		assert.equal(show(1_500_000), "1.500000 ms");
		assert.deepEqual([seedsOf(3), seedsOf("5-6"), seedsOf(["a", 1])], [["1", "2", "3"], ["5", "6"], ["a", "1"]]);
		for (const bad of [0, Number.NaN, 1.5, "1e3", "1 - 5", "x", "5-3", ""]) assert.throws(() => seedsOf(bad), /seeds are a count/, String(bad));
	});
});

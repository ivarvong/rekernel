// SPDX-License-Identifier: MIT
// A constant out of a real, stripped program: from which length on does Redis store a string another way? Nothing is read from
// its source or its binary. Values of odd lengths go in; a decision that compares each of those lengths with one and the same number shows
// that number. Each number found is then tried from outside, one below and one above, with OBJECT ENCODING.
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { Observer, type Rec } from "../src/observer.ts";
import { run } from "../bin/run.ts";

const here = fileURLToPath(new URL("..", import.meta.url)), disk = new Uint8Array(readFileSync(`${here}.machine/guest/build/apps.img`));
const probe = [23, 29, 37], set = (n: number): string => `redis-cli set k ${"v".repeat(n)} > /dev/null`;
const env = `mkdir -p /app /lib /data; mount -t ext4 -o ro /dev/wda /app; ln -s /app/usr/lib/ld-linux-aarch64.so.1 /lib/ld-linux-aarch64.so.1; export PATH=/bin:/app/usr/bin LD_LIBRARY_PATH=/app/usr/lib/aarch64-linux-gnu HOME=/data
ip link set lo up; redis-server --dir /data --save "" > /data/log 2>&1 &
until redis-cli ping 2> /dev/null | grep -q PONG; do sleep 0.05; done`;
const go = (cmd: string, observe: any) => run({ files: {}, cmd: `${env}\n${cmd}`, observe, memoryMiB: 96, until: 120e9, machine: {}, disks: [{ base: disk, readOnly: true }] });

const { rec, ms } = await go(probe.map((n) => `${set(n)}; echo mark ${n}`).join("\n"), { programs: ["/app/usr/bin/redis-server", "/app/usr/bin/redis-check-rdb"], distinct: true });
const by = new Map<string, { r: Rec; other: Set<bigint>; hit: Set<number> }>();
for (const r of (rec as Observer).records()) if (r.kind === "sub") for (const [x, y] of [[r.a, r.b], [r.b, r.a]] as const) {
	const n = probe.indexOf(Number(x)); if (n < 0 || probe.includes(Number(y))) continue;
	const k = `${r.offset} ${x === r.a}`, e = by.get(k) ?? { r, other: new Set(), hit: new Set() }; by.set(k, e); e.other.add(y); e.hit.add(n);
}
const found = [...by.values()].filter((e) => e.hit.size === probe.length && e.other.size === 1).map((e) => ({ at: `redis-server+0x${e.r.offset.toString(16)}`, use: e.r.use, cond: e.r.cond, n: Number([...e.other][0]) }));
const st = (rec as Observer).stats();
console.log(`${st.observed} instructions watched in ${Math.round(ms)} ms, ${st.records} records, ${st.sites} places; ${found.length} compare all of ${probe.join(", ")} with one number: ${[...new Set(found.map((f) => f.n))].sort((a, b) => a - b).join(", ")}`);
const tries = [...new Set(found.map((f) => f.n))].filter((n) => n > 1 && n < 5000).flatMap((n) => [n - 1, n, n + 1]);
const { m } = await go([...new Set(tries)].map((n) => `${set(n)}; echo "len ${n} $(redis-cli object encoding k)"`).join("\n"), false);
const enc = new Map([...m.console.matchAll(/len (\d+) (\w+)/g)].map((x) => [+x[1]!, x[2]!]));
const real = found.filter((f) => enc.get(f.n) && (enc.get(f.n) !== enc.get(f.n + 1) || enc.get(f.n - 1) !== enc.get(f.n)));
for (const f of real) console.log(`${f.at} ${f.use} ${f.cond} ${f.n}: length ${f.n - 1} ${enc.get(f.n - 1)}, ${f.n} ${enc.get(f.n)}, ${f.n + 1} ${enc.get(f.n + 1)}`);
console.log(real.length ? "OK" : "FAILED"); process.exit(real.length ? 0 : 1);

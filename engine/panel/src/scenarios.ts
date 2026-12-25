// SPDX-License-Identifier: MIT
// What the page can run. Each is a world for boot(), with a switch or two of the program under test, and a way to read off what its lines say about it.
import type { File, MachineSpec, WorldSpec } from "rekernel";
import type { Conditions, Line, Mark } from "./protocol.ts";

export interface Option { name: string; label: string; choices: { value: string; label: string }[] }
/** What the lines come to. `good` undefined: nothing to judge yet. */
export interface Verdict { figures: { label: string; value: string; bad?: boolean }[]; good?: boolean; text: string }
export interface Scenario {
	id: string; title: string;
	/** What it is, in a sentence or two. */ about: string;
	/** What to try. */ hint: string;
	/** Packs of programs that its machines have: see tools/programs.ts. */ packs: string[];
	options: Option[];
	/** Virtual seconds for each second of the reader. */ pace: number;
	/** A shell is what it is for. */ shell?: true;
	/** Which control matters most here. */ first: "power" | keyof Conditions;
	machines(packs: Record<string, Record<string, File>>, options: Record<string, string>): Record<string, MachineSpec>;
	network?: WorldSpec["network"];
	verdict(lines: Line[], marks: Mark[], options: Record<string, string>): Verdict | undefined;
}
const number = (re: RegExp, l: Line | undefined): number | undefined => { const m = l && re.exec(l.text); return m ? Number(m[1]) : undefined; };

/** "1-22 24-30" as numbers. */
const ranges = (s: string): number[] => s.trim().split(/ +/).filter(Boolean).flatMap((r) => { const [a, b = a] = r.split("-").map(Number); return Array.from({ length: Math.max(0, Math.min(b! - a! + 1, 1e6)) }, (_, i) => a! + i); });
/** Of a program that says the number of each thing that it has confirmed, and after each start which are there. The numbers are compared and not their count, since one that it refused leaves a gap. */
function kept(lines: Line[], marks: Mark[], what: string): Verdict {
	const cut = marks.findLast((m) => m.what === "power")?.t;
	let confirmed = new Set<number>(), before = 0, lost = 0, found = 0, back = false, blind = false;
	for (const l of lines) {
		const n = number(/^confirmed (\d+)/, l), f = /^found (\d*) ?\w*:?(.*)/.exec(l.text);
		if (n !== undefined) confirmed.add(n);
		if (!f) continue;
		const there = new Set(ranges(f[2]!));
		back = cut !== undefined && cut <= l.t; blind = !f[1] || there.size !== Number(f[1]);
		if (blind) continue;
		before = confirmed.size; found = there.size; confirmed = new Set([...confirmed].filter((x) => there.has(x))); lost = before - confirmed.size;
	}
	if (cut === undefined) return { figures: [{ label: "confirmed", value: String(confirmed.size) }], text: "No power cut yet." };
	if (!back) return { figures: [{ label: "confirmed before the cut", value: String(confirmed.size) }], text: "The power is back, and the machine is starting." };
	if (blind) return { figures: [{ label: "confirmed before the cut", value: String(confirmed.size) }], text: "The program can't read its data after the cut." };
	return { figures: [{ label: "confirmed before the cut", value: String(before) }, { label: "found after it", value: String(found) }, { label: "lost", value: String(lost), bad: lost > 0 }], good: lost === 0, text: lost ? `${lost} confirmed ${lost === 1 ? `${what.slice(0, -1)} is` : `${what} are`} gone.` : `All confirmed ${what} are there.` };
}

const sqlite: Scenario = {
	id: "sqlite", title: "SQLite and a power cut",
	about: "SQLite saves orders and confirms each one. With synchronous=NORMAL it doesn't wait until an order is on the disk.",
	hint: "Cut the power. Then switch to FULL and cut it again.",
	packs: ["musl", "sqlite"], pace: 0.05, first: "power",
	options: [{ name: "sync", label: "synchronous", choices: [{ value: "NORMAL", label: "NORMAL" }, { value: "FULL", label: "FULL" }] }],
	machines: (p, o) => ({ shop: { memory: 40, disk: true, files: { ...p.musl, ...p.sqlite, "/orders.sh": `db() { sqlite3 /data/shop.db "$@"; }
db "pragma journal_mode=wal; create table if not exists orders(id integer primary key, item text)" > /dev/null
echo "found $(db "select count(*) || ' orders: ' || coalesce((select group_concat(r, ' ') from (select min(id) || '-' || max(id) r from (select id, id - row_number() over (order by id) g from orders) group by g)), '') from orders")"
n=$(db 'select coalesce(max(id), 0) from orders')
while n=$((n + 1)); do
	echo "insert into orders values($n, 'tea'); select 'confirmed $n';"; sleep 0.002
done | sqlite3 -batch -list -cmd "pragma synchronous=$SYNC" /data/shop.db
` }, env: { SYNC: o.sync! }, run: "sh /orders.sh" } }),
	verdict: (l, m) => kept(l, m, "orders"),
};
const valkey: Scenario = {
	id: "valkey", title: "Valkey and a power cut",
	about: "Valkey is a fork of Redis. Here it logs every write. With appendfsync=everysec the log goes to the disk once a second.",
	hint: "Cut the power. Then switch to always and cut it again.",
	packs: ["musl", "valkey"], pace: 0.1, first: "power",
	options: [{ name: "fsync", label: "appendfsync", choices: [{ value: "everysec", label: "everysec" }, { value: "always", label: "always" }] }],
	machines: (p, o) => ({ db: { memory: 48, disk: true, files: { ...p.musl, ...p.valkey, "/client.sh": `until valkey-cli ping > /dev/null 2>&1; do sleep 0.01; done
n=$(valkey-cli dbsize); echo "found $n keys: $(valkey-cli --scan --pattern 'order:*' | cut -d: -f2 | sort -n | awk 'NR == 1 { a = $1 } NR > 1 && $1 != b + 1 { printf "%d-%d ", a, b; a = $1 } { b = $1 } END { if (NR) printf "%d-%d", a, b }')"
while n=$((n + 1)); do echo "set order:$n tea"; sleep 0.002; done | valkey-cli | {
	while read -r a; do n=$((n + 1)); [ "$a" = OK ] && echo "confirmed $n" || echo "$a"; done; }
` }, env: { FSYNC: o.fsync! }, run: "valkey-server --dir /data --appendonly yes --appendfsync $FSYNC --save '' | grep -o 'Ready.*' & sh /client.sh" } }),
	verdict: (l, m) => kept(l, m, "writes"),
};
const race: Scenario = {
	id: "race", title: "Two programs, one counter",
	about: "Two scripts each add 1 to the same file, ten times. The file should end at 20.",
	hint: "Interrupt the programs, and some rounds come out wrong. Then switch to flock.",
	packs: [], pace: 0.05, first: "interrupts", options: [{ name: "lock", label: "lock", choices: [{ value: "", label: "none" }, { value: "flock", label: "flock" }] }],
	machines: (_, o) => ({ m: { memory: 32, env: { LOCK: o.lock! }, files: {
		"/add.sh": `for i in $(seq 10); do
	[ -z "$LOCK" ] || flock 9
	read n < /tmp/count; echo $((n + 1)) > /tmp/count
	[ -z "$LOCK" ] || flock -u 9
done 9> /tmp/lock
`, "/rounds.sh": `while :; do
	echo 0 > /tmp/count
	sh /add.sh & sh /add.sh & wait
	echo "counted to $(cat /tmp/count) of 20"; sleep 0.005
done
` }, run: "sh /rounds.sh" } }),
	verdict(lines) {
		const n = lines.map((l) => number(/^counted to (\d+) of 20/, l)).filter((x) => x !== undefined), wrong = n.filter((x) => x !== 20).length;
		return { figures: [{ label: n.length === 1 ? "round" : "rounds", value: String(n.length) }, { label: "came out wrong", value: String(wrong), bad: wrong > 0 }], good: n.length ? !wrong : undefined, text: wrong ? `The lowest count was ${Math.min(...n)}.` : n.length ? "Every round came to 20." : "The first round is running." };
	},
};
const retry: Scenario = {
	id: "retry", title: "A retry that counts twice",
	about: "A shop counts its orders on a server. If no answer comes, it sends the order again.",
	hint: "Lose some answers, and the server counts those orders twice. Then switch to SADD.",
	packs: ["musl", "valkey"], pace: 0.5, first: "lossBack",
	options: [{ name: "how", label: "command", choices: [{ value: "incr", label: "INCR orders" }, { value: "sadd", label: "SADD orders id" }] }],
	machines(p, o) {
		const files = { ...p.musl, ...p.valkey };
		return { server: { memory: 48, files, run: "valkey-server --protected-mode no --save '' | grep -o 'Ready.*'" },
			shop: { memory: 48, files: { ...files, "/shop.sh": `ask() { timeout 0.3 valkey-cli -h server "$@" 2>&1; }
until [ "$(ask ping)" = PONG ]; do sleep 0.01; done; echo open; n=0
while n=$((n + 1)); do
	until [ "$HOW" = incr ] && a=$(ask incr orders) || { [ "$HOW" = sadd ] && a=$(ask sadd orders $n); }; do echo "no answer for order $n, so it goes out again"; done
	[ "$HOW" = sadd ] && until a=$(ask scard orders); do :; done
	echo "sold $n, counted $a"; sleep 0.02
done
` }, env: { HOW: o.how! }, run: "sh /shop.sh" } };
	},
	verdict(lines, marks) {
		if (marks.some((m) => m.what === "power")) return { figures: [], text: "The power cut erased a count, so the two can't be compared." };
		const l = lines.findLast((x) => /^sold/.test(x.text)), m = l && /^sold (\d+), counted (\d+)/.exec(l.text), again = lines.filter((x) => /goes out again/.test(x.text)).length;
		if (!m) return { figures: [], text: "The shop isn't open yet." };
		const more = Number(m[2]) - Number(m[1]);
		return { figures: [{ label: "sold", value: m[1]! }, { label: "counted", value: m[2]!, bad: more !== 0 }, { label: "sent again", value: String(again) }], good: more === 0, text: more ? `The server counted ${more} ${more === 1 ? "order" : "orders"} too many.` : again ? "Every order is counted once." : "Both counts agree." };
	},
};
const shell: Scenario = {
	id: "shell", title: "A shell of your own",
	about: "A Linux machine with a disk at /data. It has sqlite3, valkey-server and busybox.",
	hint: "Write a file to /data, cut the power and look for it. Then try again with sync.",
	packs: ["musl", "sqlite", "valkey"], pace: 1, first: "power", shell: true, options: [],
	machines: (p) => ({ m: { memory: 64, disk: true, files: { ...p.musl, ...p.sqlite, ...p.valkey }, env: { PS1: "\\w # " } } }),
	verdict: () => undefined,
};
export const SCENARIOS: Scenario[] = [sqlite, valkey, race, retry, shell];
export const scenario = (id: string): Scenario => { const s = SCENARIOS.find((x) => x.id === id); if (!s) throw new Error(`no scenario ${JSON.stringify(id)}`); return s; };
/** Every option, with the first choice for what isn't given. */
export const settled = (s: Scenario, given: Record<string, string> = {}): Record<string, string> => Object.fromEntries(s.options.map((o) => [o.name, o.choices.some((c) => c.value === given[o.name]) ? given[o.name]! : o.choices[0]!.value]));

/** The systems to choose from. Another one needs a `kernel` for its machines and scenarios whose programs it can run. */
export const SYSTEMS = [{ id: "linux", label: "Linux 7.3.4" }];

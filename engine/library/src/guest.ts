// SPDX-License-Identifier: MIT
// What is inside a machine besides the kernel: the files, the small init that runs the program, and the way in which the host talks to
// that init. It listens on the console for commands, and frames its answers so that they can be told from what programs print.

/** A file for a machine: its bytes, or its text. Files are executable unless `mode` says otherwise. */
export type File = Uint8Array | string | { data: Uint8Array | string; mode?: number };
export interface Entry { path: string; mode: number; data?: Uint8Array; uid?: number; gid?: number; mtime?: number; /** The entry that this one is another name of. */ link?: Entry }

const enc = new TextEncoder();
const S = { dir: 0o040000, file: 0o100000, link: 0o120000 } as const;
export const bytesOf = (f: Uint8Array | string): Uint8Array => (typeof f === "string" ? enc.encode(f) : f);

/** A newc archive, which the kernel unpacks at boot. What has no owner and time gets fixed ones. */
export function cpio(entries: Entry[]): Uint8Array {
	const out: Uint8Array[] = [], dirs = new Set<string>(), isDir = (e: Entry): boolean => (e.mode & 0o170000) === S.dir, name = (e: Entry): string => e.path.split("/").filter(Boolean).join("/");
	const folders = new Map(entries.filter(isDir).map((e) => [name(e), e])), inos = new Map<Entry, number>(), linked = new Set(entries.flatMap((e) => e.link ?? []));
	let ino = 1000, size = 0;
	const put = (b: Uint8Array): void => { out.push(b); size += b.length; };
	const pad = (): void => put(new Uint8Array((4 - (size % 4)) % 4));
	const entry = (name: string, e: Entry): void => {
		const n = enc.encode(`${name}\0`), of = e.link ?? e, more = e.link || linked.has(e), data = e.link ? new Uint8Array() : e.data ?? new Uint8Array();
		if (!inos.has(of)) inos.set(of, ino++);
		put(enc.encode(`070701${[inos.get(of)!, of.mode, of.uid ?? 0, of.gid ?? 0, more ? 2 : 1, of.mtime ?? 1_800_000_000, data.length, 0, 0, 0, 0, n.length, 0].map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("")}`));
		put(n); pad(); put(data); pad();
	};
	const folder = (d: string): void => { if (!dirs.has(d)) { dirs.add(d); entry(d, folders.get(d) ?? { path: d, mode: S.dir | 0o755 }); } };
	for (const e of entries) {
		const p = name(e), parts = p.split("/");
		for (let i = 1; i < parts.length; i++) folder(parts.slice(0, i).join("/"));
		if (isDir(e)) folder(p); else entry(p, e);
	}
	entry("TRAILER!!!", { path: "", mode: 0, mtime: 0 });
	return join(out);
}
/** The same as a tar archive (ustar, with pax headers for long names), padded so that a disk can hold it. */
export function tar(entries: Entry[]): Uint8Array {
	const out: Uint8Array[] = [], TYPE: Record<number, string> = { [S.dir]: "5", [S.file]: "0", [S.link]: "2" };
	const put = (type: string, name: Uint8Array, link: Uint8Array, e: Partial<Entry>, data: Uint8Array): void => {
		const h = new Uint8Array(512), num = (at: number, n: number, v: number): void => h.set(enc.encode(v.toString(8).padStart(n - 1, "0")), at);
		h.set(name.subarray(0, 100)); num(100, 8, (e.mode ?? 0o644) & 0o7777); num(108, 8, e.uid ?? 0); num(116, 8, e.gid ?? 0); num(124, 12, data.length); num(136, 12, e.mtime ?? 1_800_000_000);
		h.fill(32, 148, 156); h.set(enc.encode(type), 156); h.set(link.subarray(0, 100), 157); h.set(enc.encode("ustar\x0000"), 257);
		h.set(enc.encode(`${h.reduce((n, x) => n + x, 0).toString(8).padStart(6, "0")}\0 `), 148);
		out.push(h, data, new Uint8Array((512 - (data.length % 512)) % 512));
	};
	const pax = (k: string, v: Uint8Array): Uint8Array => { let n = v.length + k.length + 3; while (`${n}`.length + v.length + k.length + 3 !== n) n = `${n}`.length + v.length + k.length + 3; return join([enc.encode(`${n} ${k}=`), v, enc.encode("\n")]); };
	for (const e of entries) {
		const clean = (p: string): Uint8Array => enc.encode(p.split("/").filter(Boolean).join("/")), kind = e.mode & 0o170000, name = clean(e.path), link = e.link ? clean(e.link.path) : kind === S.link ? e.data ?? new Uint8Array() : new Uint8Array();
		const more = join([...(name.length > 100 ? [pax("path", name)] : []), ...(link.length > 100 ? [pax("linkpath", link)] : [])]);
		if (more.length) put("x", enc.encode("pax"), new Uint8Array(), {}, more);
		put(e.link ? "1" : TYPE[kind]!, name, link, e, e.link || kind !== S.file ? new Uint8Array() : e.data ?? new Uint8Array());
	}
	const size = out.reduce((n, b) => n + b.length, 0) + 1024;
	out.push(new Uint8Array(1024 + ((4096 - (size % 4096)) % 4096)));
	return join(out);
}
export function join(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	parts.reduce((o, p) => (out.set(p, o), o + p.length), 0);
	return out;
}

/** The files, directories and links of a tar archive, such as `docker export` writes. Devices are left out. */
export function untar(tar: Uint8Array): Entry[] {
	const out: Entry[] = [], byPath = new Map<string, Entry>(), strict = new TextDecoder("utf-8", { fatal: true }), loose = new TextDecoder();
	const dec = (b: Uint8Array): string => { try { return strict.decode(b); } catch { throw new Error(`the tar archive has a file whose name isn't UTF-8: ${loose.decode(b)}`); } };
	const str = (o: number, n: number): string => { const b = tar.subarray(o, o + n), end = b.indexOf(0); return dec(end < 0 ? b : b.subarray(0, end)); };
	const clean = (p: string): string => p.replace(/^(\.?\/)+/, "").replace(/\/+$/, "");
	const sparse = (): never => { throw new Error("the tar archive has a sparse file: make it without --sparse"); };
	let path: string | undefined, link: string | undefined;
	let o = 0;
	while (o + 512 <= tar.length && tar[o]) {
		if (loose.decode(tar.subarray(o + 257, o + 262)) !== "ustar") throw new Error("not a tar archive (is it compressed? unpack it first)");
		const size = tar[o + 124]! & 0x80 ? Number(tar.subarray(o + 128, o + 136).reduce((n, b) => n * 256n + BigInt(b), 0n)) : parseInt(str(o + 124, 12).trim() || "0", 8), type = String.fromCharCode(tar[o + 156]!), at = o + 512, data = tar.subarray(at, at + size), num = (o: number, n: number): number => parseInt(str(o, n).trim() || "0", 8) || 0;
		if (at + size > tar.length) throw new Error("the tar archive is cut short: its end is missing");
		const owner = { uid: num(o + 108, 8), gid: num(o + 116, 8), mtime: num(o + 136, 12) };
		o = at + Math.ceil(size / 512) * 512;
		if (type === "x") for (let p = 0; p < size;) {
			// "length key=value\n". Only names have to be text: a program's capabilities are here too, as bytes.
			const n = parseInt(loose.decode(data.subarray(p, p + 20)), 10), eq = data.indexOf(61, p), k = loose.decode(data.subarray(p, eq)).replace(/^\d+ /, "");
			if (!(n > 0) || eq < p || eq >= p + n) throw new Error("a broken header in the tar archive");
			if (k === "path") path = dec(data.subarray(eq + 1, p + n - 1));
			if (k === "linkpath") link = dec(data.subarray(eq + 1, p + n - 1));
			if (k.startsWith("GNU.sparse")) sparse();
			p += n;
		}
		if (type === "S") sparse();
		if (type === "L") path = str(at, size);
		if (type === "K") link = str(at, size);
		if ("xgLK".includes(type)) continue;
		const head = at - 512, prefix = str(head + 345, 155), name = clean(path ?? (prefix ? `${prefix}/${str(head, 100)}` : str(head, 100))), to = link ?? str(head + 157, 100), mode = parseInt(str(head + 100, 8).trim() || "0", 8) & 0o7777;
		path = link = undefined;
		if (!name) continue;
		if (name.split("/").includes("..")) throw new Error(`the tar archive has a path with "..": ${name}`);
		let e: Entry | undefined;
		if (type === "5") e = { path: name, mode: S.dir | mode, ...owner };
		else if (type === "2") e = { path: name, mode: S.link | 0o777, data: enc.encode(to), ...owner };
		else if (type === "1") { const from = byPath.get(clean(to)); if (from) e = { ...from, path: name, link: from.link ?? from }; }
		else if (type === "0" || type === "\0" || type === "7") e = { path: name, mode: S.file | mode, data, ...owner };
		if (e) { out.push(e); byPath.set(name, e); }
	}
	if (o + 512 > tar.length) throw new Error("the tar archive is cut short: its end is missing");
	return out;
}

export interface GuestSpec { files: Record<string, File>; root?: Uint8Array; run?: string; env?: Record<string, string>; me: number; names: string[]; disk: boolean; /** Default: Linux as rekernel's own kernel has it. */ system?: Guest }
/** Where the host's own programs live. Their system calls aren't reported. */
export const OWN = "/.rekernel/";
export const addressOf = (i: number): string => `10.0.0.${i + 1}`;
const q = (s: string): string => `'${s.replace(/'/g, "'\\''")}'`;

/** What differs from one system to another in how a machine starts and what its programs are. */
export interface Guest {
	/** Of an ELF file: is it for this system? And what to say if it isn't. */ runs(osabi: number, b: Uint8Array): boolean; name: string; how: string;
	/** The programs with which it starts, by path. */ own: Record<string, string>;
	/** What they are told, as a shell script. */ setup(g: { me: string; address?: string; disk: boolean; root: string }): string[];
	pack(e: Entry[]): Uint8Array;
	/** Programs that are there without a root. */ base(path: string): boolean;
	/** Folders that are there without a root, besides those where something is mounted. */ folders: Set<string>;
	/** The last file, by which the init sees that all have come. */ whole?: string;
	/** The files go to memory. */ inMemory: boolean;
}

// Two copies of busybox (hard links): the programs of the user's own shell scripts show as /bin/busybox, and these as /.rekernel/busybox.
const init = (console: string): string => `#!/bin/busybox sh
export PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin HOME=/ TERM=dumb
[ -e ${OWN}whole ] || { printf "\\036bad\\037" ; sleep 999999; }
B=${OWN}busybox; /bin/busybox ln /bin/busybox $B
$B mount -t devtmpfs devtmpfs /dev; $B mkdir -p /dev/pts /dev/shm /data /tmp /run
$B mount -t devpts devpts /dev/pts; $B mount -t tmpfs tmpfs /dev/shm; $B mount -t proc proc /proc; echo -1000 > /proc/self/oom_score_adj; $B mount -t sysfs sysfs /sys; $B chmod 1777 /tmp
$B stty -F /dev/${console} raw -echo
exec < /dev/${console} > /dev/${console} 2>&1
exec $B sh ${OWN}agent
`;
const AGENT = `B=${OWN}busybox W=${OWN}work
$B mkdir -p $W; $B mount -t tmpfs tmpfs $W # so that there is room for an answer when the root is full
frame() { printf '\\036%s\\037' "$*"; }
. ${OWN}setup
into() { echo 0 > /proc/self/oom_score_adj; if [ -n "$R" ]; then exec $B chroot $R /bin/sh -c "$1"; else exec /bin/sh -c "$1"; fi; }
serve() {
	$B base64 -d < $W/$1.in > $W/$1.sh
	(into "$($B cat $W/$1.sh)") < /dev/null > $W/$1.out 2>&1; c=$?
	[ -e $W/$1.out ] && [ -x $B ] || { frame lost $1; return; }
	$B base64 -w 1000 $W/$1.out | $B awk -v i=$1 '{ printf "\\036out %s %s\\037", i, $0; fflush() }'
	frame end $1 $c; $B rm -f $W/$1.*
}
if [ -n "$RUN" ]; then { (into "$RUN") < /dev/null; frame ran $?; } & fi
frame up
while read -r id text; do [ -d $W ] && [ -x $B ] || { frame lost $id; continue; }; echo "$text" > $W/$id.in; serve $id & done
`;
const linux = (console: string, disk: string): Guest => ({
	name: "Linux", how: "Go with CGO_ENABLED=0 GOOS=linux GOARCH=arm64, Rust with CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld and --target aarch64-unknown-linux-musl, C with zig cc -target aarch64-linux-musl -static", runs: (abi) => abi !== 9,
	folders: new Set("bin etc mnt root usr usr/bin usr/lib usr/sbin kw".split(" ").map((x) => `/${x}`)), own: { "/init": init(console), [`${OWN}agent`]: AGENT }, pack: cpio, base: (p) => p === "/bin/busybox", whole: `${OWN}whole`, inMemory: true,
	setup: (g) => [
		"$B ip link set lo up", `$B hostname ${q(g.me)}`,
		...(g.address ? [`$B ip addr add ${g.address}/24 dev eth0`, "$B ip link set eth0 up"] : []),
		...(g.disk ? [`$B mount -t ext4 -o noatime /dev/${disk} /data || frame bad "the disk doesn't mount as ext4"`] : []),
		...(g.root ? [`R=${g.root}`, `for d in dev proc sys data; do $B mkdir -p $R/$d; $B mount -o rbind /$d $R/$d; done; $B mkdir -p $R/tmp $R/run; $B chmod 1777 $R/tmp`] : ["R="]),
	],
});
/** In rekernel's own kernel, and in a Linux that nobody has changed. */
const LINUX = linux("hvc0", "wda");
export const WHOLE_LINUX = linux("ttyAMA0", "vda");
/** Its init and agent are on its own disk (kernels/freebsd/root), since FreeBSD starts from one. The files come as a tar archive on a second disk. */
export const FREEBSD: Guest = {
	name: "FreeBSD", how: "Go with CGO_ENABLED=0 GOOS=freebsd GOARCH=arm64", own: {}, pack: tar, base: () => false, inMemory: false,
	// Those that a mistake would hit. For any other folder tar says it, as the machine starts.
	folders: new Set("bin boot etc lib libexec media mnt net rescue root sbin usr usr/bin usr/include usr/lib usr/lib32 usr/libdata usr/libexec usr/local usr/obj usr/sbin usr/share usr/src usr/tests var var/db var/log var/run var/tmp".split(" ").map((x) => `/${x}`)),
	runs: (abi, b) => abi === 9 || (abi === 0 && new TextDecoder("latin1").decode(b.subarray(0, 4096)).includes("FreeBSD\0")),
	setup: (g) => [
		`$B hostname ${q(g.me)}`, "$B ifconfig lo0 inet 127.0.0.1/8 up", ...(g.address ? [`net ${g.address}`] : []), ...(g.disk ? ["disk /dev/vtbd2"] : []), ...(g.root ? [`inside ${g.root}`] : ["R="]),
	],
};
/** Where every machine mounts something. */
const MOUNTS = new Set(["/", "/dev", "/proc", "/sys", "/data", "/tmp", "/run"]);
const ELF: Record<number, string> = { 3: "32-bit x86", 40: "32-bit arm", 62: "x86-64", 243: "RISC-V" };
/** Says so before the boot if a program can't run: "not found" and "syntax error" is all that a shell would say. */
function runnable(path: string, b: Uint8Array, has: (path: string) => boolean, on: Guest): void {
	const how = `Build it for arm64 ${on.name}, linked statically: ${on.how}`;
	if (b.length < 64) return;
	const dv = new DataView(b.buffer, b.byteOffset, b.length), magic = dv.getUint32(0);
	if ([0xcffaedfe, 0xcafebabe, 0xfeedfacf].includes(magic)) throw new Error(`${path} is a macOS program, and the machine runs arm64 ${on.name}. ${how}`);
	if (magic === 0x0061736d) throw new Error(`${path} is a WebAssembly module. If rk-cc made it, put it into \`compiled\` and not into \`files\`. The machine runs arm64 ${on.name} otherwise`);
	if (dv.getUint16(0) === 0x4d5a) throw new Error(`${path} is a Windows program, and the machine runs arm64 ${on.name}. ${how}`);
	if (magic !== 0x7f454c46) return;
	const machine = dv.getUint16(18, true), type = dv.getUint16(16, true);
	if (machine !== 183) throw new Error(`${path} is ${/^[3x]/.test(ELF[machine] ?? "") ? "an" : "a"} ${ELF[machine] ?? `(ELF ${machine})`} program, and the machine runs arm64 ${on.name}. ${how}`.replace("an 32", "a 32"));
	if (!on.runs(b[7]!, b)) throw new Error(`${path} is a program for ${b[7] === 9 ? "FreeBSD" : "another system"}, and the machine runs arm64 ${on.name}. ${how}`);
	if (type !== 2 && type !== 3) return;
	const at = Number(dv.getBigUint64(32, true)), size = dv.getUint16(54, true), n = dv.getUint16(56, true);
	for (let i = 0; i < n && at + size * (i + 1) <= b.length; i++) if (dv.getUint32(at + size * i, true) === 3) {
		const o = Number(dv.getBigUint64(at + size * i + 8, true)), len = Number(dv.getBigUint64(at + size * i + 32, true)), loader = new TextDecoder().decode(b.subarray(o, o + len)).replace(/\0.*$/s, "");
		if (!has(loader)) throw new Error(`${path} needs shared libraries (${loader}), and the machine has none. ${how}. Or give the machine a \`root\` with the libraries in it, from docker export`);
	}
}
/** The archive with the user's files and the init, laid over the kernel's own small root. `unpacked`: the memory that its files take. `real`: where a path leads, if a file is there. `data`: the bytes of a file, by such a path. */
export function archive(g: GuestSpec): { bytes: Uint8Array; unpacked: number; real: (path: string) => string | undefined; data: (path: string) => Uint8Array | undefined } {
	if (g.root !== undefined && !(g.root instanceof Uint8Array)) throw new TypeError(`root takes the bytes of a tar archive and not ${typeof g.root === "string" ? "its name: readFileSync(...)" : typeof g.root}`);
	const on = g.system ?? LINUX, has = (p: string): boolean => g.root !== undefined || on === FREEBSD || Object.keys(g.files).includes(p);
	const alone = g.names.length === 1, hosts = `127.0.0.1 localhost\n${g.names.map((n, i) => `${addressOf(i)} ${n}\n`).join("")}`, me = g.names[g.me]!;
	const own = new Map<string, Entry>(), put = (path: string, data: Uint8Array | string, mode = 0o755): void => { own.set(path.replace(/^\/+/, ""), { path, mode: S.file | mode, data: bytesOf(data) }); };
	const root = g.root ? "/.root" : "", entries: Entry[] = g.root ? untar(g.root) : [];
	for (const e of entries) e.path = `.root/${e.path}`; // in place: links lead from entry to entry
	for (const e of entries) if (/(^|\/)bin\/(sh|dash|bash|busybox)$/.test(e.path) && e.data && (e.mode & 0o170000) === S.file) runnable(e.path.slice(5), e.data, () => true, on);
	if (g.root && !entries.some((e) => e.path === ".root/bin/sh" || e.path === ".root/usr/bin/sh")) throw new Error("the root has no /bin/sh, which starts the program");
	// Links in the root, such as /bin to /usr/bin, hold for the files that are added too.
	const byPath = new Map(entries.map((e) => [e.path.slice(5), e]));
	const follow = (path: string, whole: boolean, left = 40): string => {
		const parts = path.split("/").filter(Boolean);
		let at = "";
		for (const [i, x] of parts.entries()) {
			if (x === "..") { at = at.slice(0, at.lastIndexOf("/")); continue; }
			const e = byPath.get(`${at}/${x}`);
			if (left && e?.data && (e.mode & 0o170000) === S.link && (whole || i < parts.length - 1)) { const to = new TextDecoder().decode(e.data); return follow(`${to.startsWith("/") ? to : `${at}/${to}`}/${parts.slice(i + 1).join("/")}`, whole, left - 1); }
			at += `/${x}`;
		}
		return at || "/";
	};
	const setup = [
		...on.setup({ me, address: alone ? undefined : addressOf(g.me), disk: g.disk, root }),
		...Object.entries({ HOSTNAME: me, ...g.env }).map(([k, v]) => { if (!/^[A-Za-z_]\w*$/.test(k)) throw new Error(`not a name for an environment variable: ${k}`); return `export ${k}=${q(v)}`; }),
		`RUN=${q(g.run ?? "")}`,
	];
	for (const [path, text] of Object.entries(on.own)) put(path, text);
	put(`${OWN}setup`, `${setup.join("\n")}\n`);
	put(`${root}/etc/hosts`, hosts, 0o644);
	put(`${root}/etc/resolv.conf`, "", 0o644);
	for (const [path, f] of Object.entries(g.files)) {
		if (!path.startsWith("/")) throw new Error(`the path of a file in a machine starts with "/": ${path}`);
		if (path === "/init" || path.startsWith(OWN)) throw new Error(`${path} is rekernel's own. To start your program, use \`run\``);
		if (g.disk && path.startsWith("/data/")) throw new Error(`${path}: /data is the disk. Put the file elsewhere, and copy it in \`run\``);
		if (/^\/(dev|proc|sys)\//.test(path)) throw new Error(`${path}: ${path.slice(0, path.indexOf("/", 1))} is the kernel's own. Put the file elsewhere`);
		const { data, mode } = typeof f === "string" || f instanceof Uint8Array ? { data: f, mode: undefined } : f;
		runnable(path, bytesOf(data), has, on);
		// A file over a folder: the kernel leaves it out without a word.
		const at = follow(path, false), to = follow(path, true);
		if (path.endsWith("/") || MOUNTS.has(at) || (g.root ? (byPath.get(to)?.mode ?? 0) >> 12 === 4 || entries.some((e) => e.path.startsWith(`.root${to === "/" ? "" : to}/`)) : on.folders.has(at))) throw new Error(`${path} is a folder in the machine. A file needs a name in it: ${path.replace(/\/+$/, "")}/program`);
		put(root + at, data, mode);
	}
	for (const path of own.keys()) for (let i = path.indexOf("/"); i > 0; i = path.indexOf("/", i + 1)) if (own.has(path.slice(0, i))) throw new Error(`/${path.slice(0, i).replace(/^\.root\//, "")} can't be a file: /${path.replace(/^\.root\//, "")} makes it a folder`);
	// The kernel stops unpacking without a word when memory runs out. So the init comes first, and looks for what comes last.
	const all = [...own.values(), ...entries.filter((e) => !own.has(e.path)), ...(on.whole ? [{ path: on.whole, mode: S.file | 0o444 }] : [])];
	const there = new Set(all);
	// A file that takes the place of another one takes it from its other names, too, if that one had the data.
	return { bytes: on.pack(all.map((e) => (e.link && !there.has(e.link) ? { ...e, link: undefined } : e))), data: (path) => (own.get((root + path).slice(1)) ?? byPath.get(path))?.data, real: (path) => { const p = follow(path, true), has = (x: string): boolean => own.has((root + x).slice(1)) || (byPath.get(x)?.mode ?? 0) >> 12 === 8; return has(p) ? p : !g.root && on.base(p) ? p : undefined; }, unpacked: all.reduce((n, e) => n + Math.ceil((e.link ? 0 : e.data?.length ?? 0) / 4096) * 4096 + 1536, 0) };
}
/** A command for the init, as console input. */
export function command(id: number, script: string): string {
	let s = "";
	for (const b of enc.encode(script)) s += String.fromCharCode(b);
	return `${id} ${btoa(s)}\n`;
}
/** The longest command that fits in the console's buffer, in bytes. */
export const COMMAND_MAX = 2900;

/** Splits what comes from the console into lines of programs and frames of the init. Its state is plain data. */
export interface ConsoleState { line: string; frame: string | null }
export function split(s: ConsoleState, chunk: string, line: (text: string) => void, frame: (words: string[]) => void): void {
	for (const part of chunk.split(/([\x1e\x1f\n])/)) {
		if (part === "\x1e") s.frame = "";
		else if (part === "\x1f") { if (s.frame !== null) frame(s.frame.split(" ")); s.frame = null; }
		else if (s.frame !== null) s.frame += part;
		else if (part === "\n") { line(s.line.replace(/\r$/, "")); s.line = ""; }
		else s.line += part;
	}
}

/**
 * Where an ext4 image has its superblock, that of its journal and its mark of multiple mount protection, 1024 bytes each. They are written in place, with a
 * checksum over all of it, so a cut between their two sectors leaves a disk that doesn't mount. ext4 relies on disks that write 1024 bytes at once, and
 * most do. On one that doesn't, it would be the file system's fault and not that of the software under test.
 */
export function superblocks(b: Uint8Array): [number, number][] {
	const dv = new DataView(b.buffer, b.byteOffset, b.length);
	if (b.length < 2048 || dv.getUint16(1024 + 56, true) !== 0xef53) return [];
	// The superblock has a copy of the journal's inode: where its blocks are, as a list of extents.
	const at = 1024 + 0x10c, journal = (dv.getUint16(at + 12 + 6, true) * 2 ** 32 + dv.getUint32(at + 12 + 8, true)) * (1024 << dv.getUint32(1024 + 24, true));
	const mmp = dv.getUint32(1024 + 0x60, true) & 0x100 ? Number(dv.getBigUint64(1024 + 0x168, true)) * (1024 << dv.getUint32(1024 + 24, true)) : 0;
	return [1024, ...(dv.getUint16(at, true) === 0xf30a && !dv.getUint16(at + 6, true) && journal ? [journal] : []), ...(mmp ? [mmp] : [])].map((x) => [x, x + 1024]);
}
// An empty ext4 file system of 1 GiB: the pages that aren't zero (`node tools/blank.ts`, with mke2fs 1.47.0).
import { BLANK } from "./blank.ts";
export const DISK_BYTES = 2 ** 30;
let blank: Promise<Uint8Array> | undefined;
export const blankDisk = (): Promise<Uint8Array> => (blank ??= (async () => {
	const packed = Uint8Array.from(atob(BLANK.data), (c) => c.charCodeAt(0));
	const raw = new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
	const out = new Uint8Array((Math.max(...BLANK.pages) + 1) * 4096);
	BLANK.pages.forEach((p, i) => out.set(raw.subarray(i * 4096, (i + 1) * 4096), p * 4096));
	return out;
})());

// SPDX-License-Identifier: MIT
// What the demos share: their downloads, unpacking Debian packages, and running themselves again in a new process.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { zstdDecompressSync } from "node:zlib";

export const here = fileURLToPath(new URL("./", import.meta.url)), cache = `${here}.cache/`;
if (+process.versions.node.split(".")[0]! < 24) { console.error(`This needs Node 24 or later. This is Node ${process.versions.node}.`); process.exit(1); }
/** The kernel waits by suspending its WebAssembly stack (JSPI). The first releases of Node 24 have that behind a flag. */
export const flags = ["--disable-warning=ExperimentalWarning", ..."Suspending" in WebAssembly ? [] : ["--experimental-wasm-jspi"]];

/** Everything that isn't in this repository. */
const RELEASE = process.env.REKERNEL_RELEASE ?? "https://github.com/ivarvong/rekernel/releases/download/v0.1.0"; // with the kernel's source and licences beside it
const UBUNTU = "http://ports.ubuntu.com/ubuntu-ports/pool";
const DOWNLOADS = {
	kernel: { what: "Linux 7.3, compiled to WebAssembly (GPL-2.0)", MB: 11, sha256: "634cd6761a2212fa7b31ec9bf98522481e5b8c8ff62c3042d2295dff6e6a9c51",
		url: `${RELEASE}/rekernel-kernel-7.3.4-1.wasm` },
	etcd: { what: "etcd 3.4.30, Ubuntu 24.04's package for arm64", MB: 7.6, sha256: "2ab61c7c22f8fca56098680d100b48e97718f8e7d16680fb100c07ad216c42a5",
		url: `${UBUNTU}/universe/e/etcd/etcd-server_3.4.30-1build1_arm64.deb` },
	libc: { what: "Ubuntu 24.04's C library", MB: 2.8, sha256: "04d7cb73e608b41713b63ef915577f7f5d75e95b1b33174e82e05687fdb6cfaf",
		url: `${UBUNTU}/main/g/glibc/libc6_2.39-0ubuntu8_arm64.deb` },
	sqlite: { what: "SQLite 3.45.1, Ubuntu 24.04's library", MB: 0.7, sha256: "b71c08ea650c212b2c8fa5bbcef9957e5e85c8f5c484a85cfb8961a8271bf376",
		url: `${UBUNTU}/main/s/sqlite3/libsqlite3-0_3.45.1-1ubuntu2_arm64.deb` },
	"sqlite-shell": { what: "and its command-line shell", MB: 0.1, sha256: "a03dab0b9267cfedfcb3dd264157403124c3cd602dd8e69658f4f8d36dfe7794",
		url: `${UBUNTU}/main/s/sqlite3/sqlite3_3.45.1-1ubuntu2_arm64.deb` },
	readline: { what: "what the shell links to: readline,", MB: 0.2, sha256: "7f46b2f3ca588cd2f05d2cfb6844017309760b4201105cdfda4b339f9e6c69da",
		url: `${UBUNTU}/main/r/readline/libreadline8t64_8.2-4build1_arm64.deb` },
	tinfo: { what: "terminfo,", MB: 0.1, sha256: "e8d06277be81d0f6e7d49ce796a477a9fc88e755bf3048e0afe44fc14a310b72",
		url: `${UBUNTU}/main/n/ncurses/libtinfo6_6.4+20240113-1ubuntu2_arm64.deb` },
	zlib: { what: "and zlib", MB: 0.1, sha256: "66aaebb68401a88b4f70a5f48e1a516b611fdcaae15208d8aee677c556d2cf01",
		url: `${UBUNTU}/main/z/zlib/zlib1g_1.3.dfsg-3.1ubuntu2_arm64.deb` },
};
export type Download = keyof typeof DOWNLOADS;
export const sha256 = (...parts: (Uint8Array | string)[]): string => parts.reduce((h, p) => h.update(p), createHash("sha256")).digest("hex");

/** All at once, since several runs may do this at the same time. */
export function store(name: string, b: Uint8Array): string {
	mkdirSync(cache, { recursive: true });
	writeFileSync(`${cache}${name}.${process.pid}`, b);
	renameSync(`${cache}${name}.${process.pid}`, `${cache}${name}`);
	return `${cache}${name}`;
}

export async function get(name: Download): Promise<Uint8Array> {
	const d = DOWNLOADS[name], file = `${cache}${name}`;
	if (existsSync(file)) { const b = readFileSync(file); if (sha256(b) === d.sha256) return b; }
	console.log(`  ${d.MB.toFixed(1).padStart(4)} MB  ${d.what}`);
	const r = await fetch(d.url).catch((e: Error) => { throw new Error(`${d.url}: ${(e.cause as Error)?.message ?? e.message}`); });
	if (!r.ok) throw new Error(`${d.url}: HTTP ${r.status}`);
	const b = new Uint8Array(await r.arrayBuffer());
	if (sha256(b) !== d.sha256) throw new Error(`${d.url} is not the file this was written for: its SHA-256 is ${sha256(b)}`);
	store(name, b);
	return b;
}

/** Fetches what isn't here yet, before the runs start, so that they don't all do it. */
export async function fetchAll(...names: Download[]): Promise<void> {
	if (names.some((n) => !existsSync(`${cache}${n}`))) console.log("Fetching, once:");
	for (const n of names) await get(n);
}

/** One file of a Debian package: an `ar` archive that holds a zstd-compressed `tar`. */
export function fromDeb(deb: Uint8Array, path: string): Uint8Array {
	const text = (b: Uint8Array): string => Buffer.from(b).toString("latin1").replace(/[\0 ]+$/, "");
	for (let o = 8, size; o < deb.length; o += 60 + size + (size & 1)) {
		size = +text(deb.subarray(o + 48, o + 58));
		if (text(deb.subarray(o, o + 16)) !== "data.tar.zst") continue;
		const tar = zstdDecompressSync(deb.subarray(o + 60, o + 60 + size));
		for (let t = 0, n; t < tar.length; t += 512 + Math.ceil(n / 512) * 512) {
			n = parseInt(text(tar.subarray(t + 124, t + 136)) || "0", 8);
			if (text(tar.subarray(t, t + 100)) === path) return tar.subarray(t + 512, t + 512 + n);
		}
	}
	throw new Error(`no ${path} in the package`);
}

/** The package `name`'s shared library or loader, for the machine's /lib. */
export const lib = async (name: Download, file: string, as = file): Promise<{ path: string; data: Uint8Array; mode: number }> =>
	({ path: `lib/${as}`, data: fromDeb(await get(name), `./usr/lib/aarch64-linux-gnu/${file}`), mode: 0o755 });

export const arg = (k: string, d: string): string => process.argv.slice(3).find((a) => a.startsWith(`${k}=`))?.slice(k.length + 1) ?? d;
export const has = (k: string): boolean => process.argv.slice(3).includes(k);

/** Runs `script` in a new process, shows what it prints, and returns that. */
export const child = (script: string, ...args: string[]): Promise<string> => new Promise((ok, no) => {
	const p = spawn(process.execPath, [...flags, script, ...args], { stdio: ["ignore", "pipe", "inherit"] });
	let out = "";
	p.stdout.on("data", (d) => { out += d; process.stdout.write(d); });
	p.on("close", (code) => (code ? no(new Error(`the run ended with ${code}`)) : ok(out)));
});

/** The states printed in README.md, to compare with. */
export const known = (): Set<string> => new Set(readFileSync(`${here}README.md`, "utf8").match(/(?<=state )\w{64}/g));

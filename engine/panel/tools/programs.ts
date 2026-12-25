// SPDX-License-Identifier: MIT
// Makes the packs of programs that the page puts into its machines: unchanged files from Alpine's packages, and our own two from guest/.
//   node tools/programs.ts OUT [FOLDER WITH THE PACKAGES]
// Without a folder it downloads the packages. Alpine deletes a package from its server when a newer one comes, so keep the files.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { untar } from "../../library/src/guest.ts";
import { pack } from "../src/pack.ts";

const FROM = "https://dl-cdn.alpinelinux.org/alpine/v3.23", SUMS: Record<string, string> = {
	"musl-1.2.5-r24.apk": "d7043c549029c98d438e9bc94213b006e5c88540eb58d1f5b0f0d1d56dbf9c98",
	"sqlite-3.54.1-r1.apk": "6538bee98717bad8fbae0b204fef6cf72a8c6597fc8540ad338447433c76d60c",
	"valkey-9.0.9-r0.apk": "b22e2a29041e16f304c1b110ae1b88dd25e976b2c41b8c4a134cc31dff207c02",
	"valkey-cli-9.0.9-r0.apk": "1209278828436e1f6969534b00271b541fd668ed2e013c3e8b7721abefc87356",
	"libcrypto3-3.5.10-r0.apk": "233e91c5384879545d29a74188591e6e8022936715703ca5bbb39035ef821650",
	"libssl3-3.5.10-r0.apk": "ff7acc47c314b825b88f64b9dcbb79fa59d679bca04a27bb311412adb9b0863b",
};
/** By pack: package, its part of the server, and the files taken from it, with their paths in the machine. */
const PACKS: Record<string, { apk: string; part: "main" | "community"; files: Record<string, string> }[]> = {
	musl: [{ apk: "musl-1.2.5-r24.apk", part: "main", files: { "/lib/ld-musl-aarch64.so.1": "lib/ld-musl-aarch64.so.1" } }],
	sqlite: [{ apk: "sqlite-3.54.1-r1.apk", part: "main", files: { "/usr/bin/sqlite3": "usr/bin/sqlite3" } }],
	valkey: [
		{ apk: "valkey-9.0.9-r0.apk", part: "main", files: { "/usr/bin/valkey-server": "usr/bin/valkey-server" } },
		{ apk: "valkey-cli-9.0.9-r0.apk", part: "main", files: { "/usr/bin/valkey-cli": "usr/bin/valkey-cli" } },
		{ apk: "libcrypto3-3.5.10-r0.apk", part: "main", files: { "/usr/lib/libcrypto.so.3": "usr/lib/libcrypto.so.3" } },
		{ apk: "libssl3-3.5.10-r0.apk", part: "main", files: { "/usr/lib/libssl.so.3": "usr/lib/libssl.so.3" } },
	],
};
const [out, folder] = process.argv.slice(2);
if (!out) { console.error("node tools/programs.ts OUT [FOLDER WITH THE PACKAGES]"); process.exit(2); }
mkdirSync(out, { recursive: true });
const own = mkdtempSync(join(tmpdir(), "panel-"));
execFileSync("bash", [fileURLToPath(new URL("../guest/build.sh", import.meta.url)), own], { stdio: "inherit" });
const save = (name: string, files: Record<string, Uint8Array>): void => { const b = gzipSync(pack(files), { level: 9 }); writeFileSync(join(out, `${name}.pack.gz`), b); console.log(`${name}: ${Object.keys(files).join(", ")}, ${(b.length / 1e6).toFixed(2)} MB`); };
for (const [name, parts] of Object.entries(PACKS)) {
	const files: Record<string, Uint8Array> = {};
	for (const { apk, part, files: want } of parts) {
		const here = folder && join(folder, apk);
		let b: Buffer;
		if (here && existsSync(here)) b = readFileSync(here);
		else { const r = await fetch(`${FROM}/${part}/aarch64/${apk}`); if (!r.ok) throw new Error(`${apk}: ${r.status}. Alpine may have a newer one by now. Give a folder that has this one`); b = Buffer.from(await r.arrayBuffer()); }
		if (createHash("sha256").update(b).digest("hex") !== SUMS[apk]) throw new Error(`${apk} isn't the file that this page was made with`);
		const inside = new Map(untar(gunzipSync(b)).map((e) => [e.path, e.data]));
		for (const [to, from] of Object.entries(want)) { const d = inside.get(from); if (!d) throw new Error(`${apk} has no ${from}`); files[to] = d; }
	}
	if (name === "sqlite") files["/usr/lib/libreadline.so.8"] = readFileSync(join(own, "libreadline.so.8"));
	save(name, files);
}
save("panel", { "/usr/lib/panel/pty": readFileSync(join(own, "pty")) });

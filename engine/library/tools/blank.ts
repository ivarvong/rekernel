// SPDX-License-Identifier: MIT
// Writes src/blank.ts: an empty ext4 file system of 1 GiB, as the few pages that aren't zero. Needs mke2fs. The same version of it writes the same bytes.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { deflateSync } from "node:zlib";

const dir = mkdtempSync(`${tmpdir()}/blank-`), f = `${dir}/ext4.img`;
writeFileSync(f, ""); truncateSync(f, 2 ** 30);
execFileSync("mke2fs", ["-q", "-F", "-t", "ext4", "-b", "4096", "-i", "65536", "-U", "6a6b6c6d-0000-4000-8000-000000000001", "-O", "sparse_super2,^resize_inode,^huge_file,metadata_csum",
	"-E", "hash_seed=6a6b6c6d-0000-4000-8000-000000000002,num_backup_sb=0,packed_meta_blocks=1,lazy_itable_init=1,lazy_journal_init=1,root_owner=0:0", "-J", "size=8", f], { env: { ...process.env, E2FSPROGS_FAKE_TIME: "1800000000" } });
const b = readFileSync(f), pages = Array.from({ length: b.length / 4096 }, (_, i) => i).filter((i) => b.subarray(i * 4096, (i + 1) * 4096).some((x) => x));
rmSync(dir, { recursive: true });
const data = deflateSync(Buffer.concat(pages.map((i) => b.subarray(i * 4096, (i + 1) * 4096))), { level: 9 }).toString("base64");
writeFileSync(new URL("../src/blank.ts", import.meta.url), `// SPDX-License-Identifier: MIT\n// Made by tools/blank.ts.\nexport const BLANK = { pages: ${JSON.stringify(pages)}, data: "${data}" };\n`);
console.log(`${pages.length} pages, ${data.length} characters`);

#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Checks relative links and heading anchors in every tracked or new Markdown file. No network access.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const list = (...a) => execFileSync("git", ["-C", root, "ls-files", "-z", ...a], { encoding: "utf8", maxBuffer: 1 << 26 }).split("\0").filter(Boolean);
// Files git ignores do not count as link targets: they would be missing from a clone.
const files = new Set([...list("--cached", "--others", "--exclude-standard")].filter((f) => fs.existsSync(path.join(root, f))));
const dirs = new Set(["."]);
for (const f of files) for (let d = path.dirname(f); d !== "."; d = path.dirname(d)) dirs.add(d);

const stripCode = (s) => s.replace(/^(```|~~~)[\s\S]*?^\1\s*$/gm, (m) => m.replace(/[^\n]/g, ""));
function anchors(file) {
  const seen = new Map(), out = new Set();
  const text = stripCode(fs.readFileSync(path.join(root, file), "utf8"));
  for (const m of text.matchAll(/^#{1,6}\s+(.+?)\s*#*$/gm)) {
    const s = m[1].replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").toLowerCase().replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, "").replace(/ /g, "-");
    const n = seen.get(s) ?? 0; seen.set(s, n + 1); out.add(n ? `${s}-${n}` : s);
  }
  for (const m of text.matchAll(/<a (?:id|name)="([^"]+)"/g)) out.add(m[1]);
  return out;
}

let checked = 0; const bad = [];
for (const f of [...files].filter((x) => x.endsWith(".md")).sort()) {
  const text = stripCode(fs.readFileSync(path.join(root, f), "utf8")).replace(/`[^`\n]*`/g, (m) => "x".repeat(m.length));
  const targets = [...text.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g), ...text.matchAll(/^\[[^\]]+\]:\s+(\S+)/gm)];
  for (const m of targets) {
    if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(m[1])) continue;
    checked++;
    const [p, hash] = decodeURIComponent(m[1]).split("#");
    const target = p ? path.normalize(path.join(path.dirname(f), p)).replace(/\/$/, "") : f;
    const where = `${f}:${text.slice(0, m.index).split("\n").length}`;
    if (!files.has(target) && !dirs.has(target)) bad.push(`${where}: missing ${m[1]}`);
    else if (hash && target.endsWith(".md") && !anchors(target).has(hash)) bad.push(`${where}: no heading #${hash} in ${target}`);
  }
}
if (bad.length) { console.error(bad.join("\n")); process.exit(1); }
console.log(`${checked} relative links OK`);

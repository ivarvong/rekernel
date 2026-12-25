// SPDX-License-Identifier: MIT
// Inside the machine: a Node that has loaded what tests need and waits for the name of a test file. The snapshot is taken here, so each file
// gets a copy of this process, still without a test in it.
import { openSync, readFileSync, readSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { setFlagsFromString } from "node:v8";
// What tests often use. Whatever is loaded here, no test file has to wait for.
import "node:assert/strict";
import "node:child_process";
import "node:crypto";
import "node:fs/promises";
import "node:http";
import "node:stream/promises";
import "node:test";
import "node:test/reporters";
import "node:timers/promises";
import { pathToFileURL } from "node:url";

const { emitWarning } = process;
process.emitWarning = () => {};
stripTypeScriptTypes("let a: number"); // loads the compiler for .ts files
await new Promise((r) => setImmediate(r)); // a warning is told a little later
process.emitWarning = emitWarning;
await import("/ci/empty.mjs"); // and the loader of modules

console.log("node-ci: ready");
const file = readFileSync("/tmp/go", "utf8").trim();

// Math.random() takes its start at the first call. Without this, all copies would share the one of the process that they are copies of.
const luck = Buffer.alloc(4);
readSync(openSync("/dev/urandom"), luck);
setFlagsFromString(`--random-seed=${1 + (luck.readUInt32LE() >>> 2)}`);

process.argv.splice(1, process.argv.length, file);
await import(pathToFileURL(file));

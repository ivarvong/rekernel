import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { autosave, load, save } from "../src/settings.js";

const file = join(await mkdtemp(join(tmpdir(), "settings-")), "settings.json");

test("keeps what was saved", async () => {
	await save(file, { theme: "light" });
	assert.deepEqual(await load(file), { theme: "light" });
});
test("saves by itself after a change", async () => {
	const change = autosave(file);
	change({ theme: "dark" });
	await sleep(15); // it saves after 10 ms, so this should do
	assert.deepEqual(await load(file), { theme: "dark" });
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { duration } from "../src/settings.js";

test("reads durations", () => {
	assert.equal(duration("2 days"), 172_800_000);
	assert.equal(duration("1h"), 3_600_000);
});
test("refuses other words", () => assert.throws(() => duration("soon"), TypeError));

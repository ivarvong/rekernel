import assert from "node:assert/strict";
import { test } from "node:test";
import { duration } from "../src/settings.js";

type Plan = { name: string; lasts: string };
const plans: Plan[] = [{ name: "trial", lasts: "14 days" }, { name: "year", lasts: "1 year" }];

for (const p of plans) test(`${p.name} has an end`, () => assert.ok(duration(p.lasts) > 0));

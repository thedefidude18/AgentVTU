import assert from "node:assert/strict";
import test from "node:test";
import { fromDataSuffix } from "@celo/attribution-tags";
import { appendCeloAttribution } from "../src/celo-attribution.js";

const code = "celo_84584378579e";
const data = "0x095ea7b3" + "0".repeat(64);

test("adds the assigned Celo attribution code to transaction calldata", () => {
  const tagged = appendCeloAttribution(data, code);
  assert.deepEqual(fromDataSuffix(tagged)?.codes, [code]);
});

test("refuses missing, malformed, or already-tagged calldata", () => {
  assert.throws(() => appendCeloAttribution(data, ""), /not configured/);
  assert.throws(() => appendCeloAttribution("0x123", code), /malformed/);
  assert.throws(() => appendCeloAttribution(appendCeloAttribution(data, code), code), /already has an attribution/);
});

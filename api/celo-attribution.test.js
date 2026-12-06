import assert from "node:assert/strict";
import test from "node:test";
import { getCeloAttributionSuffix } from "./_celo-attribution.js";
import { HttpError } from "./_shared.js";

test("does not invent an attribution code when hackathon config is missing", () => {
  const previous = process.env.CELO_ATTRIBUTION_TAG;
  delete process.env.CELO_ATTRIBUTION_TAG;
  try {
    assert.throws(
      () => getCeloAttributionSuffix(),
      (error) => error instanceof HttpError && error.code === "CELO_ATTRIBUTION_NOT_CONFIGURED",
    );
  } finally {
    if (previous == null) delete process.env.CELO_ATTRIBUTION_TAG;
    else process.env.CELO_ATTRIBUTION_TAG = previous;
  }
});

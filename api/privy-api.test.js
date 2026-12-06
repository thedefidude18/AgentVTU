import assert from "node:assert/strict";
import test from "node:test";
import { getPrivyApiHeaders } from "../src/privy-api.js";

test("builds API headers from the provided Privy identity token", async () => {
  const headers = await getPrivyApiHeaders(async () => "access-token", "identity-token", true);

  assert.deepEqual(headers, {
    Authorization: "Bearer access-token",
    "X-Privy-Identity-Token": "identity-token",
    "Content-Type": "application/json",
  });
});

test("rejects API requests without both Privy tokens", async () => {
  await assert.rejects(getPrivyApiHeaders(async () => "access-token", null), /sign-in session expired/);
  await assert.rejects(getPrivyApiHeaders(async () => null, "identity-token"), /sign-in session expired/);
});

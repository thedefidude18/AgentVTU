import assert from "node:assert/strict";
import test from "node:test";
import { HttpError } from "./_shared.js";
import handler, { normalizeReferralCode } from "./referrals.js";

test("normalizes referral codes without changing their identity", () => {
  assert.equal(normalizeReferralCode(" av-a1b2c3d4e5f6 "), "AV-A1B2C3D4E5F6");
});

test("rejects malformed or incomplete referral codes", () => {
  for (const value of ["", "AV-1234", "AV-GGGGGGGGGGGG", "OTHER-A1B2C3D4E5F6", null]) {
    assert.throws(
      () => normalizeReferralCode(value),
      (error) => error instanceof HttpError && error.code === "INVALID_REFERRAL_CODE",
    );
  }
});

test("referral API does not expose account codes without Privy authentication", async () => {
  const response = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    end(body) { this.body = body; },
  };
  await handler({ method: "GET", headers: {}, url: "/api/referrals" }, response);
  assert.equal(response.statusCode, 401);
  assert.equal(JSON.parse(response.body).code, "AUTH_REQUIRED");
});

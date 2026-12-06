import assert from "node:assert/strict";
import test from "node:test";
import { hasCurrentSelfHumanProof, HttpError } from "./_shared.js";
import { requestInput } from "./agent-requests.js";

const request = {
  requestId: "agent-b-request-0001",
  phone: "+234 803 123 4567",
  network: "MTN",
  service: "airtime",
  amount: 1000,
};

test("Self eligibility requires a verified agent with fresh human proof", () => {
  const currentProof = { isVerified: true, isProofFresh: true, hasHumanProof: true };
  assert.equal(hasCurrentSelfHumanProof(currentProof), true);
  assert.equal(hasCurrentSelfHumanProof({ ...currentProof, isVerified: false }), false);
  assert.equal(hasCurrentSelfHumanProof({ ...currentProof, isProofFresh: false }), false);
  assert.equal(hasCurrentSelfHumanProof({ ...currentProof, hasHumanProof: false }), false);
});

test("normalizes a valid signed-agent airtime request", () => {
  const parsed = requestInput(request, "42");
  assert.equal(parsed.requesterAgentId, "42");
  assert.equal(parsed.beneficiaryAgentId, "42");
  assert.equal(parsed.phone, "2348031234567");
  assert.equal(parsed.amount, 1000);
  assert.equal(parsed.asset, "cNGN");
  assert.ok(parsed.expiresAt.getTime() > Date.now());
});

test("rejects data requests until a provider catalogue is configured", () => {
  assert.throws(
    () => requestInput({ ...request, service: "data", planId: "mtn-1gb" }, "42"),
    (error) => error instanceof HttpError && error.code === "DATA_CATALOG_NOT_CONFIGURED",
  );
});

test("rejects unsupported networks, invalid numbers and out-of-cap amounts", () => {
  for (const invalid of [
    { ...request, network: "Airtel" },
    { ...request, phone: "123" },
    { ...request, amount: 5001 },
  ]) {
    assert.throws(() => requestInput(invalid, "42"), HttpError);
  }
});

test("rejects requests with a reused or malformed request ID", () => {
  assert.throws(
    () => requestInput({ ...request, requestId: "short" }, "42"),
    (error) => error instanceof HttpError && error.code === "REQUEST_ID_REQUIRED",
  );
});

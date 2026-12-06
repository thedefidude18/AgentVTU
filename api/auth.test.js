import assert from "node:assert/strict";
import test from "node:test";
import handler from "./auth.js";

function responseStub() {
  return {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    end(body) { this.body = body; },
  };
}

test("wallet auth requires the configured origin before issuing a challenge", async () => {
  const previousOrigin = process.env.APP_ORIGIN;
  const previousSecret = process.env.WALLET_SESSION_SECRET;
  process.env.APP_ORIGIN = "https://agentvtu.example";
  process.env.WALLET_SESSION_SECRET = "unit-test-wallet-auth-secret-32-bytes";
  const response = responseStub();
  try {
    await handler({
      method: "POST",
      headers: { origin: "https://attacker.example" },
      body: { action: "challenge", address: "0x1111111111111111111111111111111111111111" },
    }, response);
    assert.equal(response.statusCode, 403);
    assert.equal(JSON.parse(response.body).code, "ORIGIN_INVALID");
  } finally {
    if (previousOrigin == null) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = previousOrigin;
    if (previousSecret == null) delete process.env.WALLET_SESSION_SECRET;
    else process.env.WALLET_SESSION_SECRET = previousSecret;
  }
});

test("wallet auth rejects a challenge when its session secret is not configured", async () => {
  const previousOrigin = process.env.APP_ORIGIN;
  const previousSecret = process.env.WALLET_SESSION_SECRET;
  process.env.APP_ORIGIN = "https://agentvtu.example";
  delete process.env.WALLET_SESSION_SECRET;
  const response = responseStub();
  try {
    await handler({
      method: "POST",
      headers: { origin: "https://agentvtu.example" },
      body: { action: "challenge", address: "0x1111111111111111111111111111111111111111" },
    }, response);
    assert.equal(response.statusCode, 503);
    assert.equal(JSON.parse(response.body).code, "WALLET_AUTH_NOT_CONFIGURED");
  } finally {
    if (previousOrigin == null) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = previousOrigin;
    if (previousSecret == null) delete process.env.WALLET_SESSION_SECRET;
    else process.env.WALLET_SESSION_SECRET = previousSecret;
  }
});

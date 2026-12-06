import test from "node:test";
import assert from "node:assert/strict";
import handler, { decryptSessionToken, encryptSessionToken, parseRegistrationNetwork } from "./agent-registration.js";

test("encrypts Self bearer tokens at rest and decrypts them for status polling", () => {
  const previousKey = process.env.SELF_REGISTRATION_ENCRYPTION_KEY;
  process.env.SELF_REGISTRATION_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  try {
    const token = "self-session-bearer-token";
    const encrypted = encryptSessionToken(token);
    assert.notEqual(encrypted, token);
    assert.equal(decryptSessionToken(encrypted), token);
    assert.throws(() => decryptSessionToken(encrypted.slice(0, -2) + "xx"));
  } finally {
    if (previousKey == null) delete process.env.SELF_REGISTRATION_ENCRYPTION_KEY;
    else process.env.SELF_REGISTRATION_ENCRYPTION_KEY = previousKey;
  }
});

test("returns a JSON 401 when registration status is requested without a wallet session", async () => {
  const previousDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL ||= "postgresql://test:test@127.0.0.1:1/test";
  const response = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    end(body) { this.body = body; },
  };
  try {
    await handler({ method: "GET", headers: {}, url: "/api/agent-registration" }, response);
    assert.equal(response.statusCode, 401);
    assert.equal(JSON.parse(response.body).code, "AUTH_REQUIRED");
  } finally {
    if (previousDatabaseUrl == null) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
  }
});

test("supports a separate testnet registration without changing the mainnet default", () => {
  assert.equal(parseRegistrationNetwork(undefined), "mainnet");
  assert.equal(parseRegistrationNetwork("testnet"), "testnet");
  assert.throws(() => parseRegistrationNetwork("sepolia"), /mainnet or testnet/);
});

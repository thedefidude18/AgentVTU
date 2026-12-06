import assert from "node:assert/strict";
import test from "node:test";
import { privateKeyToAccount } from "viem/accounts";
import { buyAirtimeWithAltanaSession, hasCngnDailyCap } from "../scripts/altana-airtime-client.js";

test("Altana checkout refuses a session key that is not the Self agent key", async () => {
  const selfAccount = privateKeyToAccount("0x" + "0".repeat(63) + "1");
  const otherAccount = privateKeyToAccount("0x" + "0".repeat(63) + "2");
  let requestSent = false;
  const agent = {
    address: selfAccount.address,
    getInfo: async () => ({ isVerified: true, hasHumanProof: true, isProofFresh: true }),
    fetch: async () => { requestSent = true; },
    signRequest: async () => { requestSent = true; return {}; },
  };
  const session = {
    walletAddress: "0x1111111111111111111111111111111111111111",
    publicKey: otherAccount.publicKey,
    signer: {},
    expiry: Math.floor(Date.now() / 1000) + 3600,
  };

  await assert.rejects(() => buyAirtimeWithAltanaSession({
    agent,
    session,
    apiBase: "https://agentvtu.example",
    phone: "08031234567",
    amount: 1000,
  }), /same signing key as the verified Self Agent ID/);
  assert.equal(requestSent, false);
});

test("Altana checkout requires a bounded daily cNGN session cap", () => {
  const cngn = "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f";
  assert.equal(hasCngnDailyCap({
    permissions: { spend: [{ token: cngn, period: "day", limit: 5_000_000_000n }] },
  }), true);
  assert.equal(hasCngnDailyCap({
    permissions: { spend: [{ token: cngn, period: "hour", limit: 1_000_000_000n }] },
  }), false);
  assert.equal(hasCngnDailyCap({
    permissions: { spend: [{ token: cngn, period: "day", limit: 5_000_000_001n }] },
  }), false);
});

test("Altana checkout rejects a non-matching cap before checking identity or sending a request", async () => {
  const selfAccount = privateKeyToAccount("0x" + "0".repeat(63) + "1");
  let identityChecked = false;
  let requestSent = false;
  const agent = {
    address: selfAccount.address,
    getInfo: async () => { identityChecked = true; return {}; },
    fetch: async () => { requestSent = true; },
  };
  const session = {
    walletAddress: "0x1111111111111111111111111111111111111111",
    publicKey: selfAccount.publicKey,
    signer: {},
    expiry: Math.floor(Date.now() / 1000) + 3600,
    permissions: {
      spend: [{
        token: "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f",
        period: "day",
        limit: 4_000_000_000n,
      }],
    },
  };

  await assert.rejects(() => buyAirtimeWithAltanaSession({
    agent,
    session,
    apiBase: "https://agentvtu.example",
    phone: "08031234567",
    amount: 1000,
  }), /daily cNGN cap of exactly ₦5,000/);
  assert.equal(identityChecked, false);
  assert.equal(requestSent, false);
});

test("Altana checkout returns the signed agent's successful order", async () => {
  const selfAccount = privateKeyToAccount("0x" + "0".repeat(63) + "1");
  let request;
  const agent = {
    address: selfAccount.address,
    getInfo: async () => ({ isVerified: true, hasHumanProof: true, isProofFresh: true }),
    fetch: async (_url, options) => {
      request = options;
      return new Response(JSON.stringify({ order: { id: "order-123", status: "delivered" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  };
  const session = {
    walletAddress: "0x1111111111111111111111111111111111111111",
    publicKey: selfAccount.publicKey,
    signer: {},
    expiry: Math.floor(Date.now() / 1000) + 3600,
    permissions: {
      spend: [{
        token: "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f",
        period: "day",
        limit: 5_000_000_000n,
      }],
    },
  };

  const order = await buyAirtimeWithAltanaSession({
    agent,
    session,
    apiBase: "https://agentvtu.example",
    phone: "08031234567",
    amount: 1000,
  });
  assert.deepEqual(order, { id: "order-123", status: "delivered" });
  assert.equal(request.method, "POST");
  assert.equal(JSON.parse(request.body).network, "MTN");
  assert.equal(JSON.parse(request.body).walletAddress, session.walletAddress);
});

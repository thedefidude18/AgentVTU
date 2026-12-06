import assert from "node:assert/strict";
import test from "node:test";
import { ACTIVE_CAP_STATES, matchesSelfAgentPublicKey, validatePaymentPayload } from "./airtime.js";
import {
  matchesTestnetAirtimeRegistration,
  parseAirtimeAgentNetwork,
  paymentRequired,
} from "./_shared.js";
import { privateKeyToAccount } from "viem/accounts";

test("provider-failed orders still consume the daily spend cap after settlement", () => {
  assert.ok(ACTIVE_CAP_STATES.includes("failed"));
  assert.ok(ACTIVE_CAP_STATES.includes("delivered"));
  assert.ok(!ACTIVE_CAP_STATES.includes("blocked"));
  assert.ok(!ACTIVE_CAP_STATES.includes("expired"));
});

test("cNGN payment requirements specify the mainnet Permit2 rail", () => {
  const challenge = paymentRequired(
    { amount_ngn: 1000, phone: "08031234567" },
    {
      network: "eip155:42220",
      asset: "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f",
      payTo: "0x1111111111111111111111111111111111111111",
      decimals: 6,
      name: "cNGN",
      version: "1",
      assetTransferMethod: "permit2",
    },
  );

  assert.equal(challenge.accepts[0].amount, "1000000000");
  assert.deepEqual(challenge.accepts[0].extra, {
    name: "cNGN",
    version: "1",
    assetTransferMethod: "permit2",
  });
});

test("payment validation recognizes the Altana-compatible Permit2 payer and rejects rail substitution", () => {
  const walletAddress = "0x2222222222222222222222222222222222222222";
  const challenge = paymentRequired(
    { amount_ngn: 1000, phone: "08031234567" },
    {
      network: "eip155:42220",
      asset: "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f",
      payTo: "0x1111111111111111111111111111111111111111",
      decimals: 6,
      name: "cNGN",
      version: "1",
      assetTransferMethod: "permit2",
    },
  );
  const payload = {
    x402Version: 2,
    accepted: challenge.accepts[0],
    payload: {
      permit2Authorization: { from: walletAddress },
      signature: "0x01",
    },
  };

  assert.equal(validatePaymentPayload(payload, challenge, walletAddress.toLowerCase()), true);
  assert.equal(validatePaymentPayload(payload, challenge, "0x3333333333333333333333333333333333333333"), false);
  assert.equal(validatePaymentPayload({
    ...payload,
    accepted: {
      ...payload.accepted,
      extra: { ...payload.accepted.extra, assetTransferMethod: "eip3009" },
    },
  }, challenge, walletAddress.toLowerCase()), false);
});

test("Altana session public key must match the verified Self agent address", () => {
  const account = privateKeyToAccount("0x" + "0".repeat(63) + "1");
  assert.equal(matchesSelfAgentPublicKey(account.publicKey, account.address), true);
  assert.equal(matchesSelfAgentPublicKey(account.publicKey, "0x" + "22".repeat(20)), false);
  assert.equal(matchesSelfAgentPublicKey("not-a-public-key", account.address), false);
});

test("airtime accepts only a current testnet proof linked to a completed registration for the same wallet", () => {
  const wallet = "0x2222222222222222222222222222222222222222";
  const address = "0x3333333333333333333333333333333333333333";
  const registration = {
    wallet_address: wallet,
    agent_address: address,
    agent_id: "10306",
    stage: "completed",
    network: "testnet",
  };
  const agent = {
    walletAddress: wallet,
    agentAddress: address,
    agentId: "10306",
    network: "testnet",
    isVerified: true,
    isProofFresh: true,
    hasHumanProof: true,
  };

  assert.equal(matchesTestnetAirtimeRegistration(registration, agent, wallet), true);
  assert.equal(matchesTestnetAirtimeRegistration({ ...registration, stage: "qr-ready" }, agent, wallet), false);
  assert.equal(matchesTestnetAirtimeRegistration({ ...registration, network: "mainnet" }, agent, wallet), false);
  assert.equal(matchesTestnetAirtimeRegistration(registration, { ...agent, hasHumanProof: false }, wallet), false);
  assert.equal(matchesTestnetAirtimeRegistration(registration, agent, "0x4444444444444444444444444444444444444444"), false);
});

test("airtime Self verification defaults to Mainnet and rejects unknown networks", () => {
  assert.equal(parseAirtimeAgentNetwork(undefined), "mainnet");
  assert.equal(parseAirtimeAgentNetwork("testnet"), "testnet");
  assert.throws(() => parseAirtimeAgentNetwork("sepolia"), /must be mainnet or testnet/);
});

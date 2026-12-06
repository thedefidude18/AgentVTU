import assert from "node:assert/strict";
import test from "node:test";
import { ACTIVE_CAP_STATES, matchesSelfAgentPublicKey, validatePaymentPayload } from "./airtime.js";
import {
  isDistinctDirectPaymentRecipient,
  validateTaggedCngnTransfer,
} from "./_direct-airtime-payment.js";
import {
  getCeloDirectPaymentConfig,
  matchesTestnetAirtimeRegistration,
  parseAirtimeAgentNetwork,
  paymentRequired,
} from "./_shared.js";
import { appendCeloAttribution } from "../src/celo-attribution.js";
import { encodeAbiParameters, encodeEventTopics, encodeFunctionData, parseAbi } from "viem";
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

test("direct airtime payment configuration does not require the x402 facilitator or advertise Permit2", () => {
  const names = ["X402_NETWORK", "X402_API_KEY", "X402_PAY_TO", "X402_CNGN_ASSET", "X402_CNGN_DECIMALS"];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  process.env.X402_NETWORK = "eip155:42220";
  delete process.env.X402_API_KEY;
  process.env.X402_PAY_TO = "0x1111111111111111111111111111111111111111";
  process.env.X402_CNGN_ASSET = "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f";
  process.env.X402_CNGN_DECIMALS = "6";

  try {
    const config = getCeloDirectPaymentConfig();
    const challenge = paymentRequired({ amount_ngn: 100, phone: "08031234567" }, config);
    assert.equal(config.apiKey, undefined);
    assert.deepEqual(challenge.accepts[0].extra, { name: "cNGN", version: "1" });
  } finally {
    for (const name of names) {
      if (previous[name] == null) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
});

test("direct airtime payment recipient must differ from the payer wallet", () => {
  const payer = "0x2222222222222222222222222222222222222222";
  assert.equal(isDistinctDirectPaymentRecipient("0x1111111111111111111111111111111111111111", payer), true);
  assert.equal(isDistinctDirectPaymentRecipient(payer.toUpperCase(), payer), false);
  assert.equal(isDistinctDirectPaymentRecipient("", payer), false);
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

test("direct airtime payment must be a successful exact Celo transfer carrying the assigned attribution", () => {
  const walletAddress = "0x2222222222222222222222222222222222222222";
  const payTo = "0x1111111111111111111111111111111111111111";
  const tokenAddress = "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f";
  const attributionCode = "celo_84584378579e";
  const amount = 1000000000n;
  const transferAbi = parseAbi([
    "function transfer(address to, uint256 amount) returns (bool)",
    "event Transfer(address indexed from, address indexed to, uint256 value)",
  ]);
  const calldata = encodeFunctionData({
    abi: transferAbi,
    functionName: "transfer",
    args: [payTo, amount],
  });
  const transaction = {
    chainId: 42220,
    from: walletAddress,
    to: tokenAddress,
    value: 0n,
    input: appendCeloAttribution(calldata, attributionCode),
  };
  const receipt = {
    status: "success",
    logs: [{
      address: tokenAddress,
      topics: encodeEventTopics({
        abi: transferAbi,
        eventName: "Transfer",
        args: { from: walletAddress, to: payTo },
      }),
      data: encodeAbiParameters([{ type: "uint256" }], [amount]),
    }],
  };
  const expected = { walletAddress, payTo, tokenAddress, amount, attributionCode };

  assert.equal(validateTaggedCngnTransfer(transaction, receipt, expected), true);
  assert.equal(validateTaggedCngnTransfer({ ...transaction, input: calldata }, receipt, expected), false);
  assert.equal(validateTaggedCngnTransfer({ ...transaction, chainId: 11155111 }, receipt, expected), false);
  assert.equal(validateTaggedCngnTransfer({ ...transaction, from: payTo }, receipt, expected), false);
  assert.equal(validateTaggedCngnTransfer({ ...transaction, to: payTo }, receipt, expected), false);
  assert.equal(validateTaggedCngnTransfer(transaction, { ...receipt, status: "reverted" }, expected), false);
  assert.equal(validateTaggedCngnTransfer(transaction, receipt, { ...expected, amount: amount + 1n }), false);
  assert.equal(validateTaggedCngnTransfer(transaction, receipt, { ...expected, attributionCode: "celo_111111111111" }), false);
  assert.equal(validateTaggedCngnTransfer(transaction, { ...receipt, logs: [] }, expected), false);

  const selfCalldata = encodeFunctionData({
    abi: transferAbi,
    functionName: "transfer",
    args: [walletAddress, amount],
  });
  const selfTransaction = {
    ...transaction,
    input: appendCeloAttribution(selfCalldata, attributionCode),
  };
  const selfReceipt = {
    ...receipt,
    logs: [{
      ...receipt.logs[0],
      topics: encodeEventTopics({
        abi: transferAbi,
        eventName: "Transfer",
        args: { from: walletAddress, to: walletAddress },
      }),
    }],
  };
  assert.equal(validateTaggedCngnTransfer(selfTransaction, selfReceipt, {
    ...expected,
    payTo: walletAddress,
  }), false);
});

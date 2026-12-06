import assert from "node:assert/strict";
import test from "node:test";
import { toDataSuffix } from "@celo/attribution-tags";
import { assertAttributedQuote, normalizeTaker, sanitizeTextileStatus, toPositiveAmount } from "./textile-corridor.js";
import { HttpError } from "./_shared.js";

const taker = "0x1111111111111111111111111111111111111111";
const builderCode = "celo_abcdef123456";
const suffix = toDataSuffix(["textile_api", builderCode]);
const reactor = "0xa9aa0a64769cbed4d3b1ceb4df01cde915c235b3";

test("Textile RFQ quote must be Celo-bound to the taker and carry the attribution suffix", () => {
  const data = {
    status: "quoted",
    rfqId: "rfq_abc123",
    attributionSuffix: suffix,
    quote: {
      taker,
      spender: reactor,
      reactor,
      sellAmount: "5000000",
      buyAmount: "10000000",
      feeAmount: "1000",
      takerPays: "5000000",
      expiresAt: new Date(Date.now() + 30_000).toISOString(),
    },
    transactions: {
      swap: {
        to: reactor,
        data: "0x1234" + suffix.slice(2),
        value: "0",
        chainId: 42220,
      },
    },
  };

  const result = assertAttributedQuote(data, taker, "5000000", builderCode);
  assert.equal(result.status, "quoted");
  assert.equal(result.rfqId, "rfq_abc123");
  assert.equal(result.transactions.swap.chainId, 42220);
  assert.throws(() => assertAttributedQuote({
    ...data,
    transactions: { swap: { ...data.transactions.swap, data: "0x1234" } },
  }, taker, "5000000", builderCode), (error) => error instanceof HttpError && error.code === "TEXTILE_QUOTE_UNTAGGED");
});

test("Textile quote rejects a swap for a different taker", () => {
  const data = {
    status: "quoted",
    rfqId: "rfq_abc123",
    attributionSuffix: suffix,
    quote: {
      taker: "0x4444444444444444444444444444444444444444",
      spender: reactor,
      reactor,
      sellAmount: "5000000",
      buyAmount: "10000000",
      takerPays: "5000000",
      expiresAt: new Date(Date.now() + 30_000).toISOString(),
    },
    transactions: { swap: { to: reactor, data: "0x1234" + suffix.slice(2), value: "0", chainId: 42220 } },
  };
  assert.throws(() => assertAttributedQuote(data, taker, "5000000", builderCode), /incomplete or mismatched firm quote/);
});

test("Textile firm quote cannot request token approval to an unrecognized spender", () => {
  const data = {
    status: "quoted",
    rfqId: "rfq_abc123",
    attributionSuffix: suffix,
    quote: {
      taker,
      spender: "0x2222222222222222222222222222222222222222",
      reactor,
      sellAmount: "5000000",
      buyAmount: "10000000",
      takerPays: "5000000",
      expiresAt: new Date(Date.now() + 30_000).toISOString(),
    },
    transactions: { swap: { to: reactor, data: "0x1234" + suffix.slice(2), value: "0", chainId: 42220 } },
  };
  assert.throws(() => assertAttributedQuote(data, taker, "5000000", builderCode), /incomplete or mismatched firm quote/);
});

test("Textile corridor validates linked taker and USDT precision/minimum", () => {
  assert.equal(normalizeTaker({ walletAddresses: [taker] }, taker.toUpperCase()), taker);
  assert.throws(() => normalizeTaker({ walletAddresses: [] }, taker), (error) => error.code === "TAKER_WALLET_NOT_LINKED");
  assert.deepEqual(toPositiveAmount("1.250001"), { amount: "1.250001", atomic: "1250001" });
  assert.throws(() => toPositiveAmount("0.5"), (error) => error.code === "SELL_AMOUNT_TOO_SMALL");
  assert.throws(() => toPositiveAmount("1.0000001"), (error) => error.code === "INVALID_SELL_AMOUNT");
});

test("Textile RFQ status exposes only the settlement evidence", () => {
  assert.deepEqual(sanitizeTextileStatus({
    rfqId: "rfq_abc123",
    status: "filled",
    taker,
    sellAmount: "5000000",
    buyAmount: "10000000",
    txHash: "0xabc",
    filledAt: "now",
    failReason: null,
    claimToken: "secret",
    encodedOrder: "secret",
  }), {
    rfqId: "rfq_abc123",
    status: "filled",
    taker,
    sellAmount: "5000000",
    buyAmount: "10000000",
    txHash: "0xabc",
    filledAt: "now",
    failReason: null,
  });
});

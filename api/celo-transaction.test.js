import assert from "node:assert/strict";
import test from "node:test";
import { prepareCeloTransaction } from "../src/celo-transaction.js";

test("prepares a wallet transaction with estimated gas, fee, and pending nonce", async () => {
  const calls = [];
  const client = {
    estimateGas: async (request) => {
      calls.push(["estimateGas", request]);
      return 100_001n;
    },
    getGasPrice: async () => {
      calls.push(["getGasPrice"]);
      return 7n;
    },
    getTransactionCount: async (request) => {
      calls.push(["getTransactionCount", request]);
      return 3;
    },
  };
  const transaction = {
    from: "0x1111111111111111111111111111111111111111",
    to: "0x2222222222222222222222222222222222222222",
    data: "0x1234",
  };

  assert.deepEqual(await prepareCeloTransaction(transaction, client), {
    gas: "0x1d4c2",
    gasPrice: "0x7",
    nonce: "0x3",
  });
  assert.deepEqual(calls, [
    ["estimateGas", { account: transaction.from, to: transaction.to, data: transaction.data, value: 0n }],
    ["getGasPrice"],
    ["getTransactionCount", { address: transaction.from, blockTag: "pending" }],
  ]);
});

test("does not produce transaction parameters if all RPC reads fail", async () => {
  await assert.rejects(
    prepareCeloTransaction(
      { from: "0x1111111111111111111111111111111111111111", to: "0x2222222222222222222222222222222222222222", data: "0x1234" },
      {
        estimateGas: async () => { throw new Error("rate limited"); },
        getGasPrice: async () => 1n,
        getTransactionCount: async () => 0,
      },
    ),
    /No transaction was sent.*rate limited/,
  );
});

import assert from "node:assert/strict";
import test from "node:test";
import { fetchCeloWalletBalances, formatTokenBalance } from "../src/wallet-balances.js";

const walletAddress = "0xE76d0aE9632B64FEa4121BF98957798fC94f304c";

function rpcResponse(payload, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => payload };
}

test("formats native and stablecoin balances from Celo RPC", async () => {
  const requests = [];
  const balances = {
    CELO: "0xde0b6b3a7640000",
    cNGN: "0x12a05f200",
    USDC: "0x2625a0",
    USDT: "0x0",
  };
  const fetchImpl = async (_url, options) => {
    const request = JSON.parse(options.body);
    requests.push(request);
    const symbol = request.method === "eth_getBalance"
      ? "CELO"
      : Object.entries({
        cNGN: "0xf6829d7393dae24509eb1e52ee8e572e2e271a4f",
        USDC: "0xceba9300f2b948710d2653dd7b07f33a8b32118c",
        USDT: "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e",
      }).find(([, address]) => address === request.params[0].to)?.[0];
    return rpcResponse({ jsonrpc: "2.0", id: request.id, result: balances[symbol] });
  };

  const result = await fetchCeloWalletBalances(walletAddress, { fetchImpl });

  assert.deepEqual(Object.fromEntries(Object.entries(result).map(([symbol, entry]) => [symbol, entry.amount])), {
    CELO: "1",
    cNGN: "5000",
    USDC: "2.5",
    USDT: "0",
  });
  assert.equal(requests.length, 4);
  assert.equal(requests.find((request) => request.method === "eth_getBalance").params[0], walletAddress);
  assert.ok(requests.filter((request) => request.method === "eth_call").every((request) =>
    request.params[0].data === `0x70a08231${walletAddress.slice(2).toLowerCase().padStart(64, "0")}`));
});

test("keeps successful balances available when one token lookup fails", async () => {
  const fetchImpl = async (_url, options) => {
    const request = JSON.parse(options.body);
    if (request.method === "eth_call" && request.params[0].to === "0xf6829d7393dae24509eb1e52ee8e572e2e271a4f") {
      return rpcResponse({ jsonrpc: "2.0", id: request.id, error: { message: "Token lookup failed." } });
    }
    return rpcResponse({ jsonrpc: "2.0", id: request.id, result: "0x0" });
  };

  const result = await fetchCeloWalletBalances(walletAddress, { fetchImpl });

  assert.equal(result.CELO.amount, "0");
  assert.equal(result.cNGN.amount, null);
  assert.equal(result.cNGN.error, "Token lookup failed.");
  assert.equal(result.USDC.amount, "0");
});

test("rejects malformed wallet addresses before making RPC requests", async () => {
  let called = false;
  await assert.rejects(
    fetchCeloWalletBalances("not-an-address", { fetchImpl: async () => { called = true; } }),
    /valid wallet address/,
  );
  assert.equal(called, false);
});

test("formats balances without losing integer precision", () => {
  assert.equal(formatTokenBalance("123456789012345678901", 18), "123.456789");
});

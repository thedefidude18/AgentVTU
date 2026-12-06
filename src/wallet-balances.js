const CELO_RPC_URL = "https://forno.celo.org";
const BALANCE_OF_SELECTOR = "0x70a08231";
const CELO_ASSETS = [
  { symbol: "CELO", decimals: 18 },
  { symbol: "cNGN", address: "0xf6829d7393dae24509eb1e52ee8e572e2e271a4f", decimals: 6 },
  { symbol: "USDC", address: "0xceba9300f2b948710d2653dd7b07f33a8b32118c", decimals: 6 },
  { symbol: "USDT", address: "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e", decimals: 6 },
];

export function formatTokenBalance(rawValue, decimals) {
  const value = BigInt(rawValue);
  const scale = 10n ** BigInt(decimals);
  const whole = (value / scale).toString();
  const fraction = (value % scale).toString().padStart(decimals, "0").slice(0, 6).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

async function requestCeloRpc(fetchImpl, method, params, signal) {
  const response = await fetchImpl(CELO_RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal,
  });
  if (!response.ok) throw new Error(`Celo RPC returned HTTP ${response.status}.`);

  const payload = await response.json();
  if (payload.error) throw new Error(payload.error.message || "Celo RPC request failed.");
  if (typeof payload.result !== "string" || !/^0x[0-9a-f]+$/i.test(payload.result)) {
    throw new Error("Celo RPC returned an invalid balance.");
  }
  return payload.result;
}

export async function fetchCeloWalletBalances(address, { fetchImpl = globalThis.fetch, signal } = {}) {
  if (typeof address !== "string" || !/^0x[0-9a-f]{40}$/i.test(address)) {
    throw new Error("A valid wallet address is required to load balances.");
  }

  const account = address.slice(2).toLowerCase().padStart(64, "0");
  const balances = await Promise.all(CELO_ASSETS.map(async (asset) => {
    try {
      const method = asset.address ? "eth_call" : "eth_getBalance";
      const params = asset.address
        ? [{ to: asset.address, data: `${BALANCE_OF_SELECTOR}${account}` }, "latest"]
        : [address, "latest"];
      const rawValue = await requestCeloRpc(fetchImpl, method, params, signal);
      return [asset.symbol, { amount: formatTokenBalance(rawValue, asset.decimals), error: "" }];
    } catch (error) {
      if (signal?.aborted) throw error;
      return [asset.symbol, {
        amount: null,
        error: error instanceof Error ? error.message : String(error),
      }];
    }
  }));
  return Object.fromEntries(balances);
}

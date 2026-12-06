import { HttpError, json, requireWalletUser, sendHttpError } from "./_shared.js";

const SUPPORTED_WALLET_TOKENS = new Set(["USDC", "USDT", "USAT"]);

function isAsanaLogin(login) {
  const host = String(login?.website || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split("/")[0]
    .replace(/^www\./, "");
  return host === "asana.com" || host.endsWith(".asana.com");
}

export function summarizeAgentVaultCatalog(catalog) {
  const logins = Array.isArray(catalog?.logins) ? catalog.logins : [];
  const wallet = Array.isArray(catalog?.wallets) ? catalog.wallets[0] : null;
  const tokens = Array.isArray(wallet?.tokens)
    ? wallet.tokens.filter((token) => typeof token === "string" && SUPPORTED_WALLET_TOKENS.has(token.toUpperCase())).map((token) => token.toUpperCase())
    : [];
  return {
    asanaLoginAvailable: logins.some(isAsanaLogin),
    wallet: wallet ? {
      available: true,
      network: typeof wallet.network === "string" ? wallet.network : "celo",
      tokens,
      governed: wallet.ungoverned !== true,
    } : {
      available: false,
      note: typeof catalog?.walletNote === "string" ? catalog.walletNote : "Set up and govern the Agent Vault wallet in its dashboard.",
    },
  };
}

export default async function handler(req, res) {
  try {
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      return json(res, 405, { error: "Use GET to check the Agent Vault demo setup." });
    }

    const user = await requireWalletUser(req);
    const ownerId = process.env.AGENTVAULT_OWNER_WALLET_ADDRESS?.toLowerCase();
    if (!ownerId) {
      throw new HttpError(503, "AGENTVAULT_NOT_CONFIGURED", "Configure the Agent Vault demo owner wallet before checking its setup.");
    }
    if (user.address !== ownerId) {
      throw new HttpError(403, "AGENTVAULT_OWNER_ONLY", "Agent Vault setup is limited to the configured demo owner.");
    }

    const apiKey = process.env.AGENTVAULT_API_KEY;
    if (!apiKey) {
      throw new HttpError(503, "AGENTVAULT_NOT_CONFIGURED", "Add AGENTVAULT_API_KEY to the server secret store.");
    }

    let response;
    try {
      response = await fetch("https://api.agentvault.io/v1/tokens?url=https%3A%2F%2Fapp.asana.com", {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      throw new HttpError(502, "AGENTVAULT_UNAVAILABLE", "Agent Vault could not be reached. No website session was started.");
    }
    if (!response.ok) {
      throw new HttpError(502, "AGENTVAULT_STATUS_FAILED", response.status === 401
        ? "The configured Agent Vault API key is invalid or revoked."
        : "Agent Vault could not return the demo account setup.");
    }

    let catalog;
    try {
      catalog = await response.json();
    } catch {
      throw new HttpError(502, "AGENTVAULT_RESPONSE_INVALID", "Agent Vault returned an invalid setup response.");
    }
    return json(res, 200, summarizeAgentVaultCatalog(catalog));
  } catch (error) {
    return sendHttpError(res, error);
  }
}

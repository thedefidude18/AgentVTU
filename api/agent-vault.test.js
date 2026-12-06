import assert from "node:assert/strict";
import test from "node:test";
import { summarizeAgentVaultCatalog } from "./agent-vault.js";

test("Agent Vault setup summary exposes Asana and wallet readiness, not login tokens", () => {
  const summary = summarizeAgentVaultCatalog({
    logins: [{
      website: "asana.com",
      tokens: { username: "secret-user", password: "secret-password" },
    }],
    wallets: [{
      name: "Agent wallet",
      network: "celo",
      tokens: ["USDC", "USDT", "unexpected-token"],
      ungoverned: false,
    }],
  });

  assert.deepEqual(summary, {
    asanaLoginAvailable: true,
    wallet: {
      available: true,
      network: "celo",
      tokens: ["USDC", "USDT"],
      governed: true,
    },
  });
  assert.doesNotMatch(JSON.stringify(summary), /secret-user|secret-password/);
});

test("Agent Vault setup summary reports missing Asana login and wallet limits", () => {
  assert.deepEqual(summarizeAgentVaultCatalog({
    logins: [{ website: "example.com" }],
    wallets: [{ tokens: ["USDC"], ungoverned: true }],
  }), {
    asanaLoginAvailable: false,
    wallet: {
      available: true,
      network: "celo",
      tokens: ["USDC"],
      governed: false,
    },
  });
  assert.deepEqual(summarizeAgentVaultCatalog({
    logins: [],
    walletNote: "Set up the wallet in Agent Vault.",
  }), {
    asanaLoginAvailable: false,
    wallet: {
      available: false,
      note: "Set up the wallet in Agent Vault.",
    },
  });
});

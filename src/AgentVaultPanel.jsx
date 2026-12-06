import { useState } from "react";
import { getPrivyApiHeaders } from "./privy-api.js";

function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}

export default function AgentVaultPanel({ authenticated, getAccessToken, identityToken }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const checkSetup = async () => {
    setBusy(true);
    setError("");
    try {
      const headers = await getPrivyApiHeaders(getAccessToken, identityToken);
      const response = await fetch("/api/agent-vault", { headers });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not check the Agent Vault setup.");
      setStatus(result);
    } catch (checkError) {
      setError(errorText(checkError));
      setStatus(null);
    } finally {
      setBusy(false);
    }
  };

  const wallet = status?.wallet;
  return (
    <article className="panel agent-vault-card">
      <div className="agent-vault-heading">
        <span className="wallet-connect-icon"><span className="agent-vault-mark">V</span></span>
        <div>
          <span className="section-kicker">AGENT VAULT · ASANA RECHARGE QUEUE</span>
          <h3>Let your agent work without seeing your login</h3>
          <p>Asana credentials and spending rules stay in Agent Vault. This demo account is restricted to its configured Privy owner.</p>
        </div>
        <a href="https://app.agentvault.io/dashboard" target="_blank" rel="noreferrer">Open Agent Vault</a>
      </div>

      <div className="agent-vault-explainer">
        <p>In Agent Vault, save an Asana login and give the demo agent access. Create an Agent Card with spending limits, set up the Agent Wallet, and enable wallet access on that card.</p>
        <p>The Agent Vault wallet is separate from Privy and Altana. It pays Buy x402 services in supported stablecoins; it does not pay AgentVTU's current cNGN airtime quote.</p>
      </div>

      {status && (
        <div className="agent-vault-checks" role="status">
          <div>
            <span>ASANA LOGIN</span>
            <strong>{status.asanaLoginAvailable ? "Available to demo agent" : "Add an Asana login and grant key access"}</strong>
          </div>
          <div>
            <span>AGENT WALLET</span>
            <strong>{wallet?.available
              ? `Ready · ${(wallet.tokens || []).join(", ") || "check supported tokens"} on ${wallet.network}`
              : wallet?.note || "Set up the wallet in Agent Vault."}</strong>
          </div>
          <div>
            <span>SPENDING RULE</span>
            <strong>{wallet?.available
              ? wallet.governed ? "Agent Card limits apply" : "Not governed · add an Agent Card before use"
              : "Configure wallet limits before enabling payments"}</strong>
          </div>
        </div>
      )}

      {error && <p className="agent-vault-error" role="alert">{error}</p>}
      <div className="agent-vault-actions">
        <button type="button" className="outline-button" disabled={!authenticated || busy} onClick={checkSetup}>
          {busy ? "Checking Agent Vault…" : "Check demo account setup"}
        </button>
        {!authenticated && <small>Sign in with the configured demo-owner account to check setup.</small>}
      </div>
    </article>
  );
}

import { useRef, useState } from "react";
import {
  CELO,
  createClient,
  serializeSession,
} from "@altananetwork/sdk";
import { parseUnits } from "viem";
import { publicKeyToAddress } from "viem/accounts";
import { createSelfAgentSessionSigner } from "./altana-session.js";

const STORAGE_KEY = "agentvtu.altana.wallet";
const CELO_CNGN = "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f";
const CNGN_DECIMALS = 6;
const MAX_DAILY_NGN = 5000;

function readSavedWallet() {
  if (typeof window === "undefined") return { value: null, error: "" };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { value: null, error: "" };
    const value = JSON.parse(raw);
    if (!value || value.version !== 1 || !/^0x[0-9a-f]{40}$/i.test(value.walletAddress || "")) {
      return { value: null, error: "Saved Altana wallet data is invalid. Reconnect or create a wallet again." };
    }
    if (value.session && value.session.walletAddress?.toLowerCase() !== value.walletAddress.toLowerCase()) {
      return { value: null, error: "Saved Altana session does not match its wallet address." };
    }
    return { value, error: "" };
  } catch (error) {
    return { value: null, error: "Could not read saved Altana wallet data: " + error.message };
  }
}

function errorText(error) {
  if (error?.name === "NotAllowedError") {
    return "The browser or Windows Hello did not complete the passkey request. No Altana wallet provisioning was started. Open this HTTPS site directly in Chrome or Edge, make sure Windows Hello PIN/passkey is set up, and approve the system prompt before it times out.";
  }
  return error instanceof Error ? error.message : String(error);
}

function shortAddress(address) {
  return address ? address.slice(0, 8) + "…" + address.slice(-6) : "";
}

function hasCngnDailyCap(session) {
  return session?.permissions?.spend?.some((permission) => {
    if (permission.token?.toLowerCase() !== CELO_CNGN.toLowerCase() || permission.period !== "day") return false;
    try {
      const limit = BigInt(permission.limit);
      return limit === BigInt(MAX_DAILY_NGN) * 10n ** BigInt(CNGN_DECIMALS);
    } catch {
      return false;
    }
  }) === true;
}

export default function AltanaWalletPanel({ verifiedAgent }) {
  const clientRef = useRef(null);
  const [initial] = useState(readSavedWallet);
  const [saved, setSaved] = useState(initial.value);
  const [wallet, setWallet] = useState(null);
  const [agentPublicKey, setAgentPublicKey] = useState("");
  const [expiryHours, setExpiryHours] = useState("24");
  const [createAcknowledged, setCreateAcknowledged] = useState(false);
  const [grantAcknowledged, setGrantAcknowledged] = useState(false);
  const [revokeAcknowledged, setRevokeAcknowledged] = useState(false);
  const [identityAcknowledged, setIdentityAcknowledged] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState(initial.error);
  const [notice, setNotice] = useState("");

  const getClient = () => {
    if (clientRef.current) return clientRef.current;
    const appCode = import.meta.env.VITE_CELO_ATTRIBUTION_TAG;
    if (appCode && !/^[a-z0-9_]{1,32}$/.test(appCode)) {
      throw new Error("VITE_CELO_ATTRIBUTION_TAG must be 1–32 lowercase letters, digits, or underscores for Altana.");
    }
    const endpoint = import.meta.env.VITE_AGENT_PUBLIC_URL;
    clientRef.current = createClient({
      chains: [CELO],
      ...(appCode ? { appCode } : {}),
      agentIdentity: {
        name: "AgentVTU",
        description: "A human-verified agent for MTN airtime on Celo.",
        ...(endpoint ? { endpoint } : {}),
      },
    });
    return clientRef.current;
  };

  const persist = (value) => {
    setSaved(value);
    try {
      if (value) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
      else window.localStorage.removeItem(STORAGE_KEY);
    } catch (storageError) {
      setError("Altana metadata could not be saved in this browser: " + storageError.message);
    }
  };

  const run = async (operation, action) => {
    setBusy(operation);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (actionError) {
      setError(errorText(actionError));
    } finally {
      setBusy("");
    }
  };

  const createWallet = () => run("create", async () => {
    if (!createAcknowledged) throw new Error("Confirm the mainnet wallet setup notice before continuing.");
    const created = await getClient().createPasskeyWallet({
      name: "AgentVTU Celo wallet",
      rpId: window.location.hostname,
    });
    const next = {
      version: 1,
      walletAddress: created.address,
      session: null,
      sessionStatus: null,
      grantTransactionHash: null,
      revokeTransactionHash: null,
      identityOutcome: null,
    };
    setWallet(created);
    persist(next);
    setNotice("Altana passkey wallet is ready. Fund its address before granting agent permissions.");
  });

  const reconnectWallet = () => run("connect", async () => {
    const recovered = await getClient().recoverFromPasskey({ rpId: window.location.hostname });
    if (saved?.walletAddress && recovered.address.toLowerCase() !== saved.walletAddress.toLowerCase()) {
      throw new Error("The selected passkey belongs to a different wallet than the saved Altana session.");
    }
    setWallet(recovered);
    if (!saved) {
      persist({
        version: 1,
        walletAddress: recovered.address,
        session: null,
        sessionStatus: null,
        grantTransactionHash: null,
        revokeTransactionHash: null,
        identityOutcome: null,
      });
    }
    setNotice("Altana wallet reconnected with its owner passkey.");
  });

  const grantSession = () => run("grant", async () => {
    if (!wallet) throw new Error("Reconnect the Altana wallet with its owner passkey first.");
    if (!grantAcknowledged) throw new Error("Confirm the session grant before continuing.");
    if (saved?.sessionStatus === "granted" && saved.session?.expiry > Math.floor(Date.now() / 1000)) {
      throw new Error("An active session already exists. Revoke it before granting another.");
    }
    if (saved?.session?.publicKey?.toLowerCase() === agentPublicKey.trim().toLowerCase()) {
      throw new Error("Use a fresh agent keypair for each grant; an existing session key cannot be safely re-scoped.");
    }
    if (!/^(1|24|168)$/.test(expiryHours)) throw new Error("Choose a supported session expiry.");
    if (!verifiedAgent?.isVerified || !verifiedAgent?.isProofFresh || !verifiedAgent?.hasHumanProof) {
      throw new Error("Verify a current Self Agent ID for the Privy wallet before granting Altana permissions.");
    }
    const sessionSigner = createSelfAgentSessionSigner(agentPublicKey, verifiedAgent.agentAddress);
    const spendLimit = parseUnits(String(MAX_DAILY_NGN), CNGN_DECIMALS);
    const expiry = Math.floor(Date.now() / 1000) + Number(expiryHours) * 60 * 60;
    const result = await getClient().grantSession({
      wallet: { address: wallet.address },
      signer: wallet.signer,
      sessionSigner,
      permissions: {
        calls: [{ to: CELO_CNGN, signature: "transfer(address,uint256)" }],
        spend: [{ token: CELO_CNGN, limit: spendLimit, period: "day" }],
      },
      expiry,
      x402Tokens: [CELO_CNGN],
    });
    if (result.status !== "granted") {
      const failedLegs = (result.legs || []).filter((leg) => leg.status === "FAILED");
      throw new Error("Altana did not confirm the session grant." + (failedLegs.length ? " " + failedLegs.map((leg) => `Chain ${leg.chainId} ${leg.kind}: ${leg.reason || leg.status}`).join("; ") : ""));
    }
    persist({
      version: 1,
      walletAddress: wallet.address,
      session: serializeSession(result),
      sessionStatus: "granted",
      grantTransactionHash: result.transactionHash || null,
      revokeTransactionHash: null,
    });
    setAgentPublicKey("");
    setGrantAcknowledged(false);
    setNotice("Session granted on Celo. The public session config below contains no private key.");
  });

  const revokeSession = () => run("revoke", async () => {
    if (!wallet) throw new Error("Reconnect the Altana wallet with its owner passkey first.");
    if (!saved?.session?.publicKey) throw new Error("There is no saved session public key to revoke.");
    if (!revokeAcknowledged) throw new Error("Confirm session revocation before continuing.");
    const result = await getClient().revokeSession({
      wallet: { address: wallet.address },
      signer: wallet.signer,
      session: saved.session.publicKey,
    });
    if (result.status !== "revoked") {
      const failedLegs = (result.legs || []).filter((leg) => leg.status === "FAILED");
      throw new Error("Altana did not confirm the session revoke." + (failedLegs.length ? " " + failedLegs.map((leg) => `Chain ${leg.chainId} ${leg.kind}: ${leg.reason || leg.status}`).join("; ") : ""));
    }
    persist({ ...saved, sessionStatus: "revoked", revokeTransactionHash: result.transactionHash || null });
    setRevokeAcknowledged(false);
    setNotice("Session revoked on Celo. The old key cannot be reactivated.");
  });

  const registerIdentity = () => run("identity", async () => {
    if (!wallet) throw new Error("Reconnect the Altana wallet with its owner passkey first.");
    if (!identityAcknowledged) throw new Error("Confirm the ERC-8004 registration before continuing.");
    const endpoint = import.meta.env.VITE_AGENT_PUBLIC_URL;
    const outcome = await getClient().registerAgentIdentity({
      wallet: { address: wallet.address },
      signer: wallet.signer,
      identity: {
        name: "AgentVTU",
        description: "A human-verified agent for MTN airtime on Celo.",
        ...(endpoint ? { endpoint } : {}),
      },
    });
    persist({ ...saved, identityOutcome: outcome });
    setIdentityAcknowledged(false);
    if (outcome.status === "failed") {
      setError("Altana ERC-8004 registration failed: " + outcome.reason);
      return;
    }
    if (outcome.status === "skipped") {
      setNotice(outcome.reason === "already-registered"
        ? "This Altana wallet already owns an ERC-8004 identity."
        : "ERC-8004 registration was skipped: " + outcome.reason);
      return;
    }
    setNotice(`Altana ERC-8004 identity registered as Agent #${outcome.agentId}.`);
  });

  const copyText = (text, label) => run("copy", async () => {
    if (!text) throw new Error(`There is no ${label} to copy yet.`);
    await navigator.clipboard.writeText(text);
    setNotice(`${label} copied.`);
  });

  const sessionIsActive = saved?.sessionStatus === "granted"
    && saved.session?.expiry > Math.floor(Date.now() / 1000);
  const sessionMatchesVerifiedAgent = (() => {
    if (!saved?.session?.publicKey || !verifiedAgent?.agentAddress) return false;
    try {
      return publicKeyToAddress(saved.session.publicKey).toLowerCase() === verifiedAgent.agentAddress.toLowerCase();
    } catch {
      return false;
    }
  })();
  const sessionSupportsAltanaCheckout = sessionIsActive
    && hasCngnDailyCap(saved?.session)
    && sessionMatchesVerifiedAgent;
  const sessionConfig = saved?.session ? JSON.stringify(saved.session, null, 2) : "";

  return (
    <article className="panel altana-wallet-card">
      <div className="altana-heading">
        <span className="wallet-connect-icon"><span className="altana-mark">A</span></span>
        <div>
          <span className="section-kicker">ALTANA SMART AGENTIC WALLET</span>
          <h3>Give your agent scoped Celo authority</h3>
          <p>Keep the owner passkey and the agent's signing key separate. AgentVTU only receives the agent public key.</p>
        </div>
        <span className={"altana-status" + (wallet ? " connected" : "")}>{wallet ? "CELO MAINNET" : "NOT CONNECTED"}</span>
      </div>

      {saved?.walletAddress && (
        <div className="altana-wallet-address">
          <div><span>ALTANA WALLET</span><strong>{saved.walletAddress}</strong></div>
          <button type="button" className="altana-copy-address" disabled={Boolean(busy)} onClick={() => copyText(saved.walletAddress, "Wallet address")}>Copy address</button>
          <a href={`https://celoscan.io/address/${saved.walletAddress}`} target="_blank" rel="noreferrer">CeloScan</a>
        </div>
      )}

      {!wallet ? (
        <div className="altana-connect">
          {saved?.walletAddress ? (
            <button type="button" className="lime-button" disabled={Boolean(busy)} onClick={reconnectWallet}>
              {busy === "connect" ? "Waiting for passkey…" : "Reconnect Altana wallet"}
            </button>
          ) : (
            <>
              <label className="altana-consent">
                <input type="checkbox" checked={createAcknowledged} onChange={(event) => setCreateAcknowledged(event.target.checked)} />
                <span>I understand wallet setup sends Altana mainnet provisioning transactions on Celo and Ethereum and may require network fees.</span>
              </label>
              <button type="button" className="lime-button" disabled={Boolean(busy) || !createAcknowledged} onClick={createWallet}>
                {busy === "create" ? "Creating with passkey…" : "Create Altana passkey wallet"}
              </button>
              <button type="button" className="outline-button" disabled={Boolean(busy)} onClick={reconnectWallet}>
                {busy === "connect" ? "Waiting for passkey…" : "Connect an existing Altana wallet"}
              </button>
            </>
          )}
        </div>
      ) : (
        <>
          <div className="altana-policy">
            <div><span>LAST RECORDED STATE</span><strong>{sessionIsActive ? "Granted · not expired" : saved?.sessionStatus === "revoked" ? "Revoked" : saved?.session ? "Expired" : "No session"}</strong></div>
            <div><span>SESSION POLICY</span><strong>{saved?.session
              ? sessionSupportsAltanaCheckout ? "cNGN cap · Self agent matched" : "Not ready for Altana checkout"
              : "cNGN transfers · daily cap"}</strong></div>
            <div><span>KEY CUSTODY</span><strong>External agent runtime</strong></div>
          </div>
          {saved?.session && !sessionSupportsAltanaCheckout && (
            <p className="altana-policy-note">This saved session cannot pay for AgentVTU airtime. Revoke it and grant a fresh session with the current Self agent key and the matching ₦5,000 daily cNGN cap.</p>
          )}

          <div className="altana-identity">
            <div>
              <span>ERC-8004 IDENTITY</span>
              <strong>{saved?.identityOutcome?.status === "registered"
                ? `Registered · Agent #${saved.identityOutcome.agentId}`
                : saved?.identityOutcome?.status === "skipped" && saved.identityOutcome.reason === "already-registered"
                  ? "Already registered"
                  : saved?.identityOutcome?.status === "failed"
                    ? "Registration failed"
                    : "Not registered"}</strong>
            </div>
            {saved?.identityOutcome?.status === "registered" && saved.identityOutcome.transactionHash && (
              <a href={`https://celoscan.io/tx/${saved.identityOutcome.transactionHash}`} target="_blank" rel="noreferrer">View identity transaction</a>
            )}
            {(!saved?.identityOutcome || saved.identityOutcome.status === "failed") && (
              <>
                <label className="altana-consent">
                  <input type="checkbox" checked={identityAcknowledged} onChange={(event) => setIdentityAcknowledged(event.target.checked)} />
                  <span>I authorize a public ERC-8004 identity registration for this Altana wallet on Celo. It requires a separate passkey approval and network fee.</span>
                </label>
                <button type="button" className="outline-button" disabled={Boolean(busy) || !identityAcknowledged} onClick={registerIdentity}>
                  {busy === "identity" ? "Registering identity…" : "Register Altana ERC-8004 identity"}
                </button>
              </>
            )}
          </div>

          {saved?.session && (
            <div className="altana-session-details">
              <div className="altana-session-key">
                <span>AGENT SESSION PUBLIC KEY</span>
                <code>{shortAddress(saved.session.publicKey)}</code>
              </div>
              <div className="altana-session-transactions">
                {saved.grantTransactionHash && <a href={`https://celoscan.io/tx/${saved.grantTransactionHash}`} target="_blank" rel="noreferrer">View grant transaction</a>}
                {saved.revokeTransactionHash && <a href={`https://celoscan.io/tx/${saved.revokeTransactionHash}`} target="_blank" rel="noreferrer">View revoke transaction</a>}
              </div>
              <div className="altana-config-copy">
                <pre>{sessionConfig}</pre>
                <button type="button" className="outline-button" disabled={Boolean(busy)} onClick={() => copyText(sessionConfig, "Session config")}>Copy public session config</button>
              </div>
            </div>
          )}

          {!sessionIsActive && (
            <div className="altana-grant-form">
              <label htmlFor="altana-agent-public-key">External agent public key</label>
              <input
                id="altana-agent-public-key"
                type="text"
                autoComplete="off"
                spellCheck="false"
                placeholder="0x04… (uncompressed secp256k1 public key)"
                value={agentPublicKey}
                onChange={(event) => setAgentPublicKey(event.target.value)}
                disabled={Boolean(busy)}
              />
              <small>Use the signing key of the current Self-verified agent. AgentVTU checks that the public key matches Self's registered agent address. Keep its private half in the external runtime; never paste it here.</small>
              <div className="altana-grant-options">
                <label htmlFor="altana-daily-cap">Daily cNGN cap (₦)</label>
                <input id="altana-daily-cap" type="number" min={MAX_DAILY_NGN} max={MAX_DAILY_NGN} step="1" value={MAX_DAILY_NGN} readOnly />
                <small>The session cap matches the API's server-enforced daily spend limit.</small>
                <label htmlFor="altana-expiry">Session expiry</label>
                <select id="altana-expiry" value={expiryHours} onChange={(event) => setExpiryHours(event.target.value)} disabled={Boolean(busy)}>
                  <option value="1">1 hour</option>
                  <option value="24">24 hours</option>
                  <option value="168">7 days</option>
                </select>
              </div>
              <p className="altana-policy-note">The onchain allowlist permits only Celo cNGN <code>transfer(address,uint256)</code> calls. The SDK also prepares cNGN/Permit2 approvals for x402. Altana's x402 spend cap is checked before the session signs; this contract allowlist does not constrain an x402 merchant destination.</p>
              <label className="altana-consent">
                <input type="checkbox" checked={grantAcknowledged} onChange={(event) => setGrantAcknowledged(event.target.checked)} />
                <span>I authorize an onchain session grant for Self Agent #{verifiedAgent?.agentId || "—"} with the displayed token, cap, allowlist, and expiry. The wallet must hold assets for Altana relay fees.</span>
              </label>
              <button type="button" className="lime-button" disabled={Boolean(busy) || !grantAcknowledged || !agentPublicKey.trim() || !verifiedAgent?.agentAddress} onClick={grantSession}>
                {busy === "grant" ? "Granting session…" : "Grant agent session"}
              </button>
              {!verifiedAgent?.agentAddress && <small className="altana-policy-note">A current Self-verified agent on the connected Privy wallet is required to bind this session.</small>}
            </div>
          )}

          {saved?.session && saved.sessionStatus === "granted" && (
            <div className="altana-revoke-form">
              <label className="altana-consent">
                <input type="checkbox" checked={revokeAcknowledged} onChange={(event) => setRevokeAcknowledged(event.target.checked)} />
                <span>I authorize revoking this agent key on Celo. Revocation is permanent for this key.</span>
              </label>
              <button type="button" className="outline-button" disabled={Boolean(busy) || !revokeAcknowledged} onClick={revokeSession}>
                {busy === "revoke" ? "Revoking session…" : "Revoke agent session"}
              </button>
            </div>
          )}
        </>
      )}

      {error && <p className="altana-error" role="alert">{error}</p>}
      {notice && <p className="altana-notice" role="status">{notice}</p>}
      <p className="altana-checkout-note">The external checkout path now accepts this Altana session when it is granted to the current Self Agent key. The manual browser checkout still uses Privy; a real Altana grant, payment, and VTpass delivery have not yet been tested.</p>
    </article>
  );
}

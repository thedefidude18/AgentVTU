import { useMemo, useState } from "react";
import SelfIdBadge from "./SelfIdBadge.jsx";

function randomRequestId() {
  const random = typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `airtime-${random}`;
}

export default function AirtimeExchangePanel({
  authenticated,
  connectedWallet,
  payerAgent,
  agentRequests,
  agentRequestsLoading,
  agentRequestsError,
  agentRequestBusy,
  busy,
  acceptAgentRequest,
  payAgentRequest,
  openSelfVerification,
  onExchange,
}) {
  const [beneficiaryAgentId, setBeneficiaryAgentId] = useState("");
  const [phone, setPhone] = useState("");
  const [amount, setAmount] = useState("500");
  const [requestId, setRequestId] = useState(() => randomRequestId());
  const [copied, setCopied] = useState("");

  const payload = useMemo(() => ({
    requestId,
    phone: phone.replace(/\D/g, ""),
    network: "MTN",
    service: "airtime",
    amount: Number(amount),
    ...(beneficiaryAgentId.trim() ? { beneficiaryAgentId: beneficiaryAgentId.trim() } : {}),
  }), [amount, beneficiaryAgentId, phone, requestId]);

  const validPayload = /^\d{1,20}$/.test(beneficiaryAgentId)
    && /^(?:0[789][01]\d{8}|234[789][01]\d{8})$/.test(payload.phone)
    && Number.isInteger(payload.amount)
    && payload.amount >= 50
    && payload.amount <= 5000;

  const copyPayload = async () => {
    setCopied("");
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setCopied("Request payload copied.");
    } catch {
      setCopied("Clipboard access is unavailable. Copy the payload shown below.");
    }
  };

  const resetRequest = () => {
    setRequestId(randomRequestId());
    setCopied("");
  };

  return (
    <section className="account-page airtime-exchange-page" id="exchange-page">
      <header className="account-page-heading">
        <div><span className="section-kicker">AGENT-TO-AGENT</span><h2>Airtime exchange</h2><p>Request or approve MTN airtime between verified Self agents.</p></div>
        <span className="page-status"><span /> {payerAgent ? `SELF AGENT #${payerAgent.agentId}` : "VERIFICATION REQUIRED"}</span>
      </header>

      <div className="airtime-exchange-grid">
        <article className="panel airtime-exchange-send">
          <div className="section-card-heading">
            <div><span className="section-kicker">OUTGOING REQUEST</span><h3>Send airtime to another agent</h3></div>
            <SelfIdBadge verified={Boolean(payerAgent)} size="small" />
          </div>
          <p className="airtime-exchange-note">
            The requesting agent keeps its Self signing key in its external runtime. AgentVTU never asks the browser to store that private key.
          </p>
          <div className="airtime-exchange-form">
            <label htmlFor="exchange-beneficiary">Beneficiary Self Agent ID</label>
            <input id="exchange-beneficiary" inputMode="numeric" value={beneficiaryAgentId} onChange={(event) => setBeneficiaryAgentId(event.target.value.replace(/\D/g, ""))} placeholder="e.g. 1842" />
            <label htmlFor="exchange-phone">Recipient Nigerian phone</label>
            <input id="exchange-phone" inputMode="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="0803 123 4567" />
            <label htmlFor="exchange-amount">Airtime amount</label>
            <input id="exchange-amount" inputMode="numeric" value={amount} onChange={(event) => setAmount(event.target.value)} />
            <div className="airtime-exchange-request-id"><span>REQUEST ID</span><code>{requestId}</code></div>
            <div className="airtime-exchange-actions">
              <button type="button" className="lime-button" disabled={!validPayload} onClick={copyPayload}>Copy signed-runtime payload</button>
              <button type="button" className="outline-button" onClick={resetRequest}>New request</button>
            </div>
          </div>
          {copied && <p className="airtime-exchange-status" role="status">{copied}</p>}
          {validPayload ? (
            <pre className="airtime-exchange-payload"><code>{JSON.stringify(payload, null, 2)}</code></pre>
          ) : (
            <p className="airtime-exchange-status">Enter a beneficiary Agent ID, valid Nigerian mobile number, and ₦50–₦5,000.</p>
          )}
          {onExchange && <button type="button" className="text-button" onClick={onExchange}>Open external agent runtime helper</button>}
        </article>

        <article className="panel airtime-exchange-incoming">
          <div className="section-card-heading">
            <div><span className="section-kicker">INCOMING REQUESTS</span><h3>Approve airtime for another agent</h3></div>
            <span className="airtime-exchange-count">{agentRequests.length.toString().padStart(2, "0")}</span>
          </div>
          {!authenticated || !connectedWallet ? (
            <div className="airtime-exchange-empty">Sign in and connect a wallet to receive requests.</div>
          ) : !payerAgent ? (
            <div className="airtime-exchange-empty">
              <span>Current Self proof required before you can pay.</span>
              <button type="button" className="outline-button" onClick={openSelfVerification}>Verify Self Agent ID</button>
            </div>
          ) : agentRequestsLoading ? (
            <div className="airtime-exchange-empty">Loading verified requests…</div>
          ) : agentRequestsError ? (
            <div className="airtime-exchange-error" role="alert">{agentRequestsError}</div>
          ) : agentRequests.length ? (
            <div className="airtime-exchange-list">
              {agentRequests.map((request) => {
                const canPay = ["accepted", "payment_required"].includes(request.status)
                  && request.phone
                  && (!request.quoteExpiresAt || Date.parse(request.quoteExpiresAt) > Date.now());
                const expired = ["accepted", "payment_required"].includes(request.status)
                  && request.quoteExpiresAt
                  && Date.parse(request.quoteExpiresAt) <= Date.now();
                return (
                  <article className="airtime-exchange-request" key={request.id}>
                    <div className="airtime-exchange-request-top">
                      <div><strong>₦{Number(request.amount).toLocaleString("en-NG")} MTN airtime</strong><span>Requester #{request.requestingAgentId} → Beneficiary #{request.beneficiaryAgentId}</span></div>
                      <span className={"agent-request-status " + request.status}>{request.status.replace(/_/g, " ")}</span>
                    </div>
                    <span className="airtime-exchange-recipient">Recipient {request.phone || `•••• ${request.phoneSuffix || "••••"}`}</span>
                    {request.status === "pending" && (
                      <button type="button" className="lime-button" disabled={Boolean(agentRequestBusy) || busy} onClick={() => acceptAgentRequest(request)}>
                        {agentRequestBusy === request.id ? "Accepting…" : "Accept request"}
                      </button>
                    )}
                    {canPay && (
                      <button type="button" className="lime-button" disabled={busy} onClick={() => payAgentRequest(request)}>
                        {busy ? "Processing…" : `Review & pay ₦${Number(request.amount).toLocaleString("en-NG")}`}
                      </button>
                    )}
                    {expired && <span className="airtime-exchange-expired">Quote expired. Ask the requester to send a new request.</span>}
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="airtime-exchange-empty">No verified agent requests are waiting for your approval.</div>
          )}
        </article>
      </div>
    </section>
  );
}

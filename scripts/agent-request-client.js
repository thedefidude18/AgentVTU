import { randomUUID } from "node:crypto";

function agentRequestsUrl(apiBase) {
  let base;
  try {
    base = new URL(apiBase);
  } catch {
    throw new Error("Provide the AgentVTU API base URL.");
  }
  const localHost = ["localhost", "127.0.0.1", "::1"].includes(base.hostname);
  if ((base.protocol !== "https:" && !(base.protocol === "http:" && localHost)) || base.username || base.password) {
    throw new Error("Agent requests require HTTPS; HTTP is allowed only for localhost development.");
  }
  return new URL("/api/agent-requests", base);
}

export async function submitAgentAirtimeRequest({
  agent,
  apiBase,
  phone,
  amount,
  requestId = randomUUID(),
  beneficiaryAgentId,
  expiresAt,
}) {
  if (!agent || typeof agent.getInfo !== "function" || typeof agent.fetch !== "function") {
    throw new Error("Provide a Self Agent signer from @selfxyz/agent-sdk.");
  }

  const identity = await agent.getInfo();
  if (!identity.isVerified || !identity.hasHumanProof || !identity.isProofFresh) {
    throw new Error("The Self Agent ID must have a current human proof. No request was sent.");
  }

  const body = {
    requestId,
    phone,
    network: "MTN",
    service: "airtime",
    amount,
    ...(beneficiaryAgentId == null ? {} : { beneficiaryAgentId }),
    ...(expiresAt == null ? {} : { expiresAt }),
  };
  const response = await agent.fetch(agentRequestsUrl(apiBase).toString(), {
    method: "POST",
    body: JSON.stringify(body),
  });

  let result;
  try {
    result = await response.json();
  } catch (error) {
    throw new Error("AgentVTU returned an invalid response to the signed request.", { cause: error });
  }
  if (!response.ok) {
    throw new Error(result?.error || `AgentVTU rejected the signed request (HTTP ${response.status}).`);
  }
  if (!result?.request || typeof result.request !== "object") {
    throw new Error("AgentVTU did not return a recharge request.");
  }
  return result.request;
}

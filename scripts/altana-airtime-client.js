import { randomUUID } from "node:crypto";
import {
  checkX402Approvals,
  checkX402SpendCap,
  selectX402Requirement,
  signX402Payment,
  x402SpendCapError,
} from "@altananetwork/sdk";
import { decodePaymentRequiredHeader } from "@x402/core/http";
import { publicKeyToAddress } from "viem/accounts";

const CELO_CNGN = "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f";
const REQUIRED_DAILY_CNGN_CAP = 5000n * 10n ** 6n;

export function hasCngnDailyCap(session) {
  return session?.permissions?.spend?.some((permission) => {
    if (permission.token?.toLowerCase() !== CELO_CNGN.toLowerCase() || permission.period !== "day") return false;
    try {
      const limit = BigInt(permission.limit);
      return limit === REQUIRED_DAILY_CNGN_CAP;
    } catch {
      return false;
    }
  }) === true;
}

function airtimeUrl(apiBase) {
  let base;
  try {
    base = new URL(apiBase);
  } catch {
    throw new Error("Provide the AgentVTU API base URL.");
  }
  const localHost = ["localhost", "127.0.0.1", "::1"].includes(base.hostname);
  if ((base.protocol !== "https:" && !(base.protocol === "http:" && localHost)) || base.username || base.password) {
    throw new Error("Altana airtime requests require HTTPS; HTTP is allowed only for localhost development.");
  }
  return new URL("/api/airtime", base);
}

async function responseJson(response) {
  try {
    return await response.json();
  } catch (error) {
    throw new Error("AgentVTU returned an invalid airtime response.", { cause: error });
  }
}

export async function buyAirtimeWithAltanaSession({
  agent,
  session,
  apiBase,
  phone,
  amount,
  idempotencyKey = randomUUID(),
}) {
  const url = airtimeUrl(apiBase);
  if (!agent || typeof agent.getInfo !== "function" || typeof agent.fetch !== "function"
      || !/^0x[0-9a-f]{40}$/i.test(agent.address || "")) {
    throw new Error("Provide a SelfAgent signer from @selfxyz/agent-sdk.");
  }
  if (!session?.walletAddress || !session.publicKey || !session.signer) {
    throw new Error("Provide a deserialized Altana session from the external agent runtime.");
  }
  let sessionAgentAddress;
  try {
    sessionAgentAddress = publicKeyToAddress(session.publicKey).toLowerCase();
  } catch (error) {
    throw new Error("The Altana session contains an invalid public key.", { cause: error });
  }
  if (sessionAgentAddress !== agent.address.toLowerCase()) {
    throw new Error("The Altana session must use the same signing key as the verified Self Agent ID.");
  }
  if (!hasCngnDailyCap(session)) {
    throw new Error("The Altana session must have a daily cNGN cap of exactly ₦5,000. Revoke and regrant an incompatible session.");
  }
  if (session.expiry <= Math.floor(Date.now() / 1000)) {
    throw new Error("The Altana session has expired. Ask the wallet owner to grant a new session.");
  }
  const identity = await agent.getInfo();
  if (!identity.isVerified || !identity.hasHumanProof || !identity.isProofFresh) {
    throw new Error("The Self Agent ID must have a current human proof. No payment was attempted.");
  }
  const normalizedPhone = String(phone || "").replace(/\D/g, "");
  const numericAmount = Number(amount);
  if (!/^(?:0[789][01]\d{8}|234[789][01]\d{8})$/.test(normalizedPhone)
      || !Number.isInteger(numericAmount) || numericAmount < 50 || numericAmount > 5000) {
    throw new Error("Provide an MTN beneficiary number and an airtime amount between ₦50 and ₦5,000.");
  }
  if (!/^[A-Za-z0-9:_-]{12,128}$/.test(idempotencyKey)) {
    throw new Error("Provide a unique idempotency key between 12 and 128 characters.");
  }

  const body = JSON.stringify({
    phone: normalizedPhone,
    network: "MTN",
    service: "airtime",
    amount: numericAmount,
    asset: "cNGN",
    walletAddress: session.walletAddress,
    sessionPublicKey: session.publicKey,
    idempotencyKey,
  });
  const initial = await agent.fetch(url.toString(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  let result = await responseJson(initial);
  if (initial.status !== 402) {
    if (!initial.ok) throw new Error(result?.error || `AgentVTU rejected the airtime order (HTTP ${initial.status}).`);
    if (!result?.order) throw new Error("AgentVTU did not return an airtime order.");
    return result.order;
  }

  const paymentRequiredHeader = initial.headers.get("PAYMENT-REQUIRED");
  if (!paymentRequiredHeader) throw new Error("AgentVTU returned a 402 without an x402 payment challenge.");
  const challenge = decodePaymentRequiredHeader(paymentRequiredHeader);
  const selected = selectX402Requirement(challenge.accepts, { chainId: 42220 });
  if (!selected) throw new Error("AgentVTU's quote has no payment rail supported by this Celo session.");
  const requirement = {
    ...selected,
    x402Version: challenge.x402Version,
    resource: challenge.resource,
  };
  const approvals = await checkX402Approvals(session, requirement);
  if (!approvals.ok) {
    throw new Error("Altana x402 approvals are incomplete: " + approvals.missing.join("; "));
  }
  const spend = await checkX402SpendCap(session, requirement);
  if (!spend.ok) throw await x402SpendCapError(spend, { url: url.toString() });
  const payment = await signX402Payment(session, requirement);

  await new Promise((resolve) => setTimeout(resolve, 1));
  const paid = await agent.fetch(url.toString(), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-PAYMENT": payment.header,
    },
    body,
  });
  result = await responseJson(paid);
  if (paid.status === 402) {
    throw new Error("The facilitator did not accept the Altana payment. The order remains unpaid; check its status before trying again.");
  }
  if (!paid.ok && paid.status !== 202) {
    throw new Error(result?.error || `AgentVTU could not finish the paid airtime order (HTTP ${paid.status}).`);
  }
  if (!result?.order) throw new Error("AgentVTU did not return an order after x402 settlement.");
  return result.order;
}

import { PrivyClient } from "@privy-io/node";
import { getAgentInfo, getAgentsForHuman } from "@selfxyz/agent-sdk";
import pg from "pg";

const { Pool } = pg;
const MAX_BODY_BYTES = 32_000;
let pool;
let privy;

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function json(res, status, payload, headers = {}) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.end(JSON.stringify(payload));
}

export async function readJson(req) {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === "string") return JSON.parse(req.body || "{}");
  if (Buffer.isBuffer(req.body)) {
    try { return JSON.parse(req.body.toString("utf8") || "{}"); } catch {
      throw new HttpError(400, "INVALID_JSON", "Send a valid JSON request.");
    }
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "BODY_TOO_LARGE", "The request is too large.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new HttpError(400, "INVALID_JSON", "Send a valid JSON request.");
  }
}

export function queryValue(req, key) {
  if (req.query && req.query[key] != null) return req.query[key];
  try { return new URL(req.url, "http://localhost").searchParams.get(key); } catch { return null; }
}

export function getPool() {
  if (!process.env.DATABASE_URL) {
    throw new HttpError(503, "DATABASE_NOT_CONFIGURED", "Order storage is unavailable. Configure DATABASE_URL and apply the database migration.");
  }
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 8,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 8_000,
      ssl: process.env.DATABASE_SSL === "false" ? false : {
        rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== "false",
      },
    });
  }
  return pool;
}

function getPrivy() {
  const appId = process.env.VITE_PRIVY_APP_ID;
  const appSecret = process.env.PRIVY_APP_SECRET;
  if (!appId || !appSecret) {
    throw new HttpError(503, "PRIVY_NOT_CONFIGURED", "Privy sign-in is not configured on the server.");
  }
  if (!privy) privy = new PrivyClient({ appId, appSecret });
  return privy;
}

export async function requirePrivyUser(req) {
  const authorization = req.headers.authorization || "";
  const accessToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  const identityToken = req.headers["x-privy-identity-token"];
  if (!accessToken || typeof identityToken !== "string") {
    throw new HttpError(401, "AUTH_REQUIRED", "Sign in with Privy to continue.");
  }

  let accessClaims;
  let identity;
  try {
    const client = getPrivy();
    accessClaims = await client.utils().auth().verifyAccessToken(accessToken);
    identity = await client.utils().auth().verifyIdentityToken(identityToken);
  } catch {
    throw new HttpError(401, "AUTH_INVALID", "Your Privy session could not be verified. Sign in again.");
  }
  if (!accessClaims.user_id || identity.id !== accessClaims.user_id) {
    throw new HttpError(401, "AUTH_MISMATCH", "The Privy access and identity tokens do not match.");
  }

  const walletAddresses = [...new Set((identity.linked_accounts || [])
    .filter((account) => account.type === "wallet" && account.chain_type === "ethereum" && /^0x[0-9a-f]{40}$/i.test(account.address || ""))
    .map((account) => account.address.toLowerCase()))];
  return { userId: accessClaims.user_id, walletAddresses };
}

export function hasCurrentSelfHumanProof(agent) {
  return agent?.isVerified === true && agent?.isProofFresh === true && agent?.hasHumanProof === true;
}

export async function getCurrentVerifiedAgents(walletAddress) {
  const wallet = String(walletAddress || "").toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(wallet)) {
    throw new HttpError(400, "WALLET_REQUIRED", "Connect an Ethereum wallet linked to this Privy account.");
  }
  let agentList;
  try {
    agentList = await getAgentsForHuman(wallet, { network: "mainnet" });
  } catch {
    throw new HttpError(503, "SELF_UNAVAILABLE", "Self Agent ID verification is temporarily unavailable. No order was submitted.");
  }
  if (!agentList.complete) {
    throw new HttpError(503, "SELF_INCOMPLETE", "Self could not return the complete agent list for this wallet. No order was submitted.");
  }
  const candidates = agentList.agents.filter((agent) => agent.isOwner && agent.isVerified);
  const verifiedAgents = [];
  let lookupFailed = false;
  for (const agent of candidates) {
    try {
      const current = await getAgentInfo(agent.agentId, { network: "mainnet" });
      if (String(current.agentId) === String(agent.agentId) && hasCurrentSelfHumanProof(current)) {
        verifiedAgents.push({
          agentId: String(current.agentId),
          agentAddress: String(current.agentAddress).toLowerCase(),
          walletAddress: wallet,
          isVerified: true,
          isProofFresh: true,
          hasHumanProof: true,
        });
      }
    } catch {
      lookupFailed = true;
    }
  }
  if (!verifiedAgents.length && lookupFailed) {
    throw new HttpError(503, "SELF_UNAVAILABLE", "Self could not confirm a current human proof. No order was submitted.");
  }
  return verifiedAgents;
}

export async function requireVerifiedAgent(userId, walletAddress, expectedAgentId) {
  void userId;
  const wallet = String(walletAddress || "").toLowerCase();
  const verifiedAgents = await getCurrentVerifiedAgents(wallet);
  const verified = verifiedAgents.find((agent) => !expectedAgentId || agent.agentId === String(expectedAgentId));
  if (verified) return { agentId: verified.agentId, walletAddress: wallet };
  throw new HttpError(403, "SELF_AGENT_REQUIRED", "This Privy wallet has no currently verified Self Agent ID. Link a verified agent before ordering.");
}

export function requireLinkedWallet(user, walletAddress) {
  const normalized = String(walletAddress || "").toLowerCase();
  if (!normalized || !user.walletAddresses.includes(normalized)) {
    throw new HttpError(403, "WALLET_NOT_LINKED", "Connect a wallet linked to your verified Privy account.");
  }
  return normalized;
}

export async function writeNotification(queryable, notification) {
  const { userId, eventKey, type, title, body, data = {} } = notification;
  await queryable.query(
    `INSERT INTO app_notifications (user_id, event_key, type, title, body, data)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     ON CONFLICT (user_id, event_key) DO NOTHING`,
    [userId, eventKey, type, title, body, JSON.stringify(data)],
  );
}

export async function tryWriteNotification(queryable, notification) {
  try {
    await writeNotification(queryable, notification);
    return true;
  } catch (error) {
    console.error("Could not persist in-app notification:", notification.eventKey, error?.message || error);
    return false;
  }
}

export function getCeloPaymentConfig() {
  const network = process.env.X402_NETWORK || "eip155:42220";
  const facilitator = (process.env.X402_FACILITATOR_URL || "https://api.x402.celo.org").replace(/\/+$/, "");
  const missing = [];
  if (network !== "eip155:42220") missing.push("X402_NETWORK must be eip155:42220");
  if (!process.env.X402_API_KEY) missing.push("X402_API_KEY");
  if (!/^0x[0-9a-f]{40}$/i.test(process.env.X402_PAY_TO || "")) missing.push("X402_PAY_TO");
  if (!/^0x[0-9a-f]{40}$/i.test(process.env.X402_CNGN_ASSET || "")) missing.push("X402_CNGN_ASSET");
  const decimals = Number(process.env.X402_CNGN_DECIMALS);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) missing.push("X402_CNGN_DECIMALS");
  if (missing.length) {
    throw new HttpError(503, "X402_NOT_CONFIGURED", "Celo payment is not ready. Configure " + missing.join(", ") + ".");
  }
  return {
    network,
    facilitator,
    apiKey: process.env.X402_API_KEY,
    payTo: process.env.X402_PAY_TO,
    asset: process.env.X402_CNGN_ASSET,
    decimals,
    name: process.env.X402_CNGN_NAME || "cNGN",
    version: process.env.X402_CNGN_VERSION || "1",
    assetTransferMethod: "permit2",
  };
}

export function paymentRequired(order, config) {
  const atomicAmount = BigInt(order.amount_ngn) * (10n ** BigInt(config.decimals));
  return {
    x402Version: 2,
    error: "Payment required",
    resource: {
      url: "/api/airtime",
      description: "MTN airtime for " + order.phone,
      mimeType: "application/json",
    },
    accepts: [{
      scheme: "exact",
      network: config.network,
      asset: config.asset,
      amount: atomicAmount.toString(),
      payTo: config.payTo,
      maxTimeoutSeconds: 300,
      extra: {
        name: config.name,
        version: config.version,
        assetTransferMethod: config.assetTransferMethod,
      },
    }],
  };
}

export function sendHttpError(res, error) {
  if (error instanceof HttpError) return json(res, error.status, { error: error.message, code: error.code });
  return json(res, 500, { error: "The request could not be completed. No success is recorded until the provider confirms it.", code: "INTERNAL_ERROR" });
}


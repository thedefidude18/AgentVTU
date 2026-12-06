import { getAgentInfo, getAgentsForHuman } from "@selfxyz/agent-sdk/dist/registration-flow.js";
import pg from "pg";
import {
  assertWalletAuthConfigured,
  hasWalletSessionCookie,
  requireSameOrigin,
  walletSessionFromRequest,
} from "./_wallet-auth.js";

const { Pool } = pg;
const MAX_BODY_BYTES = 32_000;
let pool;

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export { hasWalletSessionCookie };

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

export async function requireWalletUser(req) {
  if (!hasWalletSessionCookie(req)) {
    throw new HttpError(401, "AUTH_REQUIRED", "Connect your wallet and sign in to continue.");
  }
  assertWalletAuthConfigured();
  const user = walletSessionFromRequest(req);
  if (!user) {
    throw new HttpError(401, "AUTH_REQUIRED", "Connect your wallet and sign in to continue.");
  }
  if (req.method && req.method !== "GET" && req.method !== "HEAD") {
    requireSameOrigin(req);
  }
  return user;
}

export function hasCurrentSelfHumanProof(agent) {
  return agent?.isVerified === true && agent?.isProofFresh === true && agent?.hasHumanProof === true;
}

export async function getCurrentVerifiedAgents(walletAddress, network = "mainnet") {
  const wallet = String(walletAddress || "").toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(wallet)) {
    throw new HttpError(400, "WALLET_REQUIRED", "Connect a valid EVM wallet.");
  }
  if (network !== "mainnet" && network !== "testnet") {
    throw new HttpError(400, "INVALID_SELF_NETWORK", "Self verification network must be mainnet or testnet.");
  }
  let agentList;
  try {
    agentList = await getAgentsForHuman(wallet, { network });
  } catch {
    throw new HttpError(503, "SELF_UNAVAILABLE", "Self Agent ID verification is temporarily unavailable.");
  }
  if (!agentList.complete) {
    throw new HttpError(503, "SELF_INCOMPLETE", "Self could not return the complete agent list for this wallet.");
  }
  const candidates = agentList.agents.filter((agent) => agent.isOwner && agent.isVerified);
  const verifiedAgents = [];
  let lookupFailed = false;
  for (const agent of candidates) {
    try {
      const current = await getAgentInfo(agent.agentId, { network });
      if (String(current.agentId) === String(agent.agentId) && hasCurrentSelfHumanProof(current)) {
        verifiedAgents.push({
          agentId: String(current.agentId),
          agentAddress: String(current.agentAddress).toLowerCase(),
          walletAddress: wallet,
          network,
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
    throw new HttpError(503, "SELF_UNAVAILABLE", "Self could not confirm a current human proof.");
  }
  return verifiedAgents;
}

export function matchesTestnetAirtimeRegistration(registration, agent, walletAddress) {
  const wallet = String(walletAddress || "").toLowerCase();
  return Boolean(
    registration?.network === "testnet"
    && registration?.stage === "completed"
    && String(registration?.wallet_address || "").toLowerCase() === wallet
    && String(registration?.agent_id || "") === String(agent?.agentId || "")
    && String(registration?.agent_address || "").toLowerCase() === String(agent?.agentAddress || "").toLowerCase()
    && agent?.network === "testnet"
    && agent?.isVerified === true
    && agent?.isProofFresh === true
    && agent?.hasHumanProof === true,
  );
}

export async function getCurrentTestnetAirtimeAgents(pool, userId, walletAddress) {
  const wallet = String(walletAddress || "").toLowerCase();
  const registrations = await pool.query(
    `SELECT wallet_address, agent_address, agent_id, stage, network
     FROM agent_registration_sessions
     WHERE user_id = $1 AND lower(wallet_address) = $2
       AND network = 'testnet' AND stage = 'completed'
       AND agent_id IS NOT NULL AND agent_address IS NOT NULL`,
    [userId, wallet],
  );
  if (!registrations.rowCount) return [];
  const verifiedAgents = await getCurrentVerifiedAgents(wallet, "testnet");
  return verifiedAgents
    .filter((agent) => registrations.rows.some((registration) =>
      matchesTestnetAirtimeRegistration(registration, agent, wallet),
    ));
}

export function parseAirtimeAgentNetwork(value) {
  const network = value === undefined ? "mainnet" : value;
  if (network !== "mainnet" && network !== "testnet") {
    throw new HttpError(400, "INVALID_SELF_NETWORK", "Airtime Self verification network must be mainnet or testnet.");
  }
  return network;
}

export async function requireVerifiedAirtimeAgent(pool, userId, walletAddress, expectedAgentId, network = "mainnet") {
  if (network === "testnet") {
    const agents = await getCurrentTestnetAirtimeAgents(pool, userId, walletAddress);
    const verified = agents.find((agent) => !expectedAgentId || agent.agentId === String(expectedAgentId));
    if (verified) return { agentId: verified.agentId, walletAddress: verified.walletAddress, network: "testnet" };
    throw new HttpError(403, "SELF_AGENT_REQUIRED", "Link a completed Celo Sepolia Self registration with a current human proof before airtime testing.");
  }
  if (network !== "mainnet") {
    throw new HttpError(400, "INVALID_SELF_NETWORK", "Airtime Self verification network must be mainnet or testnet.");
  }
  const verified = await requireVerifiedAgent(userId, walletAddress, expectedAgentId);
  return { ...verified, network: "mainnet" };
}

export async function requireVerifiedAgent(userId, walletAddress, expectedAgentId) {
  void userId;
  const wallet = String(walletAddress || "").toLowerCase();
  const verifiedAgents = await getCurrentVerifiedAgents(wallet);
  const verified = verifiedAgents.find((agent) => !expectedAgentId || agent.agentId === String(expectedAgentId));
  if (verified) return { agentId: verified.agentId, walletAddress: wallet };
  throw new HttpError(403, "SELF_AGENT_REQUIRED", "This wallet has no currently verified Self Agent ID. Link a verified agent before ordering.");
}

export function requireLinkedWallet(user, walletAddress) {
  const normalized = String(walletAddress || "").toLowerCase();
  if (!normalized || !user.walletAddresses.includes(normalized)) {
    throw new HttpError(403, "WALLET_NOT_LINKED", "Use the wallet that signed in to AgentVTU.");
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

function buildCeloPaymentConfig(requireFacilitator) {
  const network = process.env.X402_NETWORK || "eip155:42220";
  const facilitator = (process.env.X402_FACILITATOR_URL || "https://api.x402.celo.org").replace(/\/+$/, "");
  const missing = [];
  if (network !== "eip155:42220") missing.push("X402_NETWORK must be eip155:42220");
  if (requireFacilitator && !process.env.X402_API_KEY) missing.push("X402_API_KEY");
  if (!/^0x[0-9a-f]{40}$/i.test(process.env.X402_PAY_TO || "")) missing.push("X402_PAY_TO");
  if (!/^0x[0-9a-f]{40}$/i.test(process.env.X402_CNGN_ASSET || "")) missing.push("X402_CNGN_ASSET");
  const decimals = Number(process.env.X402_CNGN_DECIMALS);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) missing.push("X402_CNGN_DECIMALS");
  if (missing.length) {
    throw new HttpError(
      503,
      requireFacilitator ? "X402_NOT_CONFIGURED" : "CELO_DIRECT_PAYMENT_NOT_CONFIGURED",
      "Celo payment is not ready. Configure " + missing.join(", ") + ".",
    );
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

export function getCeloPaymentConfig() {
  return buildCeloPaymentConfig(true);
}

export function getCeloDirectPaymentConfig() {
  return { ...buildCeloPaymentConfig(false), assetTransferMethod: undefined };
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
        ...(config.assetTransferMethod ? { assetTransferMethod: config.assetTransferMethod } : {}),
      },
    }],
  };
}

export function sendHttpError(res, error) {
  if (error instanceof HttpError) return json(res, error.status, { error: error.message, code: error.code });
  return json(res, 500, { error: "The request could not be completed. No success is recorded until the provider confirms it.", code: "INTERNAL_ERROR" });
}


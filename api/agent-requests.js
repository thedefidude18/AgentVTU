import { getAgentInfo } from "@selfxyz/agent-sdk/dist/registration-flow.js";
import { SelfAgentVerifier } from "@selfxyz/agent-sdk/dist/SelfAgentVerifier.js";
import {
  getPool,
  hasCurrentSelfHumanProof,
  HttpError,
  json,
  queryValue,
  requireLinkedWallet,
  requireWalletUser,
  hasWalletSessionCookie,
  requireVerifiedAgent,
  sendHttpError,
} from "./_shared.js";

const MAX_BODY_BYTES = 16_000;
const REQUEST_TTL_MS = 10 * 60 * 1000;
export const config = { api: { bodyParser: false } };
const REQUESTER_VERIFIER = SelfAgentVerifier.create()
  .network("mainnet")
  .sybilLimit(0)
  .rateLimit({ perMinute: 20, perHour: 200 })
  .build();

function header(req, name) {
  const value = req.headers?.[name];
  return Array.isArray(value) ? value[0] : value;
}

export async function readSignedJson(req) {
  let raw = req.rawBody;
  if (raw == null && (typeof req.body === "string" || Buffer.isBuffer(req.body))) raw = req.body;
  if (raw == null && (req.body == null || typeof req.body !== "object")) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) throw new HttpError(413, "BODY_TOO_LARGE", "The request is too large.");
      chunks.push(chunk);
    }
    raw = Buffer.concat(chunks);
  }
  if (raw == null) throw new HttpError(400, "RAW_BODY_REQUIRED", "The signed request must preserve its original JSON body bytes.");
  const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw));
  if (bytes.length > MAX_BODY_BYTES) throw new HttpError(413, "BODY_TOO_LARGE", "The request is too large.");
  const text = bytes.toString("utf8");
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new HttpError(400, "INVALID_JSON", "Send a valid JSON request.");
  }
  if (!body || Array.isArray(body) || typeof body !== "object") {
    throw new HttpError(400, "INVALID_BODY", "Send a JSON object.");
  }
  return { body, text };
}

export async function verifySignedAgent(req, body) {
  const signature = header(req, "x-self-agent-signature");
  const timestamp = header(req, "x-self-agent-timestamp");
  if (typeof signature !== "string" || typeof timestamp !== "string") {
    throw new HttpError(401, "SELF_SIGNATURE_REQUIRED", "Sign this request with a registered Self Agent ID.");
  }
  let result;
  try {
    result = await REQUESTER_VERIFIER.verify({
      signature,
      timestamp,
      method: req.method,
      url: req.originalUrl || req.url || "/api/agent-requests",
      body,
      keytype: header(req, "x-self-agent-keytype"),
      agentKey: header(req, "x-self-agent-key"),
    });
  } catch {
    throw new HttpError(503, "SELF_UNAVAILABLE", "Self Agent ID verification is unavailable. The request was not stored.");
  }
  if (!result.valid) throw new HttpError(401, "SELF_SIGNATURE_INVALID", result.error || "The Self Agent ID signature is invalid or expired.");
  let agent;
  try {
    agent = await getAgentInfo(Number(result.agentId), { network: "mainnet" });
  } catch {
    throw new HttpError(503, "SELF_UNAVAILABLE", "Self could not confirm the requesting agent's current human proof.");
  }
  if (String(agent.agentId) !== String(result.agentId) || !hasCurrentSelfHumanProof(agent)) {
    throw new HttpError(403, "SELF_AGENT_REQUIRED", "The requesting agent must have a current verified Self human proof.");
  }
  return String(agent.agentId);
}

function validateExpiry(value) {
  const now = Date.now();
  if (value != null && typeof value !== "string") {
    throw new HttpError(400, "INVALID_EXPIRY", "Request expiry must be an ISO timestamp.");
  }
  const expiry = value == null ? now + 5 * 60 * 1000 : Date.parse(value);
  if (!Number.isFinite(expiry) || expiry < now + 30_000 || expiry > now + REQUEST_TTL_MS) {
    throw new HttpError(400, "INVALID_EXPIRY", "Request expiry must be within the next 30 seconds to 10 minutes.");
  }
  return new Date(expiry);
}

export function requestInput(body, requesterAgentId) {
  const requestId = String(body.requestId || "");
  if (!/^[A-Za-z0-9._:-]{12,128}$/.test(requestId)) {
    throw new HttpError(400, "REQUEST_ID_REQUIRED", "Provide a unique requestId between 12 and 128 characters.");
  }
  const service = String(body.service || "airtime").toLowerCase();
  if (service === "data") {
    throw new HttpError(422, "DATA_CATALOG_NOT_CONFIGURED", "Data requests are not enabled until MTN data plans and provider pricing are configured server-side.");
  }
  if (service !== "airtime") throw new HttpError(422, "UNSUPPORTED_SERVICE", "Only MTN airtime requests are enabled for agent-to-agent checkout.");
  const network = String(body.network || "").toUpperCase();
  if (network !== "MTN") throw new HttpError(422, "UNSUPPORTED_NETWORK", "Only MTN airtime is currently enabled.");
  const phone = String(body.phone || "").replace(/\D/g, "");
  if (!/^(?:0[789][01]\d{8}|234[789][01]\d{8})$/.test(phone)) {
    throw new HttpError(400, "INVALID_PHONE", "Provide a valid Nigerian beneficiary phone number.");
  }
  const amount = Number(body.amount);
  if (!Number.isInteger(amount) || amount < 50 || amount > 5000) {
    throw new HttpError(400, "INVALID_AMOUNT", "Airtime requests must be between ₦50 and ₦5,000.");
  }
  const beneficiaryAgentId = String(body.beneficiaryAgentId || requesterAgentId);
  if (!/^\d{1,20}$/.test(beneficiaryAgentId) || !Number.isSafeInteger(Number(beneficiaryAgentId))) {
    throw new HttpError(400, "INVALID_BENEFICIARY_AGENT", "Provide a valid beneficiary Self Agent ID.");
  }
  return {
    requestId,
    requesterAgentId,
    beneficiaryAgentId,
    phone,
    network,
    service,
    amount,
    asset: "cNGN",
    expiresAt: validateExpiry(body.expiresAt),
    hasExplicitExpiry: body.expiresAt != null,
  };
}

async function verifyBeneficiary(agentId, requesterAgentId) {
  if (agentId === requesterAgentId) return;
  let info;
  try {
    info = await getAgentInfo(Number(agentId), { network: "mainnet" });
  } catch {
    throw new HttpError(503, "SELF_UNAVAILABLE", "The beneficiary Self Agent ID could not be verified right now.");
  }
  if (!hasCurrentSelfHumanProof(info)) {
    throw new HttpError(403, "BENEFICIARY_AGENT_UNVERIFIED", "The beneficiary must have a current Self human proof.");
  }
}

function publicRequest(row, { includePhone = false } = {}) {
  const orderStatus = row.order_status === "delivered" ? "fulfilled" : row.order_status;
  return {
    id: row.id,
    requestId: row.request_id,
    requestingAgentId: row.requesting_agent_id,
    beneficiaryAgentId: row.beneficiary_agent_id,
    ...(includePhone ? { phone: row.phone } : { phoneSuffix: row.phone.slice(-4) }),
    network: row.network,
    service: row.service,
    amount: Number(row.amount_ngn),
    asset: row.asset,
    status: orderStatus || row.status,
    expiresAt: row.expires_at,
    quoteExpiresAt: row.claimed_at ? new Date(new Date(row.claimed_at).getTime() + 5 * 60 * 1000) : null,
    payerAgentId: row.payer_agent_id || null,
    order: row.order_id ? {
      id: row.order_id,
      status: orderStatus,
      settlementHash: row.settlement_tx || null,
      providerReference: row.vtpass_transaction_id || null,
    } : null,
    createdAt: row.created_at,
  };
}

async function createRequest(req, res, pool) {
  const { body, text } = await readSignedJson(req);
  const requesterAgentId = await verifySignedAgent(req, text);
  const input = requestInput(body, requesterAgentId);
  await verifyBeneficiary(input.beneficiaryAgentId, requesterAgentId);
  const result = await pool.query(
    `INSERT INTO agent_recharge_requests
     (request_id, requesting_agent_id, beneficiary_agent_id, phone, network, service, amount_ngn, asset, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (requesting_agent_id, request_id) DO NOTHING
     RETURNING *`,
    [input.requestId, input.requesterAgentId, input.beneficiaryAgentId, input.phone, input.network, input.service, input.amount, input.asset, input.expiresAt],
  );
  const row = result.rows[0] || (await pool.query(
    "SELECT * FROM agent_recharge_requests WHERE requesting_agent_id = $1 AND request_id = $2",
    [input.requesterAgentId, input.requestId],
  )).rows[0];
  if (!row) throw new HttpError(500, "REQUEST_STORE_FAILED", "The request could not be saved.");
  if (row.phone !== input.phone || Number(row.amount_ngn) !== input.amount || row.network !== input.network ||
      row.service !== input.service || row.beneficiary_agent_id !== input.beneficiaryAgentId ||
      (input.hasExplicitExpiry && new Date(row.expires_at).getTime() !== input.expiresAt.getTime())) {
    throw new HttpError(409, "REQUEST_ID_CONFLICT", "This requestId is already bound to different request details.");
  }
  if (row.status === "expired") throw new HttpError(410, "REQUEST_EXPIRED", "This agent recharge request has expired.");
  return json(res, result.rowCount ? 201 : 200, { request: publicRequest(row, { includePhone: true }) });
}

async function requirePayer(req, body = {}) {
  const user = await requireWalletUser(req);
  const walletAddress = requireLinkedWallet(user, body.walletAddress || queryValue(req, "walletAddress"));
  const agent = await requireVerifiedAgent(user.userId, walletAddress, body.payerAgentId || queryValue(req, "payerAgentId"));
  return { user, walletAddress, agent };
}

async function listInbox(req, res, pool) {
  const { user, walletAddress } = await requirePayer(req);
  await pool.query(
    "UPDATE agent_recharge_requests SET status = 'expired', updated_at = now() WHERE status = 'pending' AND expires_at <= now()",
  );
  const result = await pool.query(
    `SELECT r.*, o.id AS order_id, o.status AS order_status,
            o.settlement_tx, o.vtpass_transaction_id
     FROM agent_recharge_requests r
     LEFT JOIN airtime_orders o ON o.agent_request_id = r.id
     WHERE (r.status = 'pending' AND r.payer_user_id IS NULL AND r.expires_at > now())
       OR (r.payer_user_id = $1 AND r.status IN
         ('accepted', 'payment_required', 'settling', 'settlement_unknown', 'paid',
          'fulfillment_pending', 'fulfillment_unknown', 'fulfilled', 'failed', 'blocked', 'expired'))
     ORDER BY r.created_at ASC LIMIT 50`,
    [user.userId],
  );
  return json(res, 200, {
    requests: result.rows.map((row) => publicRequest(row, { includePhone: row.payer_user_id === user.userId })),
    payerWallet: walletAddress,
  });
}

async function getRequest(req, res, pool, requestId) {
  const rowResult = await pool.query(
    `SELECT r.*, o.id AS order_id, o.status AS order_status,
            o.settlement_tx, o.vtpass_transaction_id
     FROM agent_recharge_requests r
     LEFT JOIN airtime_orders o ON o.agent_request_id = r.id
     WHERE r.id = $1`,
    [requestId],
  );
  const row = rowResult.rows[0];
  if (!row) throw new HttpError(404, "REQUEST_NOT_FOUND", "Agent recharge request not found.");

  if (hasWalletSessionCookie(req)) {
    const payer = await requirePayer(req);
    if (row.payer_user_id !== payer.user.userId || row.payer_wallet_address !== payer.walletAddress ||
        row.payer_agent_id !== payer.agent.agentId) {
      throw new HttpError(404, "REQUEST_NOT_FOUND", "Agent recharge request not found.");
    }
    return json(res, 200, { request: publicRequest(row, { includePhone: true }) });
  }

  const callerAgentId = await verifySignedAgent(req, "");
  if (callerAgentId !== row.requesting_agent_id) {
    throw new HttpError(404, "REQUEST_NOT_FOUND", "Agent recharge request not found.");
  }
  return json(res, 200, { request: publicRequest(row, { includePhone: true }) });
}

async function acceptRequest(req, res, pool, requestId) {
  const body = await readJsonForPayer(req);
  const { user, walletAddress, agent } = await requirePayer(req, body);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query("SELECT * FROM agent_recharge_requests WHERE id = $1 FOR UPDATE", [requestId]);
    const row = result.rows[0];
    if (!row) throw new HttpError(404, "REQUEST_NOT_FOUND", "Agent recharge request not found.");
    if (row.status === "pending" && new Date(row.expires_at).getTime() <= Date.now()) {
      await client.query("UPDATE agent_recharge_requests SET status = 'expired', updated_at = now() WHERE id = $1", [requestId]);
      await client.query("COMMIT");
      return json(res, 410, { error: "This agent recharge request has expired.", code: "REQUEST_EXPIRED" });
    }
    if (row.status === "accepted" && row.payer_user_id === user.userId &&
        row.payer_wallet_address === walletAddress && row.payer_agent_id === agent.agentId) {
      await client.query("COMMIT");
      return json(res, 200, { request: publicRequest(row, { includePhone: true }) });
    }
    if (row.status !== "pending") throw new HttpError(409, "REQUEST_UNAVAILABLE", "This request is no longer available for approval.");
    const updated = await client.query(
      `UPDATE agent_recharge_requests SET status = 'accepted', payer_user_id = $2,
       payer_agent_id = $3, payer_wallet_address = $4, claimed_at = now(), updated_at = now()
       WHERE id = $1 RETURNING *`,
      [requestId, user.userId, agent.agentId, walletAddress],
    );
    await client.query("COMMIT");
    return json(res, 200, { request: publicRequest(updated.rows[0], { includePhone: true }) });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function readJsonForPayer(req) {
  const raw = req.body;
  if (raw && typeof raw === "object" && !Buffer.isBuffer(raw)) return raw;
  if (typeof raw === "string") {
    try { return JSON.parse(raw || "{}"); } catch { throw new HttpError(400, "INVALID_JSON", "Send a valid JSON request."); }
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "BODY_TOO_LARGE", "The request is too large.");
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch {
    throw new HttpError(400, "INVALID_JSON", "Send a valid JSON request.");
  }
}

async function listMine(req, res, pool) {
  const requesterAgentId = await verifySignedAgent(req, "");
  const result = await pool.query(
    `SELECT r.*, o.id AS order_id, o.status AS order_status,
            o.settlement_tx, o.vtpass_transaction_id
     FROM agent_recharge_requests r
     LEFT JOIN airtime_orders o ON o.agent_request_id = r.id
     WHERE r.requesting_agent_id = $1
     ORDER BY r.created_at DESC LIMIT 50`,
    [requesterAgentId],
  );
  return json(res, 200, { requests: result.rows.map((row) => publicRequest(row, { includePhone: true })) });
}

export default async function handler(req, res) {
  try {
    const pool = getPool();
    await pool.query(
      `UPDATE agent_recharge_requests SET status = 'expired', updated_at = now()
       WHERE (status = 'pending' AND expires_at <= now())
          OR (status = 'accepted' AND claimed_at <= now() - interval '5 minutes')`,
    );
    const requestId = String(queryValue(req, "requestId") || "");
    const action = String(queryValue(req, "action") || "");
    if (req.method === "POST" && !requestId) return await createRequest(req, res, pool);
    if (req.method === "GET" && requestId) return await getRequest(req, res, pool, requestId);
    if (req.method === "GET" && queryValue(req, "inbox") === "1") return await listInbox(req, res, pool);
    if (req.method === "GET" && queryValue(req, "mine") === "1") return await listMine(req, res, pool);
    if (req.method === "POST" && action === "accept" && requestId) return await acceptRequest(req, res, pool, requestId);
    res.setHeader("Allow", "GET, POST");
    throw new HttpError(405, "METHOD_NOT_ALLOWED", "Use a signed POST to request service, or GET/POST request IDs to inspect and approve.");
  } catch (error) {
    return sendHttpError(res, error);
  }
}

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { requestRegistration } from "@selfxyz/agent-sdk/dist/registration-flow.js";
import {
  getPool,
  HttpError,
  json,
  readJson,
  requireLinkedWallet,
  requireWalletUser,
  sendHttpError,
} from "./_shared.js";

export const config = { api: { bodyParser: true } };

function sessionEncryptionKey() {
  const encoded = process.env.SELF_REGISTRATION_ENCRYPTION_KEY || "";
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32) {
    throw new HttpError(503, "REGISTRATION_ENCRYPTION_NOT_CONFIGURED", "Configure a 32-byte SELF_REGISTRATION_ENCRYPTION_KEY before starting agent registration.");
  }
  return key;
}

export function encryptSessionToken(token) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", sessionEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), authTag.toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export function decryptSessionToken(value) {
  const [version, ivText, authTagText, ciphertextText] = String(value || "").split(".");
  if (version !== "v1" || !ivText || !authTagText || !ciphertextText) {
    throw new HttpError(500, "REGISTRATION_SESSION_INVALID", "The encrypted Self session token is invalid.");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", sessionEncryptionKey(), Buffer.from(ivText, "base64url"));
    decipher.setAuthTag(Buffer.from(authTagText, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertextText, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new HttpError(500, "REGISTRATION_SESSION_DECRYPT_FAILED", "The Self session token could not be decrypted. Check the configured encryption key.");
  }
}

function baseUrl() {
  return (process.env.SELF_AGENT_API_BASE || "https://agent-api.self.xyz").replace(/\/+$/, "");
}

export function parseRegistrationNetwork(value) {
  const network = value === undefined ? "mainnet" : value;
  if (network !== "mainnet" && network !== "testnet") {
    throw new HttpError(400, "INVALID_REGISTRATION_NETWORK", "Registration network must be mainnet or testnet.");
  }
  return network;
}

async function pollStatus(session) {
  const response = await fetch(`${baseUrl()}/api/agent/register/status`, {
    headers: { Authorization: `Bearer ${decryptSessionToken(session.session_token_ciphertext)}` },
  });
  const payload = await response.json().catch(() => null);
  if (response.status === 410) {
    throw new HttpError(410, "REGISTRATION_EXPIRED", "The Self registration session has expired.");
  }
  if (!response.ok) {
    throw new HttpError(502, "REGISTRATION_STATUS_FAILED", payload?.error || "The Self registration status could not be loaded.");
  }
  return payload;
}

async function initRegistration(req, res, pool, providedBody) {
  const user = await requireWalletUser(req);
  const body = providedBody || await readJson(req);
  const walletAddress = requireLinkedWallet(user, body.walletAddress);
  const network = parseRegistrationNetwork(body.network);
  sessionEncryptionKey();
  const session = await requestRegistration({
    mode: "linked",
    network,
    humanAddress: walletAddress,
    disclosures: { minimumAge: 18 },
  });

  const result = await pool.query(
    `INSERT INTO agent_registration_sessions
     (user_id, wallet_address, session_token_ciphertext, agent_address, stage, deep_link, scan_url, expires_at, network)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING *`,
    [user.userId, walletAddress, encryptSessionToken(session.sessionToken), session.agentAddress,
      session.stage, session.deepLink, session.scanUrl,
      session.expiresAt ? new Date(session.expiresAt) : null, network],
  );
  return json(res, 201, { registration: publicRegistration(result.rows[0]) });
}

function publicRegistration(row) {
  return {
    id: row.id,
    agentAddress: row.agent_address,
    agentId: row.agent_id,
    stage: row.stage,
    deepLink: row.deep_link,
    scanUrl: row.scan_url,
    network: row.network || "mainnet",
    expiresAt: row.expires_at,
  };
}

async function statusRegistration(req, res, pool, providedBody) {
  const user = await requireWalletUser(req);
  const body = req.method === "GET" ? req.query || {} : (providedBody || {});
  const id = String(body.id || body.registrationId || "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(400, "REGISTRATION_ID_REQUIRED", "Provide a registration session ID.");
  const found = await pool.query(
    "SELECT * FROM agent_registration_sessions WHERE id = $1 AND user_id = $2",
    [id, user.userId],
  );
  if (!found.rows[0]) throw new HttpError(404, "REGISTRATION_NOT_FOUND", "Registration session not found.");
  const row = found.rows[0];
  if (["completed", "failed", "expired"].includes(row.stage)) {
    return json(res, 200, { registration: publicRegistration(row) });
  }

  let status;
  try {
    status = await pollStatus(row);
  } catch (error) {
    if (error instanceof HttpError && error.status === 410) {
      await pool.query(
        "UPDATE agent_registration_sessions SET stage = 'expired', updated_at = now() WHERE id = $1",
        [row.id],
      );
    }
    throw error;
  }
  const stage = status.stage === "completed" ? "completed"
    : status.stage === "failed" ? "failed"
      : status.stage === "expired" ? "expired"
        : status.stage;
  const updated = await pool.query(
    `UPDATE agent_registration_sessions
     SET session_token_ciphertext = $2, stage = $3, agent_address = COALESCE($4, agent_address),
         agent_id = COALESCE($5, agent_id), updated_at = now()
     WHERE id = $1
     RETURNING *`,
    [row.id, encryptSessionToken(status.sessionToken || decryptSessionToken(row.session_token_ciphertext)), stage,
      status.agentAddress || null, status.agentId != null ? String(status.agentId) : null],
  );
  return json(res, 200, { registration: publicRegistration(updated.rows[0]) });
}

export default async function handler(req, res) {
  try {
    const pool = getPool();
    if (req.method === "POST") {
      let body;
      try { body = await readJson(req); } catch (error) { throw error; }
      if (body.action === "status") return await statusRegistration(req, res, pool, body);
      return await initRegistration(req, res, pool, body);
    }
    if (req.method === "GET") return await statusRegistration(req, res, pool);
    res.setHeader("Allow", "GET, POST");
    throw new HttpError(405, "METHOD_NOT_ALLOWED", "Use GET or POST for agent registration.");
  } catch (error) {
    return sendHttpError(res, error);
  }
}

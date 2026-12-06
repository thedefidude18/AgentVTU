import { HttpError, getPool, json, readJson, sendHttpError } from "./_shared.js";
import {
  appOrigin,
  assertWalletAuthConfigured,
  createSignInMessage,
  createWalletNonce,
  createWalletSession,
  requireSameOrigin,
  WALLET_CHALLENGE_SECONDS,
  walletSessionCookie,
  walletSessionFromRequest,
  verifySignInSignature,
} from "./_wallet-auth.js";

const ADDRESS_PATTERN = /^0x[0-9a-f]{40}$/i;

async function issueChallenge(req, res, body) {
  const origin = appOrigin();
  assertWalletAuthConfigured();
  requireSameOrigin(req, origin);
  const address = String(body.address || "").toLowerCase();
  if (!ADDRESS_PATTERN.test(address)) throw new HttpError(400, "WALLET_INVALID", "Connect a valid EVM wallet.");

  const nonce = createWalletNonce();
  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + WALLET_CHALLENGE_SECONDS * 1000);
  const message = createSignInMessage({
    origin,
    address,
    nonce,
    issuedAt: issuedAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
  });
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [address]);
    const recent = await client.query(
      `SELECT COUNT(*)::int AS count FROM wallet_auth_challenges
       WHERE wallet_address = $1 AND created_at > now() - interval '1 minute'`,
      [address],
    );
    if (Number(recent.rows[0].count) >= 10) {
      throw new HttpError(429, "LOGIN_RATE_LIMITED", "Too many wallet sign-in attempts. Wait a minute and try again.");
    }
    await client.query("DELETE FROM wallet_auth_challenges WHERE expires_at < now() OR consumed_at < now() - interval '1 day'");
    await client.query(
      `INSERT INTO wallet_auth_challenges (nonce, wallet_address, message, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [nonce, address, message, expiresAt],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  return json(res, 200, { nonce, message, expiresAt: expiresAt.toISOString() });
}

async function verifyChallenge(req, res, body) {
  const origin = appOrigin();
  requireSameOrigin(req, origin);
  const address = String(body.address || "").toLowerCase();
  const nonce = String(body.nonce || "");
  const signature = String(body.signature || "");
  if (!ADDRESS_PATTERN.test(address) || !/^[A-Za-z0-9_-]{32}$/.test(nonce) || !signature) {
    throw new HttpError(400, "LOGIN_FIELDS_INVALID", "The wallet login response is incomplete. Start sign-in again.");
  }

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `SELECT wallet_address, message, expires_at, consumed_at
       FROM wallet_auth_challenges WHERE nonce = $1 FOR UPDATE`,
      [nonce],
    );
    const challenge = result.rows[0];
    if (!challenge || challenge.consumed_at || new Date(challenge.expires_at).getTime() <= Date.now()) {
      throw new HttpError(401, "LOGIN_CHALLENGE_EXPIRED", "This wallet login request expired or was already used. Try again.");
    }
    if (challenge.wallet_address !== address) {
      throw new HttpError(401, "LOGIN_ADDRESS_MISMATCH", "The connected wallet changed. Start sign-in again.");
    }
    await verifySignInSignature({ address, message: challenge.message, signature });
    await client.query("UPDATE wallet_auth_challenges SET consumed_at = now() WHERE nonce = $1", [nonce]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  const token = createWalletSession(address);
  res.setHeader("Set-Cookie", walletSessionCookie(token));
  return json(res, 200, { authenticated: true, address });
}

export default async function handler(req, res) {
  try {
    if (req.method === "GET") {
      const user = walletSessionFromRequest(req);
      if (!user) throw new HttpError(401, "AUTH_REQUIRED", "Connect your wallet and sign in to continue.");
      return json(res, 200, { authenticated: true, address: user.address });
    }
    if (req.method === "DELETE") {
      requireSameOrigin(req, appOrigin());
      res.setHeader("Set-Cookie", walletSessionCookie("", { clear: true }));
      return json(res, 200, { authenticated: false });
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST, DELETE");
      throw new HttpError(405, "METHOD_NOT_ALLOWED", "Use POST to sign in, GET to check the session, or DELETE to sign out.");
    }

    const body = await readJson(req);
    if (body.action === "challenge") return await issueChallenge(req, res, body);
    if (body.action === "verify") return await verifyChallenge(req, res, body);
    throw new HttpError(400, "AUTH_ACTION_INVALID", "Choose a supported wallet authentication action.");
  } catch (error) {
    if (!(error instanceof HttpError)) {
      console.error("Wallet authentication request failed", {
        name: error instanceof Error ? error.name : typeof error,
        code: error && typeof error === "object" ? error.code : undefined,
        message: error instanceof Error ? error.message : String(error),
      });
    }
    return sendHttpError(res, error);
  }
}

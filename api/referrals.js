import { randomBytes } from "node:crypto";
import { getPool, HttpError, json, readJson, requireWalletUser, sendHttpError, writeNotification } from "./_shared.js";

const REFERRAL_CODE_PATTERN = /^AV-[A-F0-9]{12}$/;

export function normalizeReferralCode(value) {
  const code = String(value || "").trim().toUpperCase();
  if (!REFERRAL_CODE_PATTERN.test(code)) {
    throw new HttpError(400, "INVALID_REFERRAL_CODE", "Enter a valid AgentVTU referral code.");
  }
  return code;
}

async function ensureReferralCode(pool, userId) {
  const current = await pool.query("SELECT code FROM referral_codes WHERE user_id = $1", [userId]);
  if (current.rowCount) return current.rows[0].code;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = "AV-" + randomBytes(6).toString("hex").toUpperCase();
    const inserted = await pool.query(
      "INSERT INTO referral_codes (user_id, code) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING code",
      [userId, code],
    );
    if (inserted.rowCount) return inserted.rows[0].code;
    const raced = await pool.query("SELECT code FROM referral_codes WHERE user_id = $1", [userId]);
    if (raced.rowCount) return raced.rows[0].code;
  }
  throw new HttpError(503, "REFERRAL_CODE_UNAVAILABLE", "Could not create a referral code right now. Try again shortly.");
}

async function getReferralSummary(pool, userId) {
  const code = await ensureReferralCode(pool, userId);
  const [counts, attribution] = await Promise.all([
    pool.query("SELECT COUNT(*)::int AS count FROM referral_attributions WHERE referrer_user_id = $1", [userId]),
    pool.query(
      "SELECT code, created_at FROM referral_attributions WHERE referred_user_id = $1 LIMIT 1",
      [userId],
    ),
  ]);
  return {
    code,
    referralCount: Number(counts.rows[0].count),
    attributed: Boolean(attribution.rowCount),
  };
}

async function claimReferral(pool, userId, body) {
  const code = normalizeReferralCode(body.code);
  const source = body.source === undefined ? "link" : body.source;
  if (!["manual", "link"].includes(source)) {
    throw new HttpError(400, "INVALID_REFERRAL_SOURCE", "Referral source must be link or manual.");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const owner = await client.query("SELECT user_id FROM referral_codes WHERE code = $1", [code]);
    if (!owner.rowCount) throw new HttpError(404, "REFERRAL_CODE_NOT_FOUND", "That referral code does not exist.");
    const referrerUserId = owner.rows[0].user_id;
    if (referrerUserId === userId) {
      throw new HttpError(400, "SELF_REFERRAL", "You cannot apply your own referral code.");
    }
    const inserted = await client.query(
      `INSERT INTO referral_attributions (code, referrer_user_id, referred_user_id, source)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (referred_user_id) DO NOTHING
       RETURNING id`,
      [code, referrerUserId, userId, source],
    );
    if (!inserted.rowCount) {
      await client.query("COMMIT");
      return { claimed: false, alreadyAttributed: true };
    }
    await writeNotification(client, {
      userId: referrerUserId,
      eventKey: "referral:" + inserted.rows[0].id,
      type: "referral",
      title: "A referral joined AgentVTU",
      body: "Someone joined using your referral code.",
      data: { referralId: inserted.rows[0].id },
    });
    await client.query("COMMIT");
    return { claimed: true, alreadyAttributed: false };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export default async function handler(req, res) {
  try {
    const user = await requireWalletUser(req);
    const pool = getPool();
    if (req.method === "GET") {
      const summary = await getReferralSummary(pool, user.userId);
      return json(res, 200, summary);
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      throw new HttpError(405, "METHOD_NOT_ALLOWED", "Use GET to load referral details or POST to apply a code.");
    }
    const body = await readJson(req);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new HttpError(400, "INVALID_REFERRAL_REQUEST", "Send a referral code to apply.");
    }
    const result = await claimReferral(pool, user.userId, body);
    const summary = await getReferralSummary(pool, user.userId);
    return json(res, 200, { ...summary, ...result });
  } catch (error) {
    return sendHttpError(res, error);
  }
}

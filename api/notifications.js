import { getPool, HttpError, json, queryValue, readJson, requireWalletUser, sendHttpError } from "./_shared.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function notificationLimit(value) {
  if (value == null || value === "") return 30;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 30;
  return Math.max(1, Math.min(50, Math.trunc(parsed)));
}

export default async function handler(req, res) {
  try {
    const user = await requireWalletUser(req);
    const pool = getPool();

    if (req.method === "GET") {
      const limit = notificationLimit(queryValue(req, "limit"));
      const [items, unread] = await Promise.all([
        pool.query(
          `SELECT id, type, title, body, data, created_at, read_at
           FROM app_notifications WHERE user_id = $1
           ORDER BY created_at DESC LIMIT $2`,
          [user.userId, limit],
        ),
        pool.query("SELECT COUNT(*)::int AS count FROM app_notifications WHERE user_id = $1 AND read_at IS NULL", [user.userId]),
      ]);
      return json(res, 200, {
        notifications: items.rows.map((row) => ({
          id: row.id,
          type: row.type,
          title: row.title,
          body: row.body,
          data: row.data,
          createdAt: row.created_at,
          readAt: row.read_at,
        })),
        unreadCount: Number(unread.rows[0].count),
      });
    }

    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      throw new HttpError(405, "METHOD_NOT_ALLOWED", "Use GET to load notifications or POST to mark them as read.");
    }

    const body = await readJson(req);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new HttpError(400, "INVALID_NOTIFICATION_ACTION", "Send a notification read action.");
    }
    if (body.action === "read_all") {
      const result = await pool.query(
        "UPDATE app_notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL",
        [user.userId],
      );
      return json(res, 200, { updated: result.rowCount });
    }
    if (body.action !== "read" || typeof body.id !== "string" || !UUID_PATTERN.test(body.id)) {
      throw new HttpError(400, "INVALID_NOTIFICATION_ACTION", "Provide a notification ID to mark as read, or use read_all.");
    }
    const result = await pool.query(
      "UPDATE app_notifications SET read_at = COALESCE(read_at, now()) WHERE id = $1 AND user_id = $2 RETURNING id, read_at",
      [body.id, user.userId],
    );
    if (!result.rowCount) throw new HttpError(404, "NOTIFICATION_NOT_FOUND", "That notification was not found.");
    return json(res, 200, { id: result.rows[0].id, readAt: result.rows[0].read_at });
  } catch (error) {
    return sendHttpError(res, error);
  }
}

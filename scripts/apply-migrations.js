import fs from "node:fs";
import path from "node:path";
import pg from "pg";

function loadLocalEnv() {
  const file = path.resolve(".env.local");
  if (!fs.existsSync(file)) return;

  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator < 1) continue;
    const key = line.slice(0, separator);
    if (process.env[key] == null) {
      process.env[key] = line.slice(separator + 1);
    }
  }
}

loadLocalEnv();

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not configured.");
  process.exit(2);
}

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 10_000,
  ssl: process.env.DATABASE_SSL === "false" ? false : {
    rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== "false",
  },
});

try {
  await pool.query("SELECT 1");
  const migrationDir = path.resolve("db/migrations");
  const files = fs.readdirSync(migrationDir)
    .filter((file) => /^\d+.*\.sql$/.test(file))
    .sort();

  for (const file of files) {
    await pool.query(fs.readFileSync(path.join(migrationDir, file), "utf8"));
    console.log(`Applied ${file}`);
  }

  const result = await pool.query(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name IN ('airtime_orders', 'airtime_order_events', 'agent_recharge_requests', 'agent_registration_sessions')
    ORDER BY table_name
  `);
  console.log(`Verified tables: ${result.rows.map((row) => row.table_name).join(", ")}`);
} catch (error) {
  console.error("Migration failed:", error?.message || error);
  process.exitCode = 1;
} finally {
  await pool.end();
}

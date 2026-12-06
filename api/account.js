import {
  getCurrentTestnetAirtimeAgents,
  getCurrentVerifiedAgents,
  getPool,
  HttpError,
  json,
  requireWalletUser,
  sendHttpError,
} from "./_shared.js";

function lagosDay() {
  const values = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date()).map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export default async function handler(req, res) {
  try {
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      throw new HttpError(405, "METHOD_NOT_ALLOWED", "Use GET to load account connections.");
    }
    const user = await requireWalletUser(req);
    const pool = getPool();
    const day = lagosDay();
    const [spendResult, orderResult, registrationResult] = await Promise.all([
      pool.query(
        `SELECT COALESCE(SUM(amount_ngn), 0)::int AS total FROM airtime_orders
         WHERE (user_id = $1 OR wallet_address = $2) AND cap_day = $3 AND status = ANY($4::text[])`,
        [user.userId, user.address, day, ["payment_required", "settling", "settlement_unknown", "paid", "fulfillment_pending", "fulfillment_unknown", "delivered", "failed"]],
      ),
      pool.query(
        `SELECT id, amount_ngn, network, service, phone, status, settlement_tx, payment_method, vtpass_transaction_id,
                agent_request_id, agent_id, requesting_agent_id, beneficiary_agent_id, created_at
         FROM airtime_orders WHERE user_id = $1 AND status <> 'blocked'
         ORDER BY created_at DESC LIMIT 20`,
        [user.userId],
      ),
      pool.query(
        `SELECT id, agent_address, agent_id, stage, deep_link, scan_url, expires_at, created_at, network
         FROM agent_registration_sessions WHERE user_id = $1
         ORDER BY created_at DESC LIMIT 5`,
        [user.userId],
      ),
    ]);
    const recentOrders = orderResult.rows.map((row) => ({
      id: row.id,
      amount: Number(row.amount_ngn),
      network: row.network,
      service: row.service,
      phone: row.phone,
      status: row.status,
      hash: row.settlement_tx,
      paymentMethod: row.payment_method || "x402",
      providerReference: row.vtpass_transaction_id,
      agentRequestId: row.agent_request_id,
      payingAgentId: row.agent_id,
      requestingAgentId: row.requesting_agent_id || row.agent_id,
      beneficiaryAgentId: row.beneficiary_agent_id || row.agent_id,
      createdAt: row.created_at,
    }));
    const registrations = registrationResult.rows.map((row) => ({
      id: row.id,
      agentAddress: row.agent_address,
      agentId: row.agent_id,
      stage: row.stage,
      deepLink: row.deep_link,
      scanUrl: row.scan_url,
      network: row.network || "mainnet",
      expiresAt: row.expires_at,
      createdAt: row.created_at,
    }));
    if (!user.walletAddresses.length) {
      return json(res, 200, {
        wallets: [],
        agents: [],
        airtimeAgents: [],
        registrations,
        selfAvailable: true,
        testnetSelfAvailable: true,
        spentTodayNgn: Number(spendResult.rows[0].total),
        recentOrders,
      });
    }
    const agents = [];
    const airtimeAgents = [];
    let selfAvailable = true;
    let testnetSelfAvailable = true;
    for (const walletAddress of user.walletAddresses) {
      try {
        const walletAgents = await getCurrentVerifiedAgents(walletAddress);
        agents.push(...walletAgents);
        airtimeAgents.push(...walletAgents);
      } catch {
        selfAvailable = false;
      }
      try {
        airtimeAgents.push(...await getCurrentTestnetAirtimeAgents(pool, user.userId, walletAddress));
      } catch {
        testnetSelfAvailable = false;
      }
    }
    return json(res, 200, {
      wallets: user.walletAddresses,
      agents,
      airtimeAgents,
      registrations,
      selfAvailable,
      testnetSelfAvailable,
      spentTodayNgn: Number(spendResult.rows[0].total),
      recentOrders,
    });
  } catch (error) {
    return sendHttpError(res, error);
  }
}

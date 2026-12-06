import { decodePaymentSignatureHeader, encodePaymentRequiredHeader, encodePaymentResponseHeader } from "@x402/core/http";
import { getAgentInfo } from "@selfxyz/agent-sdk/dist/registration-flow.js";
import { publicKeyToAddress } from "viem/accounts";
import { getCeloAttributionCode } from "./_celo-attribution.js";
import {
  getDirectCeloTransfer,
  isDistinctDirectPaymentRecipient,
  validateTaggedCngnTransfer,
} from "./_direct-airtime-payment.js";
import {
  HttpError,
  getCeloDirectPaymentConfig,
  getCeloPaymentConfig,
  getPool,
  hasCurrentSelfHumanProof,
  json,
  paymentRequired,
  queryValue,
  readJson,
  requireLinkedWallet,
  requireWalletUser,
  parseAirtimeAgentNetwork,
  requireVerifiedAirtimeAgent,
  sendHttpError,
  tryWriteNotification,
  writeNotification,
} from "./_shared.js";
import { readSignedJson, verifySignedAgent } from "./agent-requests.js";

const DAY_MS = 24 * 60 * 60 * 1000;
export const ACTIVE_CAP_STATES = ["payment_required", "settling", "settlement_unknown", "paid", "fulfillment_pending", "fulfillment_unknown", "delivered", "failed"];
export const config = { api: { bodyParser: false } };

function capDayInLagos(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function newVtpassRequestId(orderId) {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const prefix = `${values.year}${values.month}${values.day}${values.hour}${values.minute}`;
  return prefix + orderId.replace(/\D/g, "").padEnd(10, "0").slice(0, 10);
}

function publicOrder(order) {
  return {
    id: order.id,
    status: order.status,
    agentId: order.agent_id,
    requestingAgentId: order.requesting_agent_id || order.agent_id,
    beneficiaryAgentId: order.beneficiary_agent_id || order.agent_id,
    agentRequestId: order.agent_request_id || null,
    phone: order.phone,
    network: order.network,
    amount: Number(order.amount_ngn),
    asset: order.asset,
    paymentRequired: order.payment_required,
    paymentMethod: order.payment_method || "x402",
    settlementHash: order.settlement_tx || null,
    paymentPendingHash: order.submitted_tx_hash || null,
    providerReference: order.vtpass_transaction_id || null,
    providerStatus: order.provider_status || null,
    blocked: order.status === "blocked",
    createdAt: order.created_at,
  };
}

function findPaymentSignature(req) {
  return req.headers["payment-signature"] || req.headers["x-payment"] || req.headers["x-payment-signature"] || "";
}

export function validatePaymentPayload(payload, challenge, walletAddress) {
  if (!payload || payload.x402Version !== 2 || !payload.accepted || !payload.payload) return false;
  const expected = challenge.accepts?.[0];
  const actual = payload.accepted;
  const expectedExtra = expected?.extra || {};
  const actualExtra = actual.extra || {};
  const payer = payload.payload.authorization?.from
    || payload.payload.permit2Authorization?.from
    || payload.payload.from;
  return Boolean(expected &&
    actual.scheme === expected.scheme &&
    actual.network === expected.network &&
    String(actual.amount) === String(expected.amount) &&
    String(actual.asset).toLowerCase() === String(expected.asset).toLowerCase() &&
    String(actual.payTo).toLowerCase() === String(expected.payTo).toLowerCase() &&
    String(actualExtra.name || "") === String(expectedExtra.name || "") &&
    String(actualExtra.version || "") === String(expectedExtra.version || "") &&
    String(actualExtra.assetTransferMethod || "") === String(expectedExtra.assetTransferMethod || "") &&
    String(payer || "").toLowerCase() === walletAddress);
}

export function matchesSelfAgentPublicKey(publicKey, agentAddress) {
  try {
    return publicKeyToAddress(String(publicKey || "")).toLowerCase() === String(agentAddress || "").toLowerCase();
  } catch {
    return false;
  }
}

function requireAltanaWalletAddress(value) {
  const wallet = String(value || "").toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(wallet)) {
    throw new HttpError(400, "ALTANA_WALLET_REQUIRED", "Provide the Altana wallet address for this x402 payment.");
  }
  return wallet;
}

async function facilitatorCall(config, endpoint, payload) {
  let response;
  try {
    response = await fetch(`${config.facilitator}/${endpoint}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": config.apiKey,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new HttpError(502, "FACILITATOR_UNAVAILABLE", "The Celo payment facilitator could not be reached. The order remains pending and was not sent to VTpass.");
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new HttpError(502, "FACILITATOR_ERROR", "The Celo payment facilitator rejected the request. No airtime was requested.");
    error.providerStatus = response.status;
    error.providerBody = body;
    throw error;
  }
  return body;
}

function vtpassBaseUrl() {
  const configured = (process.env.VTPASS_BASE_URL || "https://sandbox.vtpass.com/api").replace(/\/+$/, "");
  const live = configured === "https://vtpass.com/api";
  if (live && process.env.VTPASS_ALLOW_PRODUCTION !== "true") {
    throw new HttpError(503, "VTPASS_PRODUCTION_DISABLED", "VTpass production is disabled. No provider request was sent.");
  }
  if (!live && configured !== "https://sandbox.vtpass.com/api") {
    throw new HttpError(503, "VTPASS_URL_INVALID", "Use VTpass sandbox or the explicitly enabled production endpoint.");
  }
  if (!process.env.VTPASS_API_KEY || !process.env.VTPASS_SECRET_KEY) {
    throw new HttpError(503, "VTPASS_NOT_CONFIGURED", "VTpass API access is not fully configured on the server.");
  }
  return configured;
}

async function vtpassRequest(url, body) {
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": process.env.VTPASS_API_KEY,
        "secret-key": process.env.VTPASS_SECRET_KEY,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return { unknown: true, body: null };
  }
  const payload = await response.json().catch(() => null);
  return { unknown: !response.ok || !payload, body: payload };
}

function providerState(payload) {
  const transaction = payload?.content?.transactions;
  const status = String(transaction?.status || "").toLowerCase();
  if (status === "delivered") return { status: "delivered", transactionId: String(transaction.transactionId || ""), providerStatus: status };
  if (["failed", "reversed", "cancelled", "canceled"].includes(status) || String(payload?.code || "") === "016") {
    return { status: "failed", transactionId: String(transaction?.transactionId || ""), providerStatus: status || String(payload?.response_description || "failed") };
  }
  return { status: "fulfillment_pending", transactionId: String(transaction?.transactionId || ""), providerStatus: status || String(payload?.response_description || "processing") };
}

async function writeEvent(client, orderId, eventType, detail = {}) {
  await client.query(
    "INSERT INTO airtime_order_events (order_id, event_type, detail) VALUES ($1, $2, $3::jsonb)",
    [orderId, eventType, JSON.stringify(detail)],
  );
}

async function notifyOrder(pool, order, event, title, body) {
  await tryWriteNotification(pool, {
    userId: order.user_id,
    eventKey: `order:${order.id}:${event}`,
    type: "order",
    title,
    body,
    data: { orderId: order.id, status: order.status },
  });
}

async function updateAgentRequestStatus(pool, order, status) {
  if (!order.agent_request_id) return;
  await pool.query(
    "UPDATE agent_recharge_requests SET status = $2, updated_at = now() WHERE id = $1 AND status <> 'cancelled'",
    [order.agent_request_id, status],
  );
}

async function startFulfillment(pool, order) {
  const url = vtpassBaseUrl();
  const client = await pool.connect();
  let claimed;
  try {
    await client.query("BEGIN");
    const locked = await client.query("SELECT * FROM airtime_orders WHERE id = $1 FOR UPDATE", [order.id]);
    const current = locked.rows[0];
    if (!current) throw new HttpError(404, "ORDER_NOT_FOUND", "Order not found.");
    if (current.status !== "paid") {
      await client.query("COMMIT");
      return current;
    }
    const requestId = newVtpassRequestId(current.id);
    const updated = await client.query(
      `UPDATE airtime_orders
       SET status = 'fulfillment_pending', vtpass_request_id = $2, provider_status = 'request_started', updated_at = now()
       WHERE id = $1 RETURNING *`,
      [current.id, requestId],
    );
    claimed = updated.rows[0];
    if (claimed.agent_request_id) {
      await client.query(
        "UPDATE agent_recharge_requests SET status = 'fulfillment_pending', updated_at = now() WHERE id = $1",
        [claimed.agent_request_id],
      );
    }
    await writeEvent(client, current.id, "vtpass_request_started", { requestId, environment: process.env.VTPASS_BASE_URL || "https://sandbox.vtpass.com/api" });
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  if (!claimed) return order;

  const result = await vtpassRequest(`${url}/pay`, {
    request_id: claimed.vtpass_request_id,
    serviceID: "mtn",
    amount: Number(claimed.amount_ngn),
    phone: claimed.phone,
  });
  const state = result.unknown
    ? { status: "fulfillment_unknown", transactionId: "", providerStatus: "response_unconfirmed" }
    : providerState(result.body);
  const responseClient = await pool.connect();
  try {
    await responseClient.query("BEGIN");
    const locked = await responseClient.query("SELECT * FROM airtime_orders WHERE id = $1 FOR UPDATE", [claimed.id]);
    const current = locked.rows[0];
    if (current && current.status !== "delivered" && current.status !== "failed") {
      const updated = await responseClient.query(
        `UPDATE airtime_orders SET status = $2, provider_status = $3,
         vtpass_transaction_id = NULLIF($4, ''), updated_at = now() WHERE id = $1 RETURNING *`,
        [claimed.id, state.status, state.providerStatus, state.transactionId],
      );
      if (claimed.agent_request_id) {
        await responseClient.query(
          "UPDATE agent_recharge_requests SET status = $2, updated_at = now() WHERE id = $1",
          [claimed.agent_request_id, state.status === "delivered" ? "fulfilled" : state.status],
        );
      }
      await writeEvent(responseClient, claimed.id, "vtpass_response", { providerStatus: state.providerStatus, code: result.body?.code || null, confirmedDelivered: state.status === "delivered" });
      await responseClient.query("COMMIT");
      if (state.status === "delivered") {
        await notifyOrder(pool, updated.rows[0], "delivered", "Airtime delivered", `₦${Number(claimed.amount_ngn).toLocaleString("en-NG")} MTN airtime was delivered.`);
      } else if (state.status === "failed") {
        await notifyOrder(pool, updated.rows[0], "failed", "Airtime delivery failed", "Your MTN airtime order could not be delivered. Check Activity for its latest status.");
      }
      return updated.rows[0];
    }
    await responseClient.query("COMMIT");
  } catch (error) {
    await responseClient.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    responseClient.release();
  }
  return claimed;
}

async function refreshProviderStatus(pool, order) {
  if (!order.vtpass_request_id || ["delivered", "failed", "blocked", "expired"].includes(order.status)) return order;
  const base = vtpassBaseUrl();
  const result = await vtpassRequest(`${base}/requery`, { request_id: order.vtpass_request_id });
  if (result.unknown || !result.body) return order;
  const state = providerState(result.body);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const locked = await client.query("SELECT * FROM airtime_orders WHERE id = $1 FOR UPDATE", [order.id]);
    const current = locked.rows[0];
    if (!current || ["delivered", "failed"].includes(current.status)) {
      await client.query("COMMIT");
      return current || order;
    }
    const updated = await client.query(
      `UPDATE airtime_orders SET status = $2, provider_status = $3,
       vtpass_transaction_id = COALESCE(NULLIF($4, ''), vtpass_transaction_id), updated_at = now()
       WHERE id = $1 RETURNING *`,
      [order.id, state.status, state.providerStatus, state.transactionId],
    );
    if (current.agent_request_id) {
      await client.query(
        "UPDATE agent_recharge_requests SET status = $2, updated_at = now() WHERE id = $1",
        [current.agent_request_id, state.status === "delivered" ? "fulfilled" : state.status],
      );
    }
    await writeEvent(client, order.id, "vtpass_requery", { providerStatus: state.providerStatus, confirmedDelivered: state.status === "delivered" });
    await client.query("COMMIT");
    if (state.status === "delivered") {
      await notifyOrder(pool, updated.rows[0], "delivered", "Airtime delivered", `₦${Number(current.amount_ngn).toLocaleString("en-NG")} MTN airtime was delivered.`);
    } else if (state.status === "failed") {
      await notifyOrder(pool, updated.rows[0], "failed", "Airtime delivery failed", "Your MTN airtime order could not be delivered. Check Activity for its latest status.");
    }
    return updated.rows[0];
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function createOrLoadOrder(pool, userId, body, walletAddress, agent, paymentMethod) {
  const phone = String(body.phone || "").replace(/\D/g, "");
  const amount = Number(body.amount);
  const network = String(body.network || "").toUpperCase();
  const service = String(body.service || "airtime").toLowerCase();
  const asset = String(body.asset || "cNGN");
  const idempotencyKey = String(body.idempotencyKey || "");
  const agentRequestId = body.agentRequestId == null ? null : String(body.agentRequestId);
  if (!/^(?:0[789][01]\d{8}|234[789][01]\d{8})$/.test(phone)) throw new HttpError(400, "INVALID_PHONE", "Enter a valid Nigerian mobile number.");
  if (!Number.isInteger(amount) || amount < 50 || amount > 5000) throw new HttpError(400, "INVALID_AMOUNT", "Airtime must be between ₦50 and ₦5,000.");
  if (network !== "MTN" || service !== "airtime") throw new HttpError(400, "UNSUPPORTED_ORDER", "This release supports MTN airtime only.");
  if (asset !== "cNGN") throw new HttpError(400, "ASSET_ROUTE_UNAVAILABLE", "This signed purchase route currently accepts cNGN. The Textile FX swap route is not enabled until its live RFQ credentials and token configuration are present.");
  if (!/^[A-Za-z0-9:_-]{12,128}$/.test(idempotencyKey)) throw new HttpError(400, "IDEMPOTENCY_REQUIRED", "A unique idempotency key is required for every order.");
  if (agentRequestId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(agentRequestId)) {
    throw new HttpError(400, "INVALID_AGENT_REQUEST", "The agent recharge request id is invalid.");
  }

  const capDay = capDayInLagos();
  const paymentBody = {
    phone,
    amount_ngn: amount,
    network,
    service,
    asset,
    agent_id: agent.agentId,
    wallet_address: walletAddress,
  };
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [walletAddress]);
    const existing = await client.query("SELECT * FROM airtime_orders WHERE user_id = $1 AND idempotency_key = $2 FOR UPDATE", [userId, idempotencyKey]);
    if (existing.rowCount) {
      const order = existing.rows[0];
      if (order.phone !== phone || Number(order.amount_ngn) !== amount || order.network !== network ||
          order.service !== service || order.asset !== asset || order.wallet_address.toLowerCase() !== walletAddress ||
          order.agent_id !== agent.agentId || (order.payment_method || "x402") !== paymentMethod) {
        throw new HttpError(409, "IDEMPOTENCY_CONFLICT", "This idempotency key is already bound to different order details.");
      }
      if ((order.agent_request_id || null) !== agentRequestId) {
        throw new HttpError(409, "IDEMPOTENCY_CONFLICT", "This idempotency key is already bound to a different agent request.");
      }
      if (order.status === "payment_required") {
        vtpassBaseUrl();
        if (paymentMethod === "direct_tagged") {
          const directConfig = getCeloDirectPaymentConfig();
          if (!isDistinctDirectPaymentRecipient(directConfig.payTo, walletAddress)) {
            throw new HttpError(503, "PAY_TO_SELF_TRANSFER", "The configured Celo payment recipient must be different from the paying wallet.");
          }
        }
      }
      await client.query("COMMIT");
      return order;
    }
    let agentRequest = null;
    if (agentRequestId) {
      const requestResult = await client.query(
        "SELECT * FROM agent_recharge_requests WHERE id = $1 FOR UPDATE",
        [agentRequestId],
      );
      agentRequest = requestResult.rows[0];
      if (!agentRequest) throw new HttpError(404, "AGENT_REQUEST_NOT_FOUND", "The agent recharge request was not found.");
      if (agentRequest.status !== "accepted" || agentRequest.payer_user_id !== userId ||
          agentRequest.payer_wallet_address.toLowerCase() !== walletAddress || agentRequest.payer_agent_id !== agent.agentId) {
        throw new HttpError(409, "AGENT_REQUEST_NOT_APPROVED", "Only the agent that claimed this request may create its payment quote.");
      }
      if (new Date(agentRequest.expires_at).getTime() <= Date.now() ||
          new Date(agentRequest.claimed_at).getTime() + 5 * 60 * 1000 <= Date.now()) {
        throw new HttpError(410, "AGENT_REQUEST_EXPIRED", "The agent recharge approval window expired. Ask the requesting agent for a new request.");
      }
      if (agentRequest.phone !== phone || Number(agentRequest.amount_ngn) !== amount ||
          agentRequest.network !== network || agentRequest.service !== service || agentRequest.asset !== asset) {
        throw new HttpError(409, "AGENT_REQUEST_MISMATCH", "Payment details must exactly match the requesting agent's approved request.");
      }
    }
    const spent = await client.query(
      `SELECT COALESCE(SUM(amount_ngn), 0)::int AS total FROM airtime_orders
       WHERE (user_id = $1 OR wallet_address = $2) AND cap_day = $3 AND status = ANY($4::text[])`,
      [userId, walletAddress, capDay, ACTIVE_CAP_STATES],
    );
    const attempted = Number(spent.rows[0].total) + amount;
    if (attempted > 5000) {
      const blocked = await client.query(
        `INSERT INTO airtime_orders
         (user_id, idempotency_key, agent_id, wallet_address, network, service, phone, amount_ngn, asset, status, cap_day, expires_at, payment_required, agent_request_id, requesting_agent_id, beneficiary_agent_id, payment_method)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'blocked',$10,now() + interval '5 minutes','{}'::jsonb,$11,$12,$13,$14) RETURNING *`,
        [userId, idempotencyKey, agent.agentId, walletAddress, network, service, phone, amount, asset, capDay, agentRequestId, agentRequest?.requesting_agent_id || null, agentRequest?.beneficiary_agent_id || null, paymentMethod],
      );
      if (agentRequestId) {
        await client.query("UPDATE agent_recharge_requests SET status = 'blocked', order_id = $2, updated_at = now() WHERE id = $1", [agentRequestId, blocked.rows[0].id]);
      }
      await writeEvent(client, blocked.rows[0].id, "spend_cap_blocked", { capNgn: 5000, attemptedNgn: attempted, capDay });
      await client.query("COMMIT");
      return blocked.rows[0];
    }
    vtpassBaseUrl();
    const provisional = { amount_ngn: amount, phone };
    const directConfig = paymentMethod === "direct_tagged" ? getCeloDirectPaymentConfig() : null;
    if (directConfig && !isDistinctDirectPaymentRecipient(directConfig.payTo, walletAddress)) {
      throw new HttpError(503, "PAY_TO_SELF_TRANSFER", "The configured Celo payment recipient must be different from the paying wallet.");
    }
    const challenge = paymentRequired(provisional, directConfig || getCeloPaymentConfig());
    if (paymentMethod === "direct_tagged") {
      challenge.paymentMethod = "direct_tagged";
      challenge.attributionTag = getCeloAttributionCode();
    }
    const inserted = await client.query(
      `INSERT INTO airtime_orders
       (user_id, idempotency_key, agent_id, wallet_address, network, service, phone, amount_ngn, asset, status, cap_day, expires_at, payment_required, agent_request_id, requesting_agent_id, beneficiary_agent_id, payment_method)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'payment_required',$10,now() + interval '5 minutes',$11::jsonb,$12,$13,$14,$15) RETURNING *`,
      [userId, idempotencyKey, agent.agentId, walletAddress, network, service, phone, amount, asset, capDay, JSON.stringify(challenge), agentRequestId, agentRequest?.requesting_agent_id || null, agentRequest?.beneficiary_agent_id || null, paymentMethod],
    );
    if (agentRequestId) {
      await client.query("UPDATE agent_recharge_requests SET status = 'payment_required', order_id = $2, updated_at = now() WHERE id = $1", [agentRequestId, inserted.rows[0].id]);
    }
    await writeEvent(client, inserted.rows[0].id, "payment_required", { amountNgn: amount, network, asset, paymentMethod });
    await writeNotification(client, {
      userId,
      eventKey: `order:${inserted.rows[0].id}:created`,
      type: "order",
      title: "Airtime order started",
      body: `Your ₦${amount.toLocaleString("en-NG")} ${network} airtime order is ready for wallet payment.`,
      data: { orderId: inserted.rows[0].id, status: "payment_required" },
    });
    await client.query("COMMIT");
    return inserted.rows[0];
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function confirmDirectAirtimePayment(pool, order) {
  const hash = order.submitted_tx_hash;
  if (!hash) return order;
  const { transaction, receipt, block } = await getDirectCeloTransfer(hash);
  if (!transaction || !receipt) return order;

  if (receipt.status === "reverted") {
    const failed = await pool.query(
      `UPDATE airtime_orders
       SET status = 'expired', submitted_tx_hash = NULL, failure_code = 'PAYMENT_TX_REVERTED', updated_at = now()
       WHERE id = $1 AND status = 'settling' AND submitted_tx_hash = $2
       RETURNING *`,
      [order.id, hash],
    );
    if (failed.rows[0]) {
      await updateAgentRequestStatus(pool, failed.rows[0], "expired");
      await pool.query(
        "INSERT INTO airtime_order_events (order_id,event_type,detail) VALUES ($1,'payment_transaction_reverted',$2::jsonb)",
        [order.id, JSON.stringify({ transaction: hash })],
      );
    }
    throw new HttpError(402, "PAYMENT_TX_REVERTED", "Celo reverted the token transfer. No airtime was requested; start a new order to try again.");
  }

  const requirement = order.payment_required?.accepts?.[0];
  if (!isDistinctDirectPaymentRecipient(requirement?.payTo, order.wallet_address)) {
    const rejected = await pool.query(
      `UPDATE airtime_orders
       SET status = 'settlement_unknown', failure_code = 'PAY_TO_SELF_TRANSFER', updated_at = now()
       WHERE id = $1 AND status = 'settling' AND submitted_tx_hash = $2
       RETURNING *`,
      [order.id, hash],
    );
    if (rejected.rows[0]) {
      await updateAgentRequestStatus(pool, rejected.rows[0], "settlement_unknown");
      await pool.query(
        "INSERT INTO airtime_order_events (order_id,event_type,detail) VALUES ($1,'payment_recipient_is_payer',$2::jsonb)",
        [order.id, JSON.stringify({ transaction: hash })],
      );
    }
    throw new HttpError(409, "PAY_TO_SELF_TRANSFER", "The transfer went back to the paying wallet, so no airtime payment was received. Do not retry until the payment recipient is corrected.");
  }

  const blockTimestamp = Number(block.timestamp) * 1000;
  const orderCreatedAt = new Date(order.created_at).getTime();
  const quoteExpiresAt = new Date(order.expires_at).getTime();
  if (!Number.isFinite(blockTimestamp)
      || blockTimestamp < orderCreatedAt - 30_000
      || blockTimestamp > quoteExpiresAt + 30_000) {
    const expired = await pool.query(
      `UPDATE airtime_orders
       SET status = 'settlement_unknown', failure_code = 'PAYMENT_TX_OUTSIDE_QUOTE', updated_at = now()
       WHERE id = $1 AND status = 'settling' AND submitted_tx_hash = $2
       RETURNING *`,
      [order.id, hash],
    );
    if (expired.rows[0]) {
      await updateAgentRequestStatus(pool, expired.rows[0], "settlement_unknown");
      await pool.query(
        "INSERT INTO airtime_order_events (order_id,event_type,detail) VALUES ($1,'payment_outside_quote_window',$2::jsonb)",
        [order.id, JSON.stringify({ transaction: hash, blockTimestamp })],
      );
    }
    throw new HttpError(409, "PAYMENT_TX_OUTSIDE_QUOTE", "The transfer was mined outside this quote's validity window. No airtime was requested; contact support before retrying.");
  }

  const valid = validateTaggedCngnTransfer(transaction, receipt, {
    walletAddress: order.wallet_address,
    payTo: requirement?.payTo,
    tokenAddress: requirement?.asset,
    amount: requirement?.amount,
    attributionCode: order.payment_required?.attributionTag,
  });
  if (!valid) {
    const invalid = await pool.query(
      `UPDATE airtime_orders
       SET status = 'settlement_unknown', failure_code = 'PAYMENT_TRANSFER_MISMATCH', updated_at = now()
       WHERE id = $1 AND status = 'settling' AND submitted_tx_hash = $2
       RETURNING *`,
      [order.id, hash],
    );
    if (invalid.rows[0]) {
      await updateAgentRequestStatus(pool, invalid.rows[0], "settlement_unknown");
      await pool.query(
        "INSERT INTO airtime_order_events (order_id,event_type,detail) VALUES ($1,'payment_transfer_mismatch',$2::jsonb)",
        [order.id, JSON.stringify({ transaction: hash })],
      );
    }
    throw new HttpError(409, "PAYMENT_TRANSFER_MISMATCH", "The confirmed transfer did not match the tagged cNGN payment. No airtime was requested; contact support before retrying.");
  }

  let saved;
  try {
    saved = await pool.query(
      `UPDATE airtime_orders
       SET status = 'paid', settlement_tx = $2, submitted_tx_hash = NULL,
           failure_code = NULL, updated_at = now()
       WHERE id = $1 AND status = 'settling' AND submitted_tx_hash = $2
       RETURNING *`,
      [order.id, hash],
    );
  } catch (error) {
    if (error?.code === "23505") {
      throw new HttpError(409, "PAYMENT_TX_REUSED", "This Celo transaction has already been used for another order.");
    }
    throw error;
  }
  if (!saved.rowCount) return (await pool.query("SELECT * FROM airtime_orders WHERE id = $1", [order.id])).rows[0];
  await updateAgentRequestStatus(pool, saved.rows[0], "paid");
  await pool.query(
    "INSERT INTO airtime_order_events (order_id,event_type,detail) VALUES ($1,'payment_settled',$2::jsonb)",
    [order.id, JSON.stringify({
      transaction: hash,
      network: "eip155:42220",
      paymentMethod: "direct_tagged",
      attributionTag: order.payment_required.attributionTag,
    })],
  );
  await notifyOrder(
    pool,
    saved.rows[0],
    "payment-confirmed",
    "Payment confirmed",
    `Payment for your ₦${Number(saved.rows[0].amount_ngn).toLocaleString("en-NG")} MTN airtime order was confirmed. Delivery is in progress.`,
  );
  return startFulfillment(pool, saved.rows[0]);
}

async function processDirectAirtimePayment(pool, order, submittedHash) {
  const hash = String(submittedHash || "").trim().toLowerCase();
  if (!/^0x[0-9a-f]{64}$/i.test(hash)) {
    throw new HttpError(400, "PAYMENT_TX_REQUIRED", "Submit the Celo transaction hash for the tagged cNGN transfer.");
  }

  const client = await pool.connect();
  let current;
  try {
    await client.query("BEGIN");
    const locked = await client.query("SELECT * FROM airtime_orders WHERE id = $1 FOR UPDATE", [order.id]);
    current = locked.rows[0];
    if (!current) throw new HttpError(404, "ORDER_NOT_FOUND", "Order not found.");
    if (current.status === "payment_required") {
      const reused = await client.query(
        `SELECT id FROM airtime_orders
         WHERE id <> $1 AND (lower(submitted_tx_hash) = $2 OR lower(settlement_tx) = $2)
         LIMIT 1`,
        [current.id, hash],
      );
      if (reused.rowCount) {
        throw new HttpError(409, "PAYMENT_TX_REUSED", "This Celo transaction has already been submitted for another order.");
      }
      await client.query(
        `UPDATE airtime_orders
         SET status = 'settling', submitted_tx_hash = $2, failure_code = NULL, updated_at = now()
         WHERE id = $1`,
        [current.id, hash],
      );
      current = { ...current, status: "settling", submitted_tx_hash: hash };
      if (current.agent_request_id) {
        await client.query(
          "UPDATE agent_recharge_requests SET status = 'settling', updated_at = now() WHERE id = $1",
          [current.agent_request_id],
        );
      }
      await client.query(
        "INSERT INTO airtime_order_events (order_id,event_type,detail) VALUES ($1,'tagged_payment_submitted',$2::jsonb)",
        [current.id, JSON.stringify({ transaction: hash })],
      );
    } else if (current.status === "settling" && current.submitted_tx_hash !== hash) {
      throw new HttpError(409, "PAYMENT_TX_CONFLICT", "A different Celo transaction is already being checked for this order.");
    } else if (current.status !== "settling") {
      await client.query("COMMIT");
      return current;
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    if (error?.code === "23505") {
      throw new HttpError(409, "PAYMENT_TX_REUSED", "This Celo transaction has already been submitted for another order.");
    }
    throw error;
  } finally {
    client.release();
  }
  return confirmDirectAirtimePayment(pool, current);
}

async function processPayment(pool, order, walletAddress, req) {
  if (order.status !== "payment_required") {
    if (["paid", "fulfillment_pending", "fulfillment_unknown", "settlement_unknown"].includes(order.status)) return order;
    return order;
  }
  if (new Date(order.expires_at).getTime() < Date.now()) throw new HttpError(410, "QUOTE_EXPIRED", "This payment quote expired. Start a new order to get a fresh quote.");

  const header = findPaymentSignature(req);
  if (!header) return order;
  let paymentPayload;
  try {
    paymentPayload = decodePaymentSignatureHeader(String(header));
  } catch {
    throw new HttpError(400, "PAYMENT_HEADER_INVALID", "The x402 payment signature header could not be decoded.");
  }
  const challenge = order.payment_required;
  if (!validatePaymentPayload(paymentPayload, challenge, walletAddress)) {
    throw new HttpError(402, "PAYMENT_MISMATCH", "The signed payment does not match this order or its linked wallet.");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const locked = await client.query("SELECT * FROM airtime_orders WHERE id = $1 FOR UPDATE", [order.id]);
    const current = locked.rows[0];
    if (!current || current.status !== "payment_required") {
      await client.query("COMMIT");
      return current || order;
    }
    await client.query("UPDATE airtime_orders SET status = 'settling', payment_payload = $2::jsonb, updated_at = now() WHERE id = $1", [order.id, JSON.stringify(paymentPayload)]);
    if (order.agent_request_id) {
      await client.query("UPDATE agent_recharge_requests SET status = 'settling', updated_at = now() WHERE id = $1", [order.agent_request_id]);
    }
    await writeEvent(client, order.id, "payment_verification_started");
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  const config = getCeloPaymentConfig();
  let verification;
  try {
    verification = await facilitatorCall(config, "verify", {
      x402Version: 2,
      paymentPayload,
      paymentRequirements: challenge.accepts[0],
    });
  } catch (error) {
    await pool.query("UPDATE airtime_orders SET status = 'payment_required', updated_at = now() WHERE id = $1 AND status = 'settling'", [order.id]);
    await updateAgentRequestStatus(pool, order, "payment_required");
    throw error;
  }
  if (verification.isValid !== true) {
    await pool.query("UPDATE airtime_orders SET status = 'payment_required', failure_code = 'PAYMENT_INVALID', updated_at = now() WHERE id = $1 AND status = 'settling'", [order.id]);
    await updateAgentRequestStatus(pool, order, "payment_required");
    throw new HttpError(402, "PAYMENT_INVALID", "The facilitator did not verify the payment. No airtime was requested.");
  }

  let settlement;
  try {
    settlement = await facilitatorCall(config, "settle", {
      x402Version: 2,
      paymentPayload,
      paymentRequirements: challenge.accepts[0],
    });
  } catch (error) {
    await pool.query("UPDATE airtime_orders SET status = 'settlement_unknown', failure_code = 'SETTLEMENT_UNCONFIRMED', updated_at = now() WHERE id = $1 AND status = 'settling'", [order.id]);
    await updateAgentRequestStatus(pool, order, "settlement_unknown");
    throw new HttpError(202, "SETTLEMENT_UNCONFIRMED", "Payment settlement is not confirmed yet. Airtime was not requested; do not retry this payment.");
  }
  if (settlement.success !== true || !/^0x[0-9a-f]{64}$/i.test(String(settlement.transaction || "")) || settlement.network !== "eip155:42220") {
    await pool.query("UPDATE airtime_orders SET status = 'settlement_unknown', failure_code = 'SETTLEMENT_UNCONFIRMED', updated_at = now() WHERE id = $1 AND status = 'settling'", [order.id]);
    await updateAgentRequestStatus(pool, order, "settlement_unknown");
    throw new HttpError(202, "SETTLEMENT_UNCONFIRMED", "The facilitator has not confirmed settlement on Celo. Airtime was not requested.");
  }
  const saved = await pool.query(
    `UPDATE airtime_orders SET status = 'paid', settlement_tx = $2, failure_code = NULL, updated_at = now()
     WHERE id = $1 AND status = 'settling' RETURNING *`,
    [order.id, settlement.transaction],
  );
  if (!saved.rowCount) return (await pool.query("SELECT * FROM airtime_orders WHERE id = $1", [order.id])).rows[0];
  await updateAgentRequestStatus(pool, saved.rows[0], "paid");
  await pool.query("INSERT INTO airtime_order_events (order_id,event_type,detail) VALUES ($1,'payment_settled',$2::jsonb)", [order.id, JSON.stringify({ transaction: settlement.transaction, network: settlement.network })]);
  await notifyOrder(
    pool,
    saved.rows[0],
    "payment-confirmed",
    "Payment confirmed",
    `Payment for your ₦${Number(saved.rows[0].amount_ngn).toLocaleString("en-NG")} MTN airtime order was confirmed. Delivery is in progress.`,
  );
  return startFulfillment(pool, saved.rows[0]);
}

export default async function handler(req, res) {
  try {
    const pool = getPool();
    if (req.method === "GET") {
      const user = await requireWalletUser(req);
      const key = String(queryValue(req, "key") || "");
      if (!key) throw new HttpError(400, "ORDER_KEY_REQUIRED", "Provide the order idempotency key.");
      const result = await pool.query("SELECT * FROM airtime_orders WHERE user_id = $1 AND idempotency_key = $2", [user.userId, key]);
      if (!result.rowCount) throw new HttpError(404, "ORDER_NOT_FOUND", "Order not found.");
      let order = result.rows[0];
      if (order.payment_method === "direct_tagged" && order.status === "settling") {
        order = await confirmDirectAirtimePayment(pool, order);
      }
      if (["fulfillment_pending", "fulfillment_unknown"].includes(order.status)) order = await refreshProviderStatus(pool, order);
      return json(res, 200, { order: publicOrder(order) });
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      throw new HttpError(405, "METHOD_NOT_ALLOWED", "Use POST to prepare an order or submit its x402 payment.");
    }

    let body;
    let userId;
    let walletAddress;
    let agent;
    let paymentMethod = "x402";
    if (req.headers["x-self-agent-signature"]) {
      const signed = await readSignedJson(req);
      body = signed.body;
      const agentId = await verifySignedAgent(req, signed.text);
      let selfAgent;
      try {
        selfAgent = await getAgentInfo(Number(agentId), { network: "mainnet" });
      } catch {
        throw new HttpError(503, "SELF_UNAVAILABLE", "Self could not confirm the Altana payer's agent identity.");
      }
      if (!hasCurrentSelfHumanProof(selfAgent)) {
        throw new HttpError(403, "SELF_AGENT_REQUIRED", "The Altana payer must have a current Self human proof.");
      }
      if (!matchesSelfAgentPublicKey(body.sessionPublicKey, selfAgent.agentAddress)) {
        throw new HttpError(403, "ALTANA_SESSION_KEY_MISMATCH", "The Altana session key must match the signing key of this Self Agent ID.");
      }
      const registration = await pool.query(
        `SELECT wallet_address, agent_address FROM agent_registration_sessions
         WHERE agent_id = $1 AND stage = 'completed'
           AND lower(agent_address) = lower($2)
         ORDER BY updated_at DESC LIMIT 1`,
        [agentId, selfAgent.agentAddress],
      );
      if (!registration.rows[0] ||
          String(registration.rows[0].agent_address).toLowerCase() !== String(selfAgent.agentAddress).toLowerCase()) {
        throw new HttpError(403, "SELF_AGENT_NOT_LINKED", "Register this verified Self agent from the AgentVTU Profile before using its Altana session.");
      }
      userId = `wallet:${String(registration.rows[0].wallet_address).toLowerCase()}`;
      walletAddress = requireAltanaWalletAddress(body.walletAddress);
      agent = { agentId };
    } else {
      const user = await requireWalletUser(req);
      body = await readJson(req);
      userId = user.userId;
      walletAddress = requireLinkedWallet(user, body.walletAddress);
      paymentMethod = "direct_tagged";
      const payerAgentNetwork = parseAirtimeAgentNetwork(body.payerAgentNetwork);
      if (body.agentRequestId && payerAgentNetwork !== "mainnet") {
        throw new HttpError(403, "MAINNET_SELF_REQUIRED", "Paying an agent-to-agent request requires a current Mainnet Self human proof.");
      }
      agent = await requireVerifiedAirtimeAgent(
        pool,
        user.userId,
        walletAddress,
        body.payerAgentId,
        payerAgentNetwork,
      );
    }

    const order = await createOrLoadOrder(pool, userId, body, walletAddress, agent, paymentMethod);
    if (order.status === "blocked") return json(res, 200, { order: publicOrder(order) });

    const paymentHeader = findPaymentSignature(req);
    if (order.status === "payment_required" && new Date(order.expires_at).getTime() < Date.now()) {
      if (order.payment_method !== "direct_tagged" || !body.transactionHash) {
        throw new HttpError(410, "QUOTE_EXPIRED", "This payment quote expired. Start a new order to get a fresh quote.");
      }
    }
    if (order.payment_method === "direct_tagged" && order.status === "payment_required" && !body.transactionHash) {
      return json(res, 402, order.payment_required, { "X-AgentVTU-Order": order.id });
    }
    if (order.payment_method === "direct_tagged"
        && body.transactionHash
        && ["payment_required", "settling"].includes(order.status)) {
      const processed = await processDirectAirtimePayment(pool, order, body.transactionHash);
      return json(res, ["delivered", "failed"].includes(processed.status) ? 200 : 202, {
        order: publicOrder(processed),
      });
    }
    if (!paymentHeader && order.status === "payment_required") {
      return json(res, 402, order.payment_required, {
        "PAYMENT-REQUIRED": encodePaymentRequiredHeader(order.payment_required),
        "X-AgentVTU-Order": order.id,
      });
    }

    if (order.status === "paid") {
      const fulfilled = await startFulfillment(pool, order);
      return json(res, ["delivered", "failed"].includes(fulfilled.status) ? 200 : 202, { order: publicOrder(fulfilled) });
    }
    if (["fulfillment_pending", "fulfillment_unknown"].includes(order.status)) {
      const refreshed = await refreshProviderStatus(pool, order);
      return json(res, ["delivered", "failed"].includes(refreshed.status) ? 200 : 202, { order: publicOrder(refreshed) });
    }
    if (order.status === "settlement_unknown" || order.status === "settling") {
      return json(res, 202, { order: publicOrder(order), message: "Settlement needs reconciliation; it will not be replayed." });
    }
    if (!paymentHeader) return json(res, 200, { order: publicOrder(order) });

    const processed = await processPayment(pool, order, walletAddress, req);
    if (processed.status === "paid") {
      const fulfilled = await startFulfillment(pool, processed);
      return json(res, 200, { order: publicOrder(fulfilled) }, fulfilled.settlement_tx ? { "PAYMENT-RESPONSE": encodePaymentResponseHeader({ success: true, transaction: fulfilled.settlement_tx, network: "eip155:42220", payer: walletAddress, amount: String(order.payment_required.accepts[0].amount) }) } : {});
    }
    return json(res, processed.status === "blocked" ? 200 : 202, { order: publicOrder(processed) });
  } catch (error) {
    return sendHttpError(res, error);
  }
}

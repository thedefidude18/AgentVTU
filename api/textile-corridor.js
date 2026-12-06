import { fromDataSuffix } from "@celo/attribution-tags";
import { getCeloAttributionSuffix } from "./celo-attribution.js";
import { HttpError, json, readJson, requirePrivyUser, sendHttpError } from "./_shared.js";

const TEXTILE_API = "https://api.textilecredit.com/v2";
const CELO_CHAIN_ID = 42220;
const CELO_USDT = "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e";
const CELO_CNGN = "0xf6829d7393dae24509eb1e52ee8e572e2e271a4f";
const CELO_REACTOR = "0xa9aa0a64769cbed4d3b1ceb4df01cde915c235b3";
const CELO_VAULT_EXECUTOR = "0x01b006d5c687bde182aa36f542f1f014144742e2";
const CELO_TEXTILE_EXECUTORS = new Set([CELO_REACTOR, CELO_VAULT_EXECUTOR]);
const MAX_SELL_ATOMIC = 10_000_000_000n;
const ADDRESS_PATTERN = /^0x[0-9a-f]{40}$/i;
const HEX_DATA_PATTERN = /^0x(?:[0-9a-f]{2})+$/i;
const RFQ_ID_PATTERN = /^rfq_[a-z0-9_-]{1,128}$/i;

function getTextileConfig() {
  const apiKey = process.env.TEXTILE_API_KEY;
  if (!apiKey) {
    throw new HttpError(503, "TEXTILE_NOT_CONFIGURED", "Configure the Textile partner API key on the server.");
  }
  const builderCode = process.env.CELO_ATTRIBUTION_TAG || "";
  if (!/^celo_[a-z0-9]{12}$/.test(builderCode)) {
    throw new HttpError(503, "CELO_ATTRIBUTION_NOT_CONFIGURED", "Set CELO_ATTRIBUTION_TAG to the exact code assigned to this hackathon entry.");
  }
  return {
    apiKey,
    builderCode,
    transferSuffix: getCeloAttributionSuffix(),
  };
}

function normalizeTaker(user, value) {
  const taker = String(value || "").toLowerCase();
  if (!ADDRESS_PATTERN.test(taker) || !user.walletAddresses.includes(taker)) {
    throw new HttpError(403, "TAKER_WALLET_NOT_LINKED", "Use an Ethereum wallet linked to your signed-in Privy account.");
  }
  return taker;
}

function toPositiveAmount(value) {
  const amount = String(value ?? "").trim();
  if (!/^(?:0|[1-9]\d{0,7})(?:\.\d{1,6})?$/.test(amount)) {
    throw new HttpError(400, "INVALID_SELL_AMOUNT", "Enter a USDT amount with up to six decimal places.");
  }
  const [whole, fraction = ""] = amount.split(".");
  const atomic = BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0") || "0");
  if (atomic < 1_000_000n) {
    throw new HttpError(400, "SELL_AMOUNT_TOO_SMALL", "Textile's Celo corridor requires at least 1 USDT per conversion.");
  }
  if (atomic > MAX_SELL_ATOMIC) {
    throw new HttpError(400, "SELL_AMOUNT_TOO_LARGE", "A single demo conversion cannot exceed 10,000 USDT.");
  }
  return { amount, atomic: atomic.toString() };
}

function assertAttributedQuote(data, taker, expectedSellAmount, builderCode) {
  const quote = data?.quote;
  const transactions = data?.transactions;
  const swap = transactions?.swap;
  const attributionSuffix = data?.attributionSuffix;
  if (data?.status === "no_quote") {
    return {
      status: data.status,
      reason: typeof data?.reason === "string" ? data.reason : "no_valid_quote",
      retryAfterMs: Number.isFinite(data?.retryAfterMs) ? data.retryAfterMs : null,
    };
  }
  if (data?.status !== "quoted") {
    throw new HttpError(502, "TEXTILE_RESPONSE_INVALID", "Textile FX did not return a firm quote or a no-quote result.");
  }
  if (!RFQ_ID_PATTERN.test(String(data.rfqId || ""))) {
    throw new HttpError(502, "TEXTILE_QUOTE_INVALID", "Textile returned an invalid RFQ id.");
  }
  if (!quote || quote.taker?.toLowerCase() !== taker
      || !ADDRESS_PATTERN.test(quote.spender || "")
      || !CELO_TEXTILE_EXECUTORS.has(quote.spender.toLowerCase())
      || !/^\d+$/.test(String(quote.sellAmount || ""))
      || !/^\d+$/.test(String(quote.takerPays || ""))
      || !/^\d+$/.test(String(quote.buyAmount || ""))
      || !/^\d+$/.test(String(quote.feeAmount ?? ""))
      || BigInt(quote.sellAmount) !== BigInt(expectedSellAmount)
      || BigInt(quote.takerPays) <= 0n || BigInt(quote.takerPays) > BigInt(quote.sellAmount)
      || BigInt(quote.takerPays) > MAX_SELL_ATOMIC
      || BigInt(quote.buyAmount) <= 0n
      || !Number.isFinite(Date.parse(quote.expiresAt))
      || Date.parse(quote.expiresAt) <= Date.now()) {
    throw new HttpError(502, "TEXTILE_QUOTE_INVALID", "Textile returned an incomplete or mismatched firm quote.");
  }
  if (!swap || swap.chainId !== CELO_CHAIN_ID
      || String(swap.to || "").toLowerCase() !== String(quote.reactor || "").toLowerCase()
      || !ADDRESS_PATTERN.test(swap.to || "")
      || !CELO_TEXTILE_EXECUTORS.has(swap.to.toLowerCase())
      || !HEX_DATA_PATTERN.test(swap.data || "")
      || !/^\d+$/.test(String(swap.value ?? "0"))
      || BigInt(swap.value || "0") !== 0n
      || !HEX_DATA_PATTERN.test(attributionSuffix || "")
      || !swap.data.toLowerCase().endsWith(attributionSuffix.slice(2).toLowerCase())) {
    throw new HttpError(502, "TEXTILE_QUOTE_UNTAGGED", "Textile did not return a valid, tagged Celo swap transaction. Do not sign this quote.");
  }
  const decodedAttribution = fromDataSuffix(attributionSuffix);
  if (!decodedAttribution?.codes.includes("textile_api") || !decodedAttribution.codes.includes(builderCode)) {
    throw new HttpError(502, "TEXTILE_QUOTE_UNTAGGED", "Textile's swap attribution is missing the required Textile or hackathon code. Do not sign this quote.");
  }
  return {
    status: "quoted",
    rfqId: data.rfqId,
    quote: {
      sellAmount: String(quote.sellAmount),
      buyAmount: String(quote.buyAmount),
      feeAmount: String(quote.feeAmount),
      takerPays: String(quote.takerPays),
      expiresAt: quote.expiresAt,
      taker: quote.taker,
      spender: quote.spender,
      reactor: quote.reactor,
    },
    transactions: {
      swap: {
        to: swap.to,
        data: swap.data,
        value: String(swap.value || "0"),
        chainId: swap.chainId,
      },
    },
    attributionSuffix,
  };
}

async function textileRequest(path, { apiKey, method = "GET", body, timeout = 12_000 }) {
  let response;
  try {
    response = await fetch(`${TEXTILE_API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new HttpError(502, "TEXTILE_UNAVAILABLE", "Textile FX could not be reached. Check the RFQ status before retrying.");
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = typeof payload?.error?.message === "string" ? payload.error.message
      : typeof payload?.message === "string" ? payload.message
        : "Textile FX rejected the request.";
    throw new HttpError(response.status === 401 ? 503 : 502, response.status === 401 ? "TEXTILE_KEY_INVALID" : "TEXTILE_REQUEST_FAILED", message);
  }
  if (!payload || typeof payload !== "object") {
    throw new HttpError(502, "TEXTILE_RESPONSE_INVALID", "Textile FX returned an invalid response.");
  }
  return payload.data;
}

async function findOwnedRfq(rfqId, taker, apiKey) {
  if (!RFQ_ID_PATTERN.test(rfqId)) throw new HttpError(400, "INVALID_RFQ_ID", "The Textile RFQ id is invalid.");
  const data = await textileRequest(`/rfq/${encodeURIComponent(rfqId)}`, { apiKey });
  if (data?.taker?.toLowerCase() !== taker) {
    throw new HttpError(404, "RFQ_NOT_FOUND", "This Textile RFQ does not belong to the connected wallet.");
  }
  return data;
}

export function sanitizeTextileStatus(data) {
  return {
    rfqId: data.rfqId,
    status: data.status,
    taker: data.taker,
    sellAmount: data.sellAmount,
    buyAmount: data.buyAmount,
    txHash: data.txHash || null,
    filledAt: data.filledAt || null,
    failReason: data.failReason || null,
  };
}

export { assertAttributedQuote, normalizeTaker, toPositiveAmount };

export default async function handler(req, res) {
  try {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      return json(res, 405, { error: "Use POST to request or manage a Textile FX conversion." });
    }
    const user = await requirePrivyUser(req);
    const body = await readJson(req);
    const action = String(body.action || "");
    const taker = normalizeTaker(user, body.taker);
    const { apiKey, builderCode, transferSuffix } = getTextileConfig();

    if (action === "quote") {
      const { amount, atomic } = toPositiveAmount(body.sellAmount);
      const data = await textileRequest("/rfq/request", {
        apiKey,
        method: "POST",
        timeout: 75_000,
        body: {
          chainId: CELO_CHAIN_ID,
          sellToken: CELO_USDT,
          buyToken: CELO_CNGN,
          sellAmount: atomic,
          taker,
          includeAttribution: true,
          builderCodes: [builderCode],
        },
      });
      const result = assertAttributedQuote(data, taker, atomic, builderCode);
      if (result.status !== "quoted") return json(res, 200, result);
      return json(res, 200, {
        ...result,
        sellAmountDisplay: amount,
        sellToken: CELO_USDT,
        buyToken: CELO_CNGN,
        transferSuffix,
      });
    }

    const rfqId = String(body.rfqId || "");
    await findOwnedRfq(rfqId, taker, apiKey);

    if (action === "status") {
      const data = await textileRequest(`/rfq/${encodeURIComponent(rfqId)}`, { apiKey });
      return json(res, 200, sanitizeTextileStatus(data));
    }
    if (action === "submit") {
      const txHash = String(body.txHash || "");
      if (!/^0x[0-9a-f]{64}$/i.test(txHash)) {
        throw new HttpError(400, "INVALID_TRANSACTION_HASH", "Provide the Celo swap transaction hash.");
      }
      const data = await textileRequest(`/rfq/${encodeURIComponent(rfqId)}/submit`, {
        apiKey,
        method: "POST",
        body: { txHash },
      });
      return json(res, 200, sanitizeTextileStatus(data));
    }
    if (action === "cancel") {
      const data = await textileRequest(`/rfq/${encodeURIComponent(rfqId)}/cancel`, {
        apiKey,
        method: "POST",
        body: {},
      });
      return json(res, 200, { rfqId: data.rfqId, status: data.status });
    }
    throw new HttpError(400, "INVALID_ACTION", "Choose quote, status, submit or cancel.");
  } catch (error) {
    return sendHttpError(res, error);
  }
}

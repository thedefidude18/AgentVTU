import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getAddress, recoverMessageAddress } from "viem";
import { HttpError } from "./_shared.js";

export const WALLET_SESSION_COOKIE = "agentvtu_wallet_session";
export const WALLET_SESSION_SECONDS = 7 * 24 * 60 * 60;
export const WALLET_CHALLENGE_SECONDS = 5 * 60;

function sessionSecret(secret = process.env.WALLET_SESSION_SECRET) {
  if (typeof secret !== "string" || secret.length < 32) {
    throw new HttpError(503, "WALLET_AUTH_NOT_CONFIGURED", "Wallet login is not configured. Set WALLET_SESSION_SECRET to a random secret with at least 32 characters.");
  }
  return secret;
}

export function assertWalletAuthConfigured(secret = process.env.WALLET_SESSION_SECRET) {
  sessionSecret(secret);
}

function signatureFor(value, secret) {
  return createHmac("sha256", secret).update(value).digest("base64url");
}

function equalSignatures(left, right) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function parseCookies(header = "") {
  const cookies = new Map();
  for (const part of String(header).split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    cookies.set(part.slice(0, separator).trim(), part.slice(separator + 1).trim());
  }
  return cookies;
}

export function appOrigin(value = process.env.APP_ORIGIN) {
  if (!value) {
    throw new HttpError(503, "APP_ORIGIN_NOT_CONFIGURED", "Set APP_ORIGIN to the exact HTTPS AgentVTU origin before enabling wallet login.");
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new HttpError(503, "APP_ORIGIN_INVALID", "APP_ORIGIN must be a valid HTTPS origin.");
  }
  if (!["https:", "http:"].includes(parsed.protocol) || parsed.origin !== value.replace(/\/$/, "")) {
    throw new HttpError(503, "APP_ORIGIN_INVALID", "APP_ORIGIN must contain only the AgentVTU origin, without a path.");
  }
  if (parsed.protocol !== "https:" && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
    throw new HttpError(503, "APP_ORIGIN_INVALID", "APP_ORIGIN must use HTTPS outside localhost.");
  }
  return parsed.origin;
}

export function requireSameOrigin(req, expectedOrigin = appOrigin()) {
  const origin = req.headers?.origin;
  if (origin !== expectedOrigin) {
    throw new HttpError(403, "ORIGIN_INVALID", "Wallet authentication requests must come from the configured AgentVTU origin.");
  }
}

export function createSignInMessage({ origin, address, nonce, issuedAt, expiresAt }) {
  const normalizedAddress = String(address || "").toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(normalizedAddress)) {
    throw new HttpError(400, "WALLET_INVALID", "Connect a valid EVM wallet address.");
  }
  const domain = new URL(origin).host;
  return `${domain} wants you to sign in with your Ethereum account:
${getAddress(normalizedAddress)}

Sign in to AgentVTU. This signature does not send a transaction or authorize a payment.

URI: ${origin}
Version: 1
Chain ID: 42220
Nonce: ${nonce}
Issued At: ${issuedAt}
Expiration Time: ${expiresAt}`;
}

export function createWalletSession(address, secret = process.env.WALLET_SESSION_SECRET, now = Date.now()) {
  const key = sessionSecret(secret);
  const normalizedAddress = String(address || "").toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(normalizedAddress)) {
    throw new HttpError(400, "WALLET_INVALID", "Connect a valid EVM wallet address.");
  }
  const issuedAt = Math.floor(now / 1000);
  const payload = Buffer.from(JSON.stringify({
    address: normalizedAddress,
    issuedAt,
    expiresAt: issuedAt + WALLET_SESSION_SECONDS,
    issuer: "agentvtu",
  })).toString("base64url");
  return `${payload}.${signatureFor(payload, key)}`;
}

export function walletAddressFromSession(token, secret = process.env.WALLET_SESSION_SECRET, now = Date.now()) {
  if (typeof token !== "string") return null;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra) return null;
  const key = sessionSecret(secret);
  if (!equalSignatures(signature, signatureFor(payload, key))) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (decoded.issuer !== "agentvtu" || !Number.isInteger(decoded.expiresAt) ||
        decoded.expiresAt <= Math.floor(now / 1000) || !/^0x[0-9a-f]{40}$/.test(decoded.address || "")) return null;
    return decoded.address;
  } catch {
    return null;
  }
}

export function walletSessionFromRequest(req, secret = process.env.WALLET_SESSION_SECRET, now = Date.now()) {
  const token = parseCookies(req.headers?.cookie).get(WALLET_SESSION_COOKIE);
  const address = walletAddressFromSession(token, secret, now);
  return address ? {
    address,
    userId: `wallet:${address}`,
    walletAddresses: [address],
  } : null;
}

export function walletSessionCookie(token, { clear = false, secure = process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL) } = {}) {
  const parts = [
    `${WALLET_SESSION_COOKIE}=${clear ? "" : token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=" + (clear ? "0" : String(WALLET_SESSION_SECONDS)),
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function createWalletNonce() {
  return randomBytes(24).toString("base64url");
}

export async function verifySignInSignature({ address, message, signature }) {
  try {
    const recovered = await recoverMessageAddress({ message, signature });
    if (recovered.toLowerCase() !== String(address).toLowerCase()) {
      throw new HttpError(401, "SIGNATURE_MISMATCH", "The wallet signature does not match the connected address.");
    }
    return recovered.toLowerCase();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(401, "SIGNATURE_INVALID", "Wallet signature could not be verified. Sign the current AgentVTU login message.");
  }
}

export function hasWalletSessionCookie(req) {
  return parseCookies(req.headers?.cookie).has(WALLET_SESSION_COOKIE);
}

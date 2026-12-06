import assert from "node:assert/strict";
import test from "node:test";
import { privateKeyToAccount } from "viem/accounts";
import {
  appOrigin,
  createSignInMessage,
  createWalletSession,
  hasWalletSessionCookie,
  requireSameOrigin,
  WALLET_SESSION_COOKIE,
  walletAddressFromSession,
  walletSessionCookie,
  walletSessionFromRequest,
  verifySignInSignature,
} from "./_wallet-auth.js";

const secret = "local-test-wallet-session-secret-32-bytes";
const account = privateKeyToAccount(`0x${"01".padStart(64, "0")}`);
const now = Date.parse("2026-12-06T12:00:00.000Z");

test("wallet login message binds the checksummed wallet, Celo, origin, nonce and expiry", () => {
  const message = createSignInMessage({
    origin: "https://agentvtu.example",
    address: account.address.toLowerCase(),
    nonce: "0123456789abcdefghijklmnopqrstuv",
    issuedAt: "2026-12-06T12:00:00.000Z",
    expiresAt: "2026-12-06T12:05:00.000Z",
  });
  assert.match(message, /agentvtu\.example wants you to sign in/);
  assert.match(message, new RegExp(account.address));
  assert.match(message, /Chain ID: 42220/);
  assert.match(message, /Nonce: 0123456789abcdefghijklmnopqrstuv/);
  assert.match(message, /does not send a transaction or authorize a payment/);
});

test("wallet signature must recover to the challenged address", async () => {
  const message = "AgentVTU wallet sign-in test";
  const signature = await account.signMessage({ message });
  assert.equal(await verifySignInSignature({ address: account.address, message, signature }), account.address.toLowerCase());
  await assert.rejects(verifySignInSignature({
    address: "0x1111111111111111111111111111111111111111",
    message,
    signature,
  }), /does not match/);
});

test("wallet sessions are signed, expire, and bind to one wallet", () => {
  const token = createWalletSession(account.address, secret, now);
  assert.equal(walletAddressFromSession(token, secret, now), account.address.toLowerCase());
  assert.equal(walletAddressFromSession(token, secret, now + 8 * 24 * 60 * 60 * 1000), null);
  assert.equal(walletAddressFromSession(token + "x", secret, now), null);
  assert.equal(walletAddressFromSession(token, "a-different-secret-with-more-than-32-bytes", now), null);
});

test("wallet session cookie is HTTP-only and same-site, and request identity comes from the cookie", () => {
  const token = createWalletSession(account.address, secret, now);
  const cookie = walletSessionCookie(token, { secure: true });
  assert.match(cookie, new RegExp(`^${WALLET_SESSION_COOKIE}=`));
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Secure/);
  const req = { headers: { cookie: cookie.split(";")[0] } };
  assert.equal(hasWalletSessionCookie(req), true);
  assert.deepEqual(walletSessionFromRequest(req, secret, now), {
    address: account.address.toLowerCase(),
    userId: `wallet:${account.address.toLowerCase()}`,
    walletAddresses: [account.address.toLowerCase()],
  });
});

test("wallet authentication enforces the configured application origin", () => {
  assert.equal(appOrigin("https://agentvtu.example"), "https://agentvtu.example");
  assert.throws(() => appOrigin("https://agentvtu.example/profile"), /without a path/);
  assert.throws(() => requireSameOrigin({ headers: { origin: "https://attacker.example" } }, "https://agentvtu.example"), /configured AgentVTU origin/);
  assert.doesNotThrow(() => requireSameOrigin({ headers: { origin: "https://agentvtu.example" } }, "https://agentvtu.example"));
});

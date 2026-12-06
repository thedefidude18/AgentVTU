import assert from "node:assert/strict";
import test from "node:test";
import { privateKeyToAccount } from "viem/accounts";
import { createPublicSessionSigner, createSelfAgentSessionSigner } from "../src/altana-session.js";

test("public Altana session signer exposes no private key", () => {
  const account = privateKeyToAccount("0x" + "0".repeat(63) + "1");
  const signer = createPublicSessionSigner(account.publicKey);

  assert.equal(signer.address, account.address);
  assert.equal(signer.publicKey, account.publicKey);
  assert.equal("_privateKey" in signer, false);
  assert.deepEqual(Object.keys(signer).sort(), ["address", "publicKey", "signDigest", "type"]);
});

test("public Altana session signer rejects private keys and malformed public keys", () => {
  assert.throws(() => createPublicSessionSigner("0x" + "1".repeat(64)), /public key, not its private key/);
  assert.throws(() => createPublicSessionSigner("0x04abcd"), /uncompressed secp256k1 public key/);
});

test("public Altana session signer cannot sign", async () => {
  const account = privateKeyToAccount("0x" + "0".repeat(63) + "1");
  const signer = createPublicSessionSigner(account.publicKey);

  await assert.rejects(
    signer.signDigest("0x" + "0".repeat(64)),
    /private key is held by its external runtime/,
  );
});

test("Self-bound Altana sessions require the verified Self agent signing address", () => {
  const account = privateKeyToAccount("0x" + "0".repeat(63) + "1");
  const signer = createSelfAgentSessionSigner(account.publicKey, account.address);

  assert.equal(signer.address, account.address);
  assert.throws(
    () => createSelfAgentSessionSigner(account.publicKey, "0x" + "22".repeat(20)),
    /currently verified Self Agent ID/,
  );
});

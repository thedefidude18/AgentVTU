import assert from "node:assert/strict";
import test from "node:test";
import { CELO, createClient } from "@altananetwork/sdk";
import { toDataSuffix } from "@celo/attribution-tags";
import { callsWithAttribution, parseAttribution } from "../node_modules/@altananetwork/sdk/dist/attribution.js";

const code = "celo_84584378579e";
const tag = toDataSuffix(["altana", code]);

test("Altana app calls receive the Altana and assigned Celo codes", () => {
  const calls = [{ to: "0x1111111111111111111111111111111111111111", value: 0n, data: "0x1234" }];
  const [tagged] = callsWithAttribution(calls, tag);
  assert.deepEqual(parseAttribution(tagged.data)?.codes, ["altana", code]);
  assert.equal(calls[0].data, "0x1234");
});

test("Altana refuses transactions without a safely taggable call", () => {
  const relayCall = [{ to: "0x0729E2a4716d9f7dD17858d5d504426D228697f7", data: "0x1234" }];
  const sessionNativeTransfer = [{ to: "0x1111111111111111111111111111111111111111", value: 0n }];
  assert.throws(() => callsWithAttribution(relayCall, tag), /Nothing was sent/);
  assert.throws(() => callsWithAttribution(sessionNativeTransfer, tag, { session: true }), /Nothing was sent/);
});

test("Altana wallet provisioning and session revocation fail closed with app attribution enabled", async () => {
  const client = createClient({ chains: [CELO], appCode: code });
  assert.throws(() => client.createWallet({}), /provisioning cannot carry/);
  assert.throws(() => client.createPasskeyWallet({ name: "test" }), /provisioning cannot carry/);
  await assert.rejects(client.revokeSession({}), /key-removal|revocation cannot carry|nothing was sent/i);
});

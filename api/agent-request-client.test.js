import assert from "node:assert/strict";
import test from "node:test";
import { submitAgentAirtimeRequest } from "../scripts/agent-request-client.js";

const verifiedAgent = {
  agentId: 42,
  isVerified: true,
  hasHumanProof: true,
  isProofFresh: true,
};

test("sends an exact MTN airtime request through the external Self signer", async () => {
  let sent;
  const agent = {
    getInfo: async () => verifiedAgent,
    fetch: async (url, options) => {
      sent = { url: String(url), options };
      return new Response(JSON.stringify({ request: { id: "request-uuid", status: "pending" } }), { status: 201 });
    },
  };

  const request = await submitAgentAirtimeRequest({
    agent,
    apiBase: "https://agentvtu.example/",
    requestId: "agent-b-request-0001",
    phone: "08031234567",
    amount: 1000,
    beneficiaryAgentId: "43",
  });

  assert.equal(request.status, "pending");
  assert.equal(sent.url, "https://agentvtu.example/api/agent-requests");
  assert.equal(sent.options.method, "POST");
  assert.deepEqual(JSON.parse(sent.options.body), {
    requestId: "agent-b-request-0001",
    phone: "08031234567",
    network: "MTN",
    service: "airtime",
    amount: 1000,
    beneficiaryAgentId: "43",
  });
});

test("does not submit requests for an unverified or stale Self agent", async () => {
  let submitted = false;
  const agent = {
    getInfo: async () => ({ ...verifiedAgent, isProofFresh: false }),
    fetch: async () => { submitted = true; },
  };

  await assert.rejects(
    submitAgentAirtimeRequest({ agent, apiBase: "https://agentvtu.example", phone: "08031234567", amount: 1000 }),
    /current human proof/,
  );
  assert.equal(submitted, false);
});

test("rejects insecure public API URLs before signing", async () => {
  let submitted = false;
  const agent = {
    getInfo: async () => verifiedAgent,
    fetch: async () => { submitted = true; },
  };

  await assert.rejects(
    submitAgentAirtimeRequest({ agent, apiBase: "http://agentvtu.example", phone: "08031234567", amount: 1000 }),
    /HTTPS/,
  );
  assert.equal(submitted, false);
});

test("surfaces API errors instead of returning a request-shaped success", async () => {
  const agent = {
    getInfo: async () => verifiedAgent,
    fetch: async () => new Response(JSON.stringify({ error: "Only MTN airtime is currently enabled." }), { status: 422 }),
  };

  await assert.rejects(
    submitAgentAirtimeRequest({ agent, apiBase: "https://agentvtu.example", phone: "08031234567", amount: 1000 }),
    /Only MTN airtime is currently enabled/,
  );
});

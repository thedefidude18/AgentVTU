import test from "node:test";
import assert from "node:assert/strict";
import handler from "./chat.js";

test("uses OpenRouter tool calls and a concise purchase confirmation", async () => {
  const previousApiKey = process.env.OPENROUTER_API_KEY;
  const previousFetch = globalThis.fetch;
  let upstreamRequest;
  process.env.OPENROUTER_API_KEY = "test-key";
  globalThis.fetch = async (url, options) => {
    upstreamRequest = { url, options };
    return {
    ok: true,
    json: async () => ({
      model: "qwen/qwen3-4b:free",
      choices: [{
        message: {
          content: "The user wants to buy airtime. I need to call agentvtu_action.",
          tool_calls: [{
            type: "function",
            function: {
              name: "agentvtu_action",
              arguments: JSON.stringify({
                  action: "purchase",
                  network: "MTN",
                  phone: "08031234567",
                  amountNgn: 500,
                  asset: "cNGN",
                  reply: "The order is prepared for review.",
              }),
            },
          }],
        },
      }],
    }),
    };
  };

  const response = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    end(body) { this.body = body; },
  };

  try {
    await handler({
      method: "POST",
      body: { messages: [{ role: "user", content: "Buy ₦500 MTN airtime for 08031234567" }] },
    }, response);

    const payload = JSON.parse(response.body);
    assert.equal(payload.action.type, "purchase");
    assert.equal(payload.reply, "I’ve prepared the order details for you to review.");
    assert.doesNotMatch(payload.reply, /agentvtu_action|user wants/i);
    assert.equal(payload.model, "qwen/qwen3-4b:free");
    assert.equal(upstreamRequest.url, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(upstreamRequest.options.headers.Authorization, "Bearer test-key");
    const requestBody = JSON.parse(upstreamRequest.options.body);
    assert.equal(requestBody.model, "openrouter/free");
    assert.equal(requestBody.tools[0].function.name, "agentvtu_action");
    assert.equal(requestBody.messages[0].role, "system");
  } finally {
    globalThis.fetch = previousFetch;
    if (previousApiKey == null) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previousApiKey;
  }
});

test("reports the OpenRouter free-model route without exposing its key", async () => {
  const previousApiKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-key";
  const response = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    end(body) { this.body = body; },
  };
  try {
    await handler({ method: "GET" }, response);
    assert.deepEqual(JSON.parse(response.body), {
      configured: true,
      model: "openrouter/free",
      tier: "free",
    });
    assert.doesNotMatch(response.body, /test-key/);
  } finally {
    if (previousApiKey == null) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previousApiKey;
  }
});

test("rejects malformed OpenRouter tool arguments instead of returning a success-shaped response", async () => {
  const previousApiKey = process.env.OPENROUTER_API_KEY;
  const previousFetch = globalThis.fetch;
  process.env.OPENROUTER_API_KEY = "test-key";
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      choices: [{
        message: {
          tool_calls: [{ function: { name: "agentvtu_action", arguments: "null" } }],
        },
      }],
    }),
  });
  const response = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    end(body) { this.body = body; },
  };
  try {
    await handler({
      method: "POST",
      body: { messages: [{ role: "user", content: "Buy airtime" }] },
    }, response);
    assert.equal(response.statusCode, 502);
    assert.equal(JSON.parse(response.body).code, "OPENROUTER_INVALID_ACTION");
  } finally {
    globalThis.fetch = previousFetch;
    if (previousApiKey == null) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previousApiKey;
  }
});

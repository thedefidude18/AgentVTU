import assert from "node:assert/strict";
import test from "node:test";
import handler, { notificationLimit } from "./notifications.js";

test("notification limits default safely and clamp to the supported range", () => {
  assert.equal(notificationLimit(null), 30);
  assert.equal(notificationLimit(""), 30);
  assert.equal(notificationLimit("12"), 12);
  assert.equal(notificationLimit("0"), 1);
  assert.equal(notificationLimit("80"), 50);
  assert.equal(notificationLimit("invalid"), 30);
});

test("notification API does not expose a feed without Privy authentication", async () => {
  const response = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    end(body) { this.body = body; },
  };
  await handler({ method: "GET", headers: {}, url: "/api/notifications" }, response);
  assert.equal(response.statusCode, 401);
  assert.equal(JSON.parse(response.body).code, "AUTH_REQUIRED");
});

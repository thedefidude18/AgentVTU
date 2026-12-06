import test from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics } from "viem";
import { toDataSuffix } from "@celo/attribution-tags";
import {
  buildErc8004RegistrationUri,
  CELO_ERC8004_IDENTITY_REGISTRY,
  encodeErc8004RegisterTransaction,
  getErc8004AgentId,
} from "./_erc8004.js";

test("builds an ERC-8004 registration document with a public HTTPS service URL", () => {
  const uri = buildErc8004RegistrationUri("https://agentvtu.example/path");
  const document = JSON.parse(Buffer.from(uri.split(",")[1], "base64").toString("utf8"));

  assert.equal(document.type, "https://eips.ethereum.org/EIPS/eip-8004#registration-v1");
  assert.equal(document.name, "AgentVTU");
  assert.equal(document.services[0].endpoint, "https://agentvtu.example");
  assert.equal(document.x402Support, true);
  assert.match(document.image, /^data:image\/svg\+xml,/);
  assert.match(CELO_ERC8004_IDENTITY_REGISTRY, /^0x[0-9a-f]{40}$/i);
});

test("rejects insecure or credential-bearing ERC-8004 service URLs", () => {
  assert.throws(() => buildErc8004RegistrationUri("http://agentvtu.example"), /HTTPS/);
  assert.throws(() => buildErc8004RegistrationUri("https://user:pass@agentvtu.example"), /credentials/);
});

test("encodes the registry call and appends the assigned Celo attribution suffix", () => {
  const { agentURI, data } = encodeErc8004RegisterTransaction({
    endpoint: "https://agentvtu.example",
    attributionTag: "celo_84584378579e",
  });
  const suffix = toDataSuffix("celo_84584378579e");
  const dataWithoutSuffix = `0x${data.slice(2, -suffix.slice(2).length)}`;
  const decoded = decodeFunctionData({
    abi: [{
      type: "function",
      name: "register",
      stateMutability: "nonpayable",
      inputs: [{ name: "agentURI", type: "string" }],
      outputs: [{ name: "agentId", type: "uint256" }],
    }],
    data: dataWithoutSuffix,
  });

  assert.equal(decoded.functionName, "register");
  assert.equal(decoded.args[0], agentURI);
  assert.ok(data.endsWith(suffix.slice(2)));
  assert.throws(() => encodeErc8004RegisterTransaction({
    endpoint: "https://agentvtu.example",
    attributionTag: "",
  }), /assigned Celo attribution tag/);
});

test("reads the minted ERC-8004 agent ID from the Registered event", () => {
  const abi = [{
    type: "event",
    name: "Registered",
    anonymous: false,
    inputs: [
      { name: "agentId", type: "uint256", indexed: true },
      { name: "agentURI", type: "string", indexed: false },
      { name: "owner", type: "address", indexed: true },
    ],
  }];
  const topics = encodeEventTopics({
    abi,
    eventName: "Registered",
    args: { agentId: 123n, owner: "0x0000000000000000000000000000000000000001" },
  });
  const receipt = {
    logs: [{
      topics,
      data: encodeAbiParameters([{ type: "string" }], ["data:application/json;base64,e30="]),
    }],
  };

  assert.equal(getErc8004AgentId(receipt), "123");
  assert.equal(getErc8004AgentId({ logs: [] }), null);
});

import { decodeEventLog, encodeFunctionData } from "viem";
import { toDataSuffix } from "@celo/attribution-tags";

export const CELO_ERC8004_IDENTITY_REGISTRY = "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432";

const IDENTITY_REGISTRY_ABI = [{
  type: "function",
  name: "register",
  stateMutability: "nonpayable",
  inputs: [{ name: "agentURI", type: "string" }],
  outputs: [{ name: "agentId", type: "uint256" }],
}];
const REGISTERED_EVENT_ABI = [{
  type: "event",
  name: "Registered",
  anonymous: false,
  inputs: [
    { name: "agentId", type: "uint256", indexed: true },
    { name: "agentURI", type: "string", indexed: false },
    { name: "owner", type: "address", indexed: true },
  ],
}];

function agentImageDataUri() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><rect width="256" height="256" rx="56" fill="#1c2b20"/><circle cx="128" cy="128" r="76" fill="#bce86c"/><path d="M92 142h72M128 92v72" stroke="#1c2b20" stroke-width="18" stroke-linecap="round"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function base64Utf8(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function buildErc8004RegistrationUri(endpoint) {
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error("Provide the public HTTPS URL for the AgentVTU service.");
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("ERC-8004 service URLs must use HTTPS and cannot include credentials.");
  }

  const document = {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: "AgentVTU",
    description: "AgentVTU provides verified agent-to-agent MTN airtime requests with payer authorization, x402 settlement, and VTpass fulfillment.",
    image: agentImageDataUri(),
    services: [{ name: "web", endpoint: url.origin }],
    x402Support: true,
    active: true,
  };
  return `data:application/json;base64,${base64Utf8(JSON.stringify(document))}`;
}

export function encodeErc8004RegisterTransaction({ endpoint, attributionTag }) {
  if (!/^celo_[a-z0-9]{12}$/.test(attributionTag || "")) {
    throw new Error("Set the assigned Celo attribution tag before registering.");
  }
  const agentURI = buildErc8004RegistrationUri(endpoint);
  const data = encodeFunctionData({
    abi: IDENTITY_REGISTRY_ABI,
    functionName: "register",
    args: [agentURI],
  });
  const suffix = toDataSuffix(attributionTag);
  return { agentURI, data: `${data}${suffix.slice(2)}` };
}

export function getErc8004AgentId(receipt) {
  for (const log of receipt?.logs || []) {
    try {
      const event = decodeEventLog({ abi: REGISTERED_EVENT_ABI, ...log });
      if (event.eventName === "Registered") return event.args.agentId.toString();
    } catch {
      continue;
    }
  }
  return null;
}

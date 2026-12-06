import { verifyTx } from "@celo/attribution-tags";
import { createPublicClient, http } from "viem";
import { celo } from "viem/chains";

const hash = process.argv[2];
const expectedCode = process.env.CELO_ATTRIBUTION_TAG;

if (!/^0x[0-9a-f]{64}$/i.test(hash || "")) {
  console.error("Usage: npm run verify:attribution -- 0x<transaction-hash>");
  process.exit(2);
}
if (!expectedCode || !/^celo_[a-z0-9]{12}$/.test(expectedCode)) {
  console.error("Set CELO_ATTRIBUTION_TAG to the exact code assigned to this hackathon entry.");
  process.exit(2);
}

const client = createPublicClient({
  chain: celo,
  transport: http(process.env.CELO_RPC_URL || undefined),
});

try {
  const attribution = await verifyTx({ client, hash });
  const matched = Boolean(attribution?.codes.includes(expectedCode));
  console.log(JSON.stringify({
    hash,
    expectedCode,
    codes: attribution?.codes || [],
    schemaId: attribution?.schemaId ?? null,
    matched,
  }, null, 2));
  if (!matched) process.exitCode = 1;
} catch (error) {
  console.error("Could not verify attribution for this Celo transaction:", error?.message || error);
  process.exitCode = 1;
}

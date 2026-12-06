import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CELO, createClient, signerFromPrivateKey } from "@altananetwork/sdk";

const provisionedNetworks = [CELO, ...(CELO.provisionAlso ?? [])];

export async function provisionPrivateKeyWallet({
  privateKey,
  appCode,
  confirmedUntaggedProvisioning,
  createClientImpl = createClient,
}) {
  if (!privateKey) {
    throw new Error("ALTANA_OWNER_PRIVATE_KEY is required from your secret manager.");
  }
  if (!appCode) {
    throw new Error("CELO_ATTRIBUTION_TAG is required.");
  }
  if (confirmedUntaggedProvisioning !== true) {
    throw new Error("Untagged Altana wallet provisioning was not confirmed. Nothing was sent.");
  }

  const signer = signerFromPrivateKey(privateKey);
  const client = createClientImpl({
    chains: [CELO],
    appCode,
    agentIdentity: false,
    allowUnattributedProvisioning: true,
  });
  const wallet = await client.createWallet({ signer });

  return {
    address: wallet.address,
    chains: provisionedNetworks.map((network) => network.chain.name),
  };
}

async function main() {
  const privateKey = process.env.ALTANA_OWNER_PRIVATE_KEY;
  const appCode = process.env.CELO_ATTRIBUTION_TAG;
  if (!privateKey) {
    throw new Error("ALTANA_OWNER_PRIVATE_KEY must be injected from your secret manager.");
  }
  if (!appCode) {
    throw new Error("CELO_ATTRIBUTION_TAG must be set to AgentVTU's assigned Celo code.");
  }
  if (!stdin.isTTY || !stdout.isTTY) {
    throw new Error("A terminal is required to confirm this untagged setup.");
  }

  console.log("This requests one-time, untagged Altana relay provisioning on Celo Mainnet and Ethereum.");
  console.log("The owner private key stays in this local process; it is never printed or saved by this script.");
  console.log("Later supported Altana actions will use AgentVTU's configured attribution code.");

  const prompt = createInterface({ input: stdin, output: stdout });
  let answer;
  try {
    answer = await prompt.question('Type "PROVISION" to continue: ');
  } finally {
    prompt.close();
  }
  if (answer.trim() !== "PROVISION") {
    throw new Error("Untagged Altana wallet provisioning was not confirmed. Nothing was sent.");
  }

  const result = await provisionPrivateKeyWallet({
    privateKey,
    appCode,
    confirmedUntaggedProvisioning: true,
  });
  console.log(`Altana wallet address: ${result.address}`);
  console.log(`Provisioning requested for: ${result.chains.join(", ")}`);
  console.log("Fund this address before granting a session or submitting an on-chain action.");
  console.log("This script does not create or export an agent session.");
}

function redactSecrets(message, secrets) {
  return secrets.reduce((redacted, secret) => redacted.replaceAll(secret, "[redacted]"), message);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      "Altana wallet provisioning failed:",
      redactSecrets(message, [process.env.ALTANA_OWNER_PRIVATE_KEY].filter(Boolean)),
    );
    process.exitCode = 1;
  });
}

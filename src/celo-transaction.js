import { createPublicClient, fallback, http, toHex } from "viem";
import { celo } from "viem/chains";

const celoRpc = createPublicClient({
  chain: celo,
  transport: fallback([
    http("https://celo.drpc.org", { retryCount: 0, timeout: 10_000 }),
    http("https://forno.celo.org", { retryCount: 0, timeout: 10_000 }),
  ]),
});

export async function prepareCeloTransaction({ from, to, data }, client = celoRpc) {
  try {
    const [estimatedGas, gasPrice, nonce] = await Promise.all([
      client.estimateGas({ account: from, to, data, value: 0n }),
      client.getGasPrice(),
      client.getTransactionCount({ address: from, blockTag: "pending" }),
    ]);

    return {
      gas: toHex((estimatedGas * 120n + 99n) / 100n),
      gasPrice: toHex(gasPrice),
      nonce: toHex(nonce),
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Celo RPC could not prepare the ERC-8004 transaction. No transaction was sent. Try again shortly. ${detail}`, { cause: error });
  }
}

export async function broadcastSignedCeloTransaction(serializedTransaction, client = celoRpc) {
  try {
    return await client.sendRawTransaction({ serializedTransaction });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Celo RPC could not broadcast the wallet-signed transaction. Check the wallet transaction history before retrying. ${detail}`,
      { cause: error },
    );
  }
}

export function waitForCeloTransactionReceipt(hash, timeout = 120_000) {
  return celoRpc.waitForTransactionReceipt({ hash, timeout });
}

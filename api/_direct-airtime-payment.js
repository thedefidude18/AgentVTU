import { fromDataSuffix, toDataSuffix } from "@celo/attribution-tags";
import {
  createPublicClient,
  decodeEventLog,
  decodeFunctionData,
  fallback,
  http,
  parseAbi,
} from "viem";
import { celo } from "viem/chains";
import { HttpError } from "./_shared.js";

const transferAbi = parseAbi([
  "function transfer(address to, uint256 amount) returns (bool)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);
const transferCalldataLength = 2 + 8 + 64 + 64;
let celoClient;

export function getDirectTransferCeloClient() {
  if (!celoClient) {
    celoClient = createPublicClient({
      chain: celo,
      transport: fallback([
        http("https://celo.drpc.org", { retryCount: 0, timeout: 10_000 }),
        http("https://forno.celo.org", { retryCount: 0, timeout: 10_000 }),
      ]),
    });
  }
  return celoClient;
}

export function isDistinctDirectPaymentRecipient(payTo, payerWallet) {
  const recipient = String(payTo || "").toLowerCase();
  const payer = String(payerWallet || "").toLowerCase();
  return Boolean(recipient && payer && recipient !== payer);
}

export function validateTaggedCngnTransfer(transaction, receipt, {
  walletAddress,
  payTo,
  tokenAddress,
  amount,
  attributionCode,
}) {
  const wallet = String(walletAddress || "").toLowerCase();
  const recipient = String(payTo || "").toLowerCase();
  const token = String(tokenAddress || "").toLowerCase();
  const input = String(transaction?.input || "").toLowerCase();
  if (!transaction || !receipt || receipt.status !== "success") return false;
  if (!wallet || wallet === recipient) return false;
  if (Number(transaction.chainId) !== 42220 || BigInt(transaction.value || 0n) !== 0n) return false;
  if (String(transaction.from || "").toLowerCase() !== wallet
      || String(transaction.to || "").toLowerCase() !== token) return false;
  if (!/^celo_[a-z0-9]{12}$/.test(attributionCode || "")) return false;

  const suffix = toDataSuffix(attributionCode).slice(2).toLowerCase();
  if (!input.endsWith(suffix)) return false;
  const calldata = input.slice(0, -suffix.length);
  if (calldata.length !== transferCalldataLength) return false;

  let decodedCall;
  let attribution;
  try {
    decodedCall = decodeFunctionData({ abi: transferAbi, data: calldata });
    attribution = fromDataSuffix(input);
  } catch {
    return false;
  }
  if (decodedCall.functionName !== "transfer"
      || String(decodedCall.args[0]).toLowerCase() !== recipient
      || BigInt(decodedCall.args[1]) !== BigInt(amount)
      || !attribution?.codes?.includes(attributionCode)) return false;

  return receipt.logs.some((log) => {
    if (String(log.address || "").toLowerCase() !== token) return false;
    try {
      const decodedLog = decodeEventLog({ abi: transferAbi, data: log.data, topics: log.topics });
      return decodedLog.eventName === "Transfer"
        && String(decodedLog.args.from).toLowerCase() === wallet
        && String(decodedLog.args.to).toLowerCase() === recipient
        && BigInt(decodedLog.args.value) === BigInt(amount);
    } catch {
      return false;
    }
  });
}

export async function getDirectCeloTransfer(hash, client = getDirectTransferCeloClient()) {
  let transaction;
  try {
    transaction = await client.getTransaction({ hash });
  } catch (error) {
    if (error?.name === "TransactionNotFoundError") return { transaction: null, receipt: null };
    throw new HttpError(503, "CELO_RPC_UNAVAILABLE", "Could not check the submitted Celo transaction. Check its status before retrying.");
  }

  let receipt;
  try {
    receipt = await client.getTransactionReceipt({ hash });
  } catch (error) {
    if (error?.name === "TransactionReceiptNotFoundError") return { transaction, receipt: null };
    throw new HttpError(503, "CELO_RPC_UNAVAILABLE", "Could not confirm the submitted Celo transaction. Check its status before retrying.");
  }
  let block;
  try {
    block = await client.getBlock({ blockNumber: receipt.blockNumber });
  } catch {
    throw new HttpError(503, "CELO_RPC_UNAVAILABLE", "Could not read the Celo block for this payment. Check its status before retrying.");
  }
  return { transaction, receipt, block };
}

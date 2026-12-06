import { fromDataSuffix, toDataSuffix } from "@celo/attribution-tags";

export function appendCeloAttribution(data, code) {
  if (!/^0x(?:[0-9a-f]{2})*$/i.test(data)) {
    throw new Error("Cannot tag malformed transaction calldata.");
  }
  if (!/^celo_[a-z0-9]{12}$/.test(code || "")) {
    throw new Error("Celo attribution is not configured with the assigned code. No transaction was sent.");
  }
  if (fromDataSuffix(data)) {
    throw new Error("Transaction calldata already has an attribution suffix; refusing to append a second tag.");
  }
  const suffix = toDataSuffix(code);
  return `${data}${suffix.slice(2)}`;
}

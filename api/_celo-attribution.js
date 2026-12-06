import { toDataSuffix } from "@celo/attribution-tags";
import { HttpError } from "./_shared.js";

export function getCeloAttributionCode() {
  const code = process.env.CELO_ATTRIBUTION_TAG || "";
  if (!/^celo_[a-z0-9]{12}$/.test(code)) {
    throw new HttpError(503, "CELO_ATTRIBUTION_NOT_CONFIGURED", "Set CELO_ATTRIBUTION_TAG to the exact code assigned to this hackathon entry.");
  }
  return code;
}

export function getCeloAttributionSuffix() {
  return toDataSuffix(getCeloAttributionCode());
}

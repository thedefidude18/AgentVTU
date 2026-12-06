export function getWalletApiHeaders(jsonBody = false) {
  return jsonBody ? { "Content-Type": "application/json" } : {};
}

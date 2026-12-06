import { getIdentityToken } from "@privy-io/react-auth";

export async function getPrivyApiHeaders(getAccessToken, jsonBody = false) {
  const [accessToken, identityToken] = await Promise.all([getAccessToken(), getIdentityToken()]);
  if (!accessToken || !identityToken) throw new Error("Your sign-in session expired. Sign in again.");
  return {
    Authorization: `Bearer ${accessToken}`,
    "X-Privy-Identity-Token": identityToken,
    ...(jsonBody ? { "Content-Type": "application/json" } : {}),
  };
}

export async function getPrivyApiHeaders(getAccessToken, identityToken, jsonBody = false) {
  const accessToken = await getAccessToken();
  if (!accessToken || !identityToken) throw new Error("Your sign-in session expired. Sign in again.");
  return {
    Authorization: `Bearer ${accessToken}`,
    "X-Privy-Identity-Token": identityToken,
    ...(jsonBody ? { "Content-Type": "application/json" } : {}),
  };
}

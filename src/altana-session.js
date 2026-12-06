import { publicKeyToAddress } from "viem/accounts";

const SECP256K1_PUBLIC_KEY = /^0x04[0-9a-f]{128}$/i;

export function createPublicSessionSigner(publicKey) {
  const normalizedPublicKey = String(publicKey || "").trim();
  if (!SECP256K1_PUBLIC_KEY.test(normalizedPublicKey)) {
    throw new Error("Enter the agent's uncompressed secp256k1 public key, not its private key.");
  }

  let address;
  try {
    address = publicKeyToAddress(normalizedPublicKey);
  } catch (error) {
    throw new Error("The agent public key is not a valid secp256k1 key.", { cause: error });
  }

  // Session grants need the public key only; the private-key signing operation stays external.
  return {
    type: "privateKey",
    address,
    publicKey: normalizedPublicKey,
    async signDigest() {
      throw new Error("The agent private key is held by its external runtime and cannot sign in this app.");
    },
  };
}

export function createSelfAgentSessionSigner(publicKey, agentAddress) {
  const signer = createPublicSessionSigner(publicKey);
  const expectedAddress = String(agentAddress || "").toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(expectedAddress) || signer.address.toLowerCase() !== expectedAddress) {
    throw new Error("The Altana session key must be the signing key for the currently verified Self Agent ID.");
  }
  return signer;
}

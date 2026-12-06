import { EthereumProvider } from "@walletconnect/ethereum-provider";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { toHex } from "viem";

const WalletAuthContext = createContext(null);
const CELO_CHAIN_ID = 42220;

async function fetchSession() {
  const response = await fetch("/api/auth", { credentials: "same-origin" });
  if (!response.ok) return null;
  return response.json();
}

export function WalletAuthProvider({ children }) {
  const projectId = import.meta.env.VITE_WALLETCONNECT_PROJECT_ID;
  const providerRef = useRef(null);
  const providerPromiseRef = useRef(null);
  const sessionClearRef = useRef(Promise.resolve());
  const [ready, setReady] = useState(false);
  const [walletAddress, setWalletAddress] = useState("");
  const [authenticatedAddress, setAuthenticatedAddress] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const initializeProvider = useCallback(async () => {
    if (!projectId) throw new Error("Set VITE_WALLETCONNECT_PROJECT_ID to enable WalletConnect.");
    if (providerRef.current) return providerRef.current;
    if (!providerPromiseRef.current) {
      providerPromiseRef.current = EthereumProvider.init({
        projectId,
        optionalChains: [CELO_CHAIN_ID],
        showQrModal: true,
        methods: ["eth_sendTransaction", "personal_sign", "eth_signTypedData_v4"],
        events: ["accountsChanged", "chainChanged", "disconnect"],
        rpcMap: { [CELO_CHAIN_ID]: "https://forno.celo.org" },
        metadata: {
          name: "AgentVTU",
          description: "Wallet sign-in and payments for AgentVTU",
          url: window.location.origin,
          icons: [`${window.location.origin}/favicon.ico`],
        },
      }).then((provider) => {
        providerRef.current = provider;
        provider.on("accountsChanged", (accounts) => {
          const nextAddress = Array.isArray(accounts) && accounts[0] ? accounts[0].toLowerCase() : "";
          setWalletAddress(nextAddress);
          setAuthenticatedAddress("");
          sessionClearRef.current = fetch("/api/auth", { method: "DELETE", credentials: "same-origin" });
        });
        provider.on("disconnect", () => {
          setWalletAddress("");
          setAuthenticatedAddress("");
          sessionClearRef.current = fetch("/api/auth", { method: "DELETE", credentials: "same-origin" });
        });
        return provider;
      }).catch((initError) => {
        providerPromiseRef.current = null;
        throw initError;
      });
    }
    return providerPromiseRef.current;
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    if (!projectId) {
      setReady(true);
      return undefined;
    }
    initializeProvider()
      .then(async (provider) => {
        const accounts = await provider.request({ method: "eth_accounts" });
        const address = Array.isArray(accounts) && accounts[0] ? accounts[0].toLowerCase() : "";
        if (!cancelled) setWalletAddress(address);
        if (address) {
          const session = await fetchSession();
          if (!cancelled && session?.address?.toLowerCase() === address) setAuthenticatedAddress(address);
        }
      })
      .catch((initError) => {
        if (!cancelled) setError(initError instanceof Error ? initError.message : String(initError));
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => { cancelled = true; };
  }, [initializeProvider, projectId]);

  const login = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const provider = await initializeProvider();
      let accounts = await provider.request({ method: "eth_accounts" });
      if (!Array.isArray(accounts) || !accounts[0]) {
        await provider.connect({ chains: [CELO_CHAIN_ID] });
        accounts = await provider.request({ method: "eth_accounts" });
      }
      const address = Array.isArray(accounts) && accounts[0] ? accounts[0].toLowerCase() : "";
      if (!address) throw new Error("WalletConnect did not return a connected account.");
      setWalletAddress(address);
      await sessionClearRef.current;

      const challengeResponse = await fetch("/api/auth", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "challenge", address }),
      });
      const challenge = await challengeResponse.json().catch(() => ({}));
      if (!challengeResponse.ok) throw new Error(challenge.error || "Could not start wallet sign-in.");
      const signature = await provider.request({
        method: "personal_sign",
        params: [toHex(challenge.message), address],
      });
      const verifyResponse = await fetch("/api/auth", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify", address, nonce: challenge.nonce, signature }),
      });
      const session = await verifyResponse.json().catch(() => ({}));
      if (!verifyResponse.ok) throw new Error(session.error || "Wallet sign-in failed.");
      setAuthenticatedAddress(session.address.toLowerCase());
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : String(loginError));
    } finally {
      setBusy(false);
    }
  }, [initializeProvider]);

  const logout = useCallback(async () => {
    setError("");
    try {
      await fetch("/api/auth", { method: "DELETE", credentials: "same-origin" });
      setAuthenticatedAddress("");
      const provider = providerRef.current;
      if (provider?.session) await provider.disconnect();
      setWalletAddress("");
    } catch (logoutError) {
      setError(logoutError instanceof Error ? logoutError.message : String(logoutError));
    }
  }, []);

  const wallet = useMemo(() => {
    if (!walletAddress || !providerRef.current) return null;
    const provider = providerRef.current;
    return {
      address: walletAddress,
      linked: true,
      async switchChain(chainId) {
        await provider.request({
          method: "wallet_switchEthereumChain",
          params: [{ chainId: `0x${Number(chainId).toString(16)}` }],
        });
      },
      async getEthereumProvider() {
        return provider;
      },
    };
  }, [walletAddress, ready]);

  const value = useMemo(() => ({
    ready,
    authenticated: Boolean(walletAddress && authenticatedAddress === walletAddress),
    login,
    logout,
    linkWallet: login,
    wallets: wallet ? [wallet] : [],
    walletsReady: ready,
    user: walletAddress ? { walletAddress } : null,
    error,
    busy,
    signTransaction: async (transaction) => {
      if (!providerRef.current || !walletAddress) throw new Error("Connect and sign in with WalletConnect first.");
      return providerRef.current.request({
        method: "eth_sendTransaction",
        params: [{
          from: walletAddress,
          to: transaction.to,
          data: transaction.data,
          value: `0x${BigInt(transaction.value || 0).toString(16)}`,
          gas: `0x${BigInt(transaction.gasLimit).toString(16)}`,
          gasPrice: `0x${BigInt(transaction.gasPrice).toString(16)}`,
          nonce: `0x${BigInt(transaction.nonce).toString(16)}`,
        }],
      });
    },
  }), [ready, walletAddress, authenticatedAddress, login, logout, wallet, error, busy]);

  return <WalletAuthContext.Provider value={value}>{children}</WalletAuthContext.Provider>;
}

export function useWalletAuth() {
  const value = useContext(WalletAuthContext);
  if (!value) throw new Error("useWalletAuth must be used inside WalletAuthProvider.");
  return value;
}

import { EthereumProvider } from "@walletconnect/ethereum-provider";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { toHex } from "viem";

const WalletAuthContext = createContext(null);
const CELO_CHAIN_ID = 42220;
const CELO_CHAIN_HEX = `0x${CELO_CHAIN_ID.toString(16)}`;
const CELO_RPC_URL = "https://celo.drpc.org";

async function findInjectedProvider() {
  if (typeof window === "undefined") return null;
  const announced = [];
  const onAnnounce = (event) => {
    const detail = event.detail;
    if (detail?.provider?.request) announced.push(detail.provider);
  };
  window.addEventListener("eip6963:announceProvider", onAnnounce);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  await new Promise((resolve) => window.setTimeout(resolve, 100));
  window.removeEventListener("eip6963:announceProvider", onAnnounce);

  const injected = window.ethereum;
  const providers = Array.isArray(injected?.providers)
    ? injected.providers
    : injected?.request
      ? [injected]
      : [];
  const candidates = [...providers, ...announced];
  const provider = candidates.find((candidate) => candidate.isMetaMask)
    || candidates[0]
    || null;
  return provider ? { provider } : null;
}

async function switchProviderChain(provider, chainId) {
  const chainHex = `0x${Number(chainId).toString(16)}`;
  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: chainHex }],
    });
  } catch (error) {
    if (Number(error?.code) !== 4902 || Number(chainId) !== CELO_CHAIN_ID) throw error;
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [{
        chainId: CELO_CHAIN_HEX,
        chainName: "Celo",
        nativeCurrency: { name: "CELO", symbol: "CELO", decimals: 18 },
        rpcUrls: [CELO_RPC_URL],
        blockExplorerUrls: ["https://celoscan.io"],
      }],
    });
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: CELO_CHAIN_HEX }],
    });
  }
}

async function fetchSession() {
  const response = await fetch("/api/auth", { credentials: "same-origin" });
  if (!response.ok) return null;
  return response.json();
}

export function WalletAuthProvider({ children }) {
  const projectId = import.meta.env.VITE_WALLETCONNECT_PROJECT_ID;
  const providerRef = useRef(null);
  const providerPromiseRef = useRef(null);
  const activeProviderRef = useRef(null);
  const activeProviderListenersRef = useRef(new WeakSet());
  const sessionClearRef = useRef(Promise.resolve());
  const [ready, setReady] = useState(false);
  const [walletAddress, setWalletAddress] = useState("");
  const [authenticatedAddress, setAuthenticatedAddress] = useState("");
  const [connectionType, setConnectionType] = useState("");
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
        rpcMap: { [CELO_CHAIN_ID]: "https://celo.drpc.org" },
        metadata: {
          name: "AgentVTU",
          description: "Wallet sign-in and payments for AgentVTU",
          url: window.location.origin,
          icons: [`${window.location.origin}/favicon.ico`],
        },
      }).then((provider) => {
        providerRef.current = provider;
        return provider;
      }).catch((initError) => {
        providerPromiseRef.current = null;
        throw initError;
      });
    }
    return providerPromiseRef.current;
  }, [projectId]);

  const activateProvider = useCallback((provider, type) => {
    activeProviderRef.current = provider;
    setConnectionType(type);
    if (activeProviderListenersRef.current.has(provider) || typeof provider.on !== "function") return;
    activeProviderListenersRef.current.add(provider);
    provider.on("accountsChanged", (accounts) => {
      if (activeProviderRef.current !== provider) return;
      const nextAddress = Array.isArray(accounts) && accounts[0] ? accounts[0].toLowerCase() : "";
      setWalletAddress(nextAddress);
      setAuthenticatedAddress("");
      sessionClearRef.current = fetch("/api/auth", { method: "DELETE", credentials: "same-origin" });
    });
    provider.on("disconnect", () => {
      if (activeProviderRef.current !== provider) return;
      activeProviderRef.current = null;
      setWalletAddress("");
      setAuthenticatedAddress("");
      setConnectionType("");
      sessionClearRef.current = fetch("/api/auth", { method: "DELETE", credentials: "same-origin" });
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const injected = await findInjectedProvider();
        if (injected) {
          const accounts = await injected.provider.request({ method: "eth_accounts" });
          const address = Array.isArray(accounts) && accounts[0] ? accounts[0].toLowerCase() : "";
          if (!cancelled && address) {
            activateProvider(injected.provider, "browser");
            setWalletAddress(address);
            const session = await fetchSession();
            if (!cancelled && session?.address?.toLowerCase() === address) setAuthenticatedAddress(address);
            return;
          }
        }
        if (!projectId) return;
        const provider = await initializeProvider();
        if (!provider.session) return;
        const accounts = await provider.request({ method: "eth_accounts" });
        const address = Array.isArray(accounts) && accounts[0] ? accounts[0].toLowerCase() : "";
        if (!cancelled && address) {
          activateProvider(provider, "walletconnect");
          setWalletAddress(address);
          const session = await fetchSession();
          if (!cancelled && session?.address?.toLowerCase() === address) setAuthenticatedAddress(address);
        }
      } catch (initError) {
        if (!cancelled) setError(initError instanceof Error ? initError.message : String(initError));
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => { cancelled = true; };
  }, [activateProvider, initializeProvider, projectId]);

  const login = useCallback(async ({ forceWalletConnect = false } = {}) => {
    setBusy(true);
    setError("");
    try {
      const injected = forceWalletConnect ? null : await findInjectedProvider();
      let provider;
      let type;
      let accounts;
      if (injected) {
        provider = injected.provider;
        type = "browser";
        accounts = await provider.request({ method: "eth_requestAccounts" });
      } else {
        provider = await initializeProvider();
        type = "walletconnect";
        if (!provider.session) await provider.connect({ chains: [CELO_CHAIN_ID] });
        accounts = await provider.request({ method: "eth_accounts" });
      }
      const address = Array.isArray(accounts) && accounts[0] ? accounts[0].toLowerCase() : "";
      if (!address) throw new Error("The selected wallet did not return a connected account.");
      activateProvider(provider, type);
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
  }, [activateProvider, initializeProvider]);

  const loginWithWalletConnect = useCallback(
    () => login({ forceWalletConnect: true }),
    [login],
  );

  const logout = useCallback(async () => {
    setError("");
    try {
      await fetch("/api/auth", { method: "DELETE", credentials: "same-origin" });
      setAuthenticatedAddress("");
      const provider = activeProviderRef.current;
      if (connectionType === "walletconnect" && provider?.session) await provider.disconnect();
      activeProviderRef.current = null;
      setConnectionType("");
      setWalletAddress("");
    } catch (logoutError) {
      setError(logoutError instanceof Error ? logoutError.message : String(logoutError));
    }
  }, [connectionType]);

  const wallet = useMemo(() => {
    if (!walletAddress || !activeProviderRef.current) return null;
    const provider = activeProviderRef.current;
    return {
      address: walletAddress,
      linked: true,
      async switchChain(chainId) {
        await switchProviderChain(provider, chainId);
      },
      async getEthereumProvider() {
        return provider;
      },
    };
  }, [walletAddress, ready, connectionType]);

  const value = useMemo(() => ({
    ready,
    connectionType,
    authenticated: Boolean(walletAddress && authenticatedAddress === walletAddress),
    login,
    loginWithWalletConnect,
    logout,
    linkWallet: login,
    wallets: wallet ? [wallet] : [],
    walletsReady: ready,
    user: walletAddress ? { walletAddress } : null,
    error,
    busy,
    signTransaction: async (transaction) => {
      if (!activeProviderRef.current || !walletAddress) throw new Error("Connect and sign in with a wallet first.");
      return activeProviderRef.current.request({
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
  }), [ready, connectionType, walletAddress, authenticatedAddress, login, loginWithWalletConnect, logout, wallet, error, busy]);

  return <WalletAuthContext.Provider value={value}>{children}</WalletAuthContext.Provider>;
}

export function useWalletAuth() {
  const value = useContext(WalletAuthContext);
  if (!value) throw new Error("useWalletAuth must be used inside WalletAuthProvider.");
  return value;
}

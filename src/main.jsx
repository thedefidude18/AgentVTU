import React from "react";
import { createRoot } from "react-dom/client";
import { PrivyProvider } from "@privy-io/react-auth";
import { celo } from "viem/chains";
import App from "./App.jsx";
import "./styles.css";

const appId = import.meta.env.VITE_PRIVY_APP_ID;

function PrivyUnavailable() {
  return <main className="setup-screen"><section><strong>AgentVTU setup required</strong><p>Set VITE_PRIVY_APP_ID to enable secure wallet sign-in.</p></section></main>;
}

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    {appId ? (
      <PrivyProvider
        appId={appId}
        config={{
          defaultChain: celo,
          supportedChains: [celo],
          embeddedWallets: { ethereum: { createOnLogin: "users-without-wallets" } },
          appearance: { theme: "light", accentColor: "#bce86c", walletChainType: "ethereum-only" },
        }}
      >
        <App />
      </PrivyProvider>
    ) : <PrivyUnavailable />}
  </React.StrictMode>,
);

import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import { WalletAuthProvider } from "./wallet-auth.jsx";
import "./styles.css";

const walletConnectProjectId = import.meta.env.VITE_WALLETCONNECT_PROJECT_ID;

function WalletConnectUnavailable() {
  return <main className="setup-screen"><section><strong>AgentVTU setup required</strong><p>Set VITE_WALLETCONNECT_PROJECT_ID to enable WalletConnect sign-in.</p></section></main>;
}

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    {walletConnectProjectId ? (
      <WalletAuthProvider>
        <App />
      </WalletAuthProvider>
    ) : <WalletConnectUnavailable />}
  </React.StrictMode>,
);

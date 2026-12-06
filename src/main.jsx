import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import { WalletAuthProvider } from "./wallet-auth.jsx";
import "./styles.css";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <WalletAuthProvider>
      <App />
    </WalletAuthProvider>
  </React.StrictMode>,
);

import { useEffect, useMemo, useRef, useState } from "react";
import { encodeFunctionData, parseAbi } from "viem";
import {
  CELO_ERC8004_IDENTITY_REGISTRY,
  encodeErc8004RegisterTransaction,
  getErc8004AgentId,
} from "../api/_erc8004.js";
import { prepareCeloTransaction, waitForCeloTransactionReceipt } from "./celo-transaction.js";
import AgentChat from "./AgentChat.jsx";
import AgentVaultPanel from "./AgentVaultPanel.jsx";
import AltanaWalletPanel from "./AltanaWalletPanel.jsx";
import SelfIdBadge from "./SelfIdBadge.jsx";
import { appendCeloAttribution } from "./celo-attribution.js";
import TextileCorridorPanel from "./TextileCorridorPanel.jsx";
import AirtimeExchangePanel from "./AirtimeExchangePanel.jsx";
import { fetchCeloWalletBalances } from "./wallet-balances.js";
import { getWalletApiHeaders } from "./wallet-api.js";
import { useWalletAuth } from "./wallet-auth.jsx";

const CAP = 5000;
const CNGN_TRANSFER_ABI = parseAbi(["function transfer(address to, uint256 amount) returns (bool)"]);
const TOKENS = ["cNGN", "USDC", "USDT"];
const NETWORKS = [
  { name: "MTN", color: "#ffc900", letter: "M", image: "/assets/brands/mtn.jpg" },
  { name: "Airtel", color: "#e5232b", letter: "A", image: "/assets/brands/airtel.png" },
  { name: "Glo", color: "#00a651", letter: "G", image: "/assets/brands/glo.jpg" },
  { name: "9mobile", color: "#006b3f", letter: "9", image: "/assets/brands/9mobile.png" },
];
const AMOUNTS = [100, 200, 500, 1000, 2000];
const MOBILE_AIRTIME_AMOUNTS = [50, 100, 200, 500, 1000, 2000];
const CONFETTI_COLORS = ["#bce86c", "#236b4c", "#f0bb55", "#75c7e7", "#df8cab"];
const PLANS = [
  { label: "500 MB", amount: 150 },
  { label: "1 GB", amount: 300 },
  { label: "2 GB", amount: 550 },
  { label: "5 GB", amount: 1300 },
  { label: "10 GB", amount: 2500 },
];
const MOBILE_SERVICE_PROVIDERS = {
  electricity: [
    { value: "AEDC", label: "AEDC", detail: "Abuja Electricity Distribution" },
    { value: "EKEDC", label: "Eko Electric", detail: "Eko Electricity Distribution" },
    { value: "IKEDC", label: "Ikeja Electric", detail: "Ikeja Electricity Distribution" },
    { value: "IBEDC", label: "IBEDC", detail: "Ibadan Electricity Distribution" },
  ],
  betting: [
    { value: "Bet9ja", label: "Bet9ja", detail: "Betting wallet" },
    { value: "SportyBet", label: "SportyBet", detail: "Betting wallet" },
    { value: "BetKing", label: "BetKing", detail: "Betting wallet" },
    { value: "1xBet", label: "1xBet", detail: "Betting wallet" },
  ],
  cable: [
    { value: "DStv", label: "DStv", detail: "TV subscription" },
    { value: "GOtv", label: "GOtv", detail: "TV subscription" },
    { value: "StarTimes", label: "StarTimes", detail: "TV subscription" },
  ],
  internet: [
    { value: "Smile", label: "Smile", detail: "Internet subscription" },
    { value: "Spectranet", label: "Spectranet", detail: "Internet subscription" },
    { value: "FibreOne", label: "FibreOne", detail: "Internet subscription" },
  ],
};
const MOBILE_SERVICE_CONFIG = {
  airtime: { label: "Airtime", icon: "phone", providerLabel: "Mobile network", accountLabel: "Recipient number", accountPlaceholder: "0803 123 4567", accountType: "tel", amountTitle: "Top up", amountHint: "₦50 – ₦5,000", amounts: MOBILE_AIRTIME_AMOUNTS },
  data: { label: "Data", icon: "activity", providerLabel: "Mobile network", accountLabel: "Phone number", accountPlaceholder: "0803 123 4567", accountType: "tel", amountTitle: "Choose a bundle", amountHint: "Data plans", plans: PLANS },
  electricity: { label: "Electricity", icon: "zap", providerLabel: "Electricity provider", accountLabel: "Meter number", accountPlaceholder: "Enter meter number", accountType: "text", amountTitle: "Bill amount", amountHint: "Choose an amount", amounts: [500, 1000, 2000, 5000, 10000, 20000] },
  betting: { label: "Betting", icon: "coin", providerLabel: "Betting platform", accountLabel: "Account ID", accountPlaceholder: "Enter account ID", accountType: "text", amountTitle: "Fund wallet", amountHint: "Choose an amount", amounts: [500, 1000, 2000, 5000, 10000, 20000] },
  cable: { label: "Cable TV", icon: "grid", providerLabel: "TV provider", accountLabel: "Smartcard number", accountPlaceholder: "Enter smartcard number", accountType: "text", amountTitle: "Choose a package", amountHint: "Package details coming soon", plans: ["Compact", "Family", "Premium"].map((label) => ({ label, detail: "Package preview" })) },
  internet: { label: "Internet", icon: "activity", providerLabel: "Internet provider", accountLabel: "Account number", accountPlaceholder: "Enter account number", accountType: "text", amountTitle: "Choose a package", amountHint: "Package details coming soon", plans: ["Daily", "Weekly", "Monthly"].map((label) => ({ label, detail: "Package preview" })) },
};

const NAV = [
  { id: "overview", label: "Overview", icon: "grid" },
  { id: "recharge", label: "Buy airtime", icon: "phone" },
  { id: "exchange", label: "Airtime exchange", icon: "send" },
  { id: "wallet", label: "Wallet", icon: "wallet" },
  { id: "activity", label: "Activity", icon: "activity" },
  { id: "chat", label: "Agent chat", icon: "chat" },
  { id: "profile", label: "Profile", icon: "user" },
  { id: "settings", label: "Settings", icon: "settings" },
];
const MOBILE_NAV_IDS = ["overview", "recharge", "exchange", "wallet", "profile"];
const ACTIVE_SELF_REGISTRATION_STAGES = ["qr-ready", "pending", "waiting", "processing", "qr_scanned"];
const SELF_REGISTRATION_NETWORK_LABELS = {
  mainnet: "Celo Mainnet",
  testnet: "Celo Sepolia test mode",
};

const ICONS = {
  grid: <><rect x="3" y="3" width="7" height="7" rx="2" /><rect x="14" y="3" width="7" height="7" rx="2" /><rect x="3" y="14" width="7" height="7" rx="2" /><rect x="14" y="14" width="7" height="7" rx="2" /></>,
  phone: <><rect x="6" y="2.5" width="12" height="19" rx="2.5" /><path d="M10 18.5h4" /></>,
  wallet: <><path d="M4 6.5h15a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2h13" /><path d="M16 13h5" /><circle cx="16" cy="13" r=".5" /></>,
  activity: <><path d="M3 12h4l3-8 4 16 3-8h4" /></>,
  arrow: <><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></>,
  chevron: <path d="m9 18 6-6-6-6" />,
  shield: <><path d="M12 3 20 6v5c0 5-3.4 8.4-8 10-4.6-1.6-8-5-8-10V6z" /><path d="m9 12 2 2 4-4" /></>,
  zap: <path d="m13 2-9 12h7l-1 8 10-13h-7z" />,
  spark: <><path d="m12 3 1.6 5.4L19 10l-5.4 1.6L12 17l-1.6-5.4L5 10l5.4-1.6z" /><path d="m19 16 .8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.5 2" /></>,
  check: <path d="m5 12 4 4L19 6" />,
  coin: <><circle cx="12" cy="12" r="9" /><path d="M15.5 8.5c-.8-.8-1.8-1.2-3.2-1.2-1.6 0-2.8.8-2.8 2s1 1.7 2.8 2.1 2.8.9 2.8 2.2-1.2 2.2-3 2.2c-1.4 0-2.6-.5-3.5-1.5M12 5.5v13" /></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></>,
  menu: <><path d="M4 6h16M4 12h16M4 18h16" /></>,
  close: <><path d="m6 6 12 12M18 6 6 18" /></>,
  back: <><path d="m15 18-6-6 6-6" /><path d="M20 12H9" /></>,
  plus: <><path d="M12 5v14M5 12h14" /></>,
  down: <><path d="m6 9 6 6 6-6" /></>,
  send: <><path d="m21 3-7.5 18-3.5-7-7-3.5z" /><path d="M21 3 10 14" /></>,
  chat: <><path d="M4 5h16v12H9l-5 4z" /><path d="M8 10h8M8 13h5" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1 1.1 1.9-1.7 2.9-2.2-.6a7.7 7.7 0 0 1-1.7 1l-.5 2.2h-3.4l-.5-2.2a7.7 7.7 0 0 1-1.7-1l-2.2.6-1.7-2.9 1.1-1.9a7.8 7.8 0 0 1 0-2l-1.1-1.9 1.7-2.9 2.2.6a7.7 7.7 0 0 1 1.7-1l.5-2.2h3.4l.5 2.2a7.7 7.7 0 0 1 1.7 1l2.2-.6 1.7 2.9-1.1 1.9a7.8 7.8 0 0 1 0 2Z" transform="translate(0 -1) scale(.9) translate(1.3 1.3)" /></>,
  more: <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>,
  bell: <><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></>,
  motion: <><path d="M3 12h4l3-8 4 16 3-8h4" /></>,
  eye: <><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" /><circle cx="12" cy="12" r="2.5" /></>,
};

const money = (value) =>
  new Intl.NumberFormat("en-NG", { maximumFractionDigits: 0 }).format(value);
const tokenAmount = (value, token) =>
  token === "cNGN"
    ? money(value)
    : value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const readPreference = (key, fallback) => {
  try { return window.localStorage.getItem(key) ?? fallback; } catch { return fallback; }
};

function Icon({ name, size = 18, className = "" }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {ICONS[name] || ICONS.spark}
    </svg>
  );
}

function TokenMark({ token, small = false }) {
  const className = "token-mark token-" + token.toLowerCase() + (small ? " token-mark-small" : "");
  return <span aria-hidden="true" className={className}>{token === "cNGN" ? <img src="/assets/brands/cngn.png" alt="" /> : token === "USDC" ? "$" : token === "USDT" ? "₮" : "C"}</span>;
}

function AirtimeDropdown({ label, value, options, onChange, className }) {
  const dropdownRef = useRef(null);
  const selected = options.find((option) => option.value === value) || options[0];

  useEffect(() => {
    const closeOnOutsideClick = (event) => {
      if (dropdownRef.current?.open && !dropdownRef.current.contains(event.target)) {
        dropdownRef.current.open = false;
      }
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape" && dropdownRef.current?.open) {
        dropdownRef.current.open = false;
        dropdownRef.current.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  return (
    <details className={"airtime-dropdown " + className} ref={dropdownRef}>
      <summary className="airtime-dropdown-trigger" aria-label={`${label}: ${selected.label}`}>
        <span className="airtime-dropdown-icon">{selected.icon}</span>
        <span className="airtime-dropdown-label">{selected.label}</span>
        <Icon name="down" size={14} />
      </summary>
      <div className="airtime-dropdown-menu" role="listbox" aria-label={label}>
        {options.map((option) => (
          <button
            type="button"
            role="option"
            aria-selected={option.value === value}
            className={"airtime-dropdown-option" + (option.value === value ? " selected" : "")}
            key={option.value}
            onClick={() => {
              onChange(option.value);
              if (dropdownRef.current) dropdownRef.current.open = false;
            }}
          >
            <span className="airtime-dropdown-icon">{option.icon}</span>
            <span className="airtime-dropdown-option-copy"><strong>{option.label}</strong>{option.detail && <small>{option.detail}</small>}</span>
            {option.value === value && <Icon name="check" size={16} />}
          </button>
        ))}
      </div>
    </details>
  );
}

function NetworkMark({ item, className = "network-logo" }) {
  return <span aria-hidden="true" className={className} style={{ "--network-color": item.color }}><img src={item.image} alt="" /></span>;
}

function App() {
  const { ready: authReady, authenticated, connectionType, login, loginWithWalletConnect, logout, linkWallet, wallets, walletsReady, signTransaction, user, error: walletAuthError, busy: authBusy } = useWalletAuth();
  const [activeNav, setActiveNav] = useState("overview");
  const [service, setService] = useState("airtime");
  const [mobileServiceType, setMobileServiceType] = useState("airtime");
  const [mobileProvider, setMobileProvider] = useState("AEDC");
  const [mobileAccount, setMobileAccount] = useState("");
  const [phone, setPhone] = useState("08031234567");
  const [network, setNetwork] = useState("MTN");
  const [amount, setAmount] = useState(500);
  const [plan, setPlan] = useState(1);
  const [asset, setAsset] = useState("cNGN");
  const [spent, setSpent] = useState(0);
  const [hideBalance, setHideBalance] = useState(false);
  const [walletBalanceState, setWalletBalanceState] = useState({ status: "idle", balances: {}, error: "" });
  const [walletBalanceRefresh, setWalletBalanceRefresh] = useState(0);
  const [command, setCommand] = useState("");
  const [commandNote, setCommandNote] = useState("");
  const [formError, setFormError] = useState("");
  const [receipt, setReceipt] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [agentRequests, setAgentRequests] = useState([]);
  const [agentRequestsLoading, setAgentRequestsLoading] = useState(false);
  const [agentRequestsError, setAgentRequestsError] = useState("");
  const [agentRequestBusy, setAgentRequestBusy] = useState("");
  const [verifiedAgents, setVerifiedAgents] = useState([]);
  const [airtimeVerifiedAgents, setAirtimeVerifiedAgents] = useState([]);
  const [selfAvailable, setSelfAvailable] = useState(true);
  const [testnetSelfAvailable, setTestnetSelfAvailable] = useState(true);
  const [accountIssue, setAccountIssue] = useState("");
  const [toasts, setToasts] = useState([]);
  const [notificationFeed, setNotificationFeed] = useState([]);
  const [notificationUnreadCount, setNotificationUnreadCount] = useState(0);
  const [notificationError, setNotificationError] = useState("");
  const [notificationPanelOpen, setNotificationPanelOpen] = useState(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState(() => readPreference("agentvtu.notifications", "on") !== "off");
  const [reducedMotion, setReducedMotion] = useState(() => readPreference("agentvtu.reducedMotion", "off") === "on");
  const [profileName, setProfileName] = useState(() => readPreference("agentvtu.profileName", "Agent owner"));
  const [profileDraft, setProfileDraft] = useState(() => readPreference("agentvtu.profileName", "Agent owner"));
  const [referralSummary, setReferralSummary] = useState(null);
  const [referralCodeDraft, setReferralCodeDraft] = useState("");
  const [referralError, setReferralError] = useState("");
  const [referralBusy, setReferralBusy] = useState(false);
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountRefreshKey, setAccountRefreshKey] = useState(0);
  const [agentRegistrations, setAgentRegistrations] = useState([]);
  const [selfRegistrationModalId, setSelfRegistrationModalId] = useState("");
  const [registrationBusy, setRegistrationBusy] = useState(false);
  const [erc8004Endpoint, setErc8004Endpoint] = useState(import.meta.env.VITE_AGENT_PUBLIC_URL || "");
  const [erc8004Busy, setErc8004Busy] = useState(false);
  const [erc8004Receipt, setErc8004Receipt] = useState(null);
  const [airtimeConfirmOpen, setAirtimeConfirmOpen] = useState(false);
  const [celebrationKey, setCelebrationKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const toastSequence = useRef(0);
  const toastTimers = useRef(new Map());
  const celebrationTimer = useRef(null);
  const shownSelfRegistrationId = useRef("");
  const connectedWallet = wallets.find((item) => item.linked) || wallets[0] || null;
  const activeSelfRegistration = agentRegistrations.find((registration) =>
    ACTIVE_SELF_REGISTRATION_STAGES.includes(registration.stage)
      && (registration.scanUrl || registration.deepLink),
  ) || null;
  const selfRegistrationModal = agentRegistrations.find((registration) =>
    registration.id === selfRegistrationModalId,
  ) || null;
  const payerAgent = verifiedAgents.find((item) =>
    item.walletAddress?.toLowerCase() === connectedWallet?.address?.toLowerCase()
      && item.isVerified === true
      && item.isProofFresh === true
      && item.hasHumanProof === true,
  ) || null;
  const airtimePayerAgent = payerAgent || airtimeVerifiedAgents.find((item) =>
    item.walletAddress?.toLowerCase() === connectedWallet?.address?.toLowerCase()
      && item.network === "testnet"
      && item.isVerified === true
      && item.isProofFresh === true
      && item.hasHumanProof === true,
  ) || null;
  const activeNetwork = NETWORKS.find((item) => item.name === network) || NETWORKS[0];
  const mobileService = MOBILE_SERVICE_CONFIG[mobileServiceType] || MOBILE_SERVICE_CONFIG.airtime;
  const mobileProviderOptions = mobileServiceType === "airtime" || mobileServiceType === "data"
    ? NETWORKS.map((item) => ({
      value: item.name,
      label: item.name,
      detail: mobileServiceType === "airtime" ? "Airtime service" : "Layout preview only",
      icon: <NetworkMark item={item} />,
    }))
    : (MOBILE_SERVICE_PROVIDERS[mobileServiceType] || []).map((item) => ({
      ...item,
      icon: <span className="service-provider-mark">{item.label.slice(0, 1)}</span>,
    }));
  const mobileProviderValue = mobileServiceType === "airtime" || mobileServiceType === "data" ? network : mobileProvider;
  const orderAmount = service === "data" ? PLANS[plan].amount : Number(amount) || 0;
  const mobileAirtimeAmount = Number(amount) || 0;
  const progress = Math.min(100, (spent / CAP) * 100);
  const chatContext = {
    displayName: profileName === "Agent owner" ? "" : profileName,
    wallet: {
      connected: Boolean(connectedWallet),
      balanceStatus: walletBalanceState.status,
      balances: walletBalanceState.status === "ready"
        ? Object.fromEntries(Object.entries(walletBalanceState.balances)
          .filter(([, balance]) => typeof balance?.amount === "string")
          .map(([symbol, balance]) => [symbol, balance.amount]))
        : {},
    },
    self: { currentHumanProof: Boolean(airtimePayerAgent), verificationNetwork: airtimePayerAgent?.network || null },
    spending: { todayNgn: accountLoading || accountIssue ? null : spent },
    recentOrders: transactions.slice(0, 5).map((transaction) => ({
      amountNgn: Number(transaction.amount),
      network: transaction.network,
      status: String(transaction.status || "").toLowerCase(),
    })),
  };
  const walletBalance = walletBalanceState.balances.CELO;
  const walletBalanceErrors = Object.values(walletBalanceState.balances).filter((balance) => balance.error);
  const walletValueText = hideBalance
    ? "••••••"
    : !connectedWallet
      ? "Connect wallet"
      : walletBalance?.amount !== null && walletBalance?.amount !== undefined
        ? `${walletBalance.amount} CELO`
        : walletBalanceState.status === "loading" || walletBalanceState.status === "idle"
          ? "Loading…"
          : "Unavailable";

  const dismissToast = (id) => {
    const timer = toastTimers.current.get(id);
    if (timer) window.clearTimeout(timer);
    toastTimers.current.delete(id);
    setToasts((current) => current.filter((toastItem) => toastItem.id !== id));
  };

  const notify = (message, tone = "success", force = false) => {
    if (!notificationsEnabled && !force) return;
    const id = ++toastSequence.current;
    setToasts((current) => [...current.slice(-2), { id, message, tone }]);
    const timer = window.setTimeout(() => dismissToast(id), 3600);
    toastTimers.current.set(id, timer);
  };

  const celebrateDelivery = () => {
    setCelebrationKey((key) => key + 1);
    if (celebrationTimer.current) window.clearTimeout(celebrationTimer.current);
    celebrationTimer.current = window.setTimeout(() => setCelebrationKey(0), 2400);
  };

  useEffect(() => () => {
    toastTimers.current.forEach((timer) => window.clearTimeout(timer));
    toastTimers.current.clear();
    if (celebrationTimer.current) window.clearTimeout(celebrationTimer.current);
  }, []);

  useEffect(() => {
    if (!connectedWallet?.address) {
      setWalletBalanceState({ status: "idle", balances: {}, error: "" });
      return;
    }

    const controller = new AbortController();
    setWalletBalanceState({ status: "loading", balances: {}, error: "" });
    fetchCeloWalletBalances(connectedWallet.address, { signal: controller.signal })
      .then((balances) => {
        if (controller.signal.aborted) return;
        const nativeBalance = balances.CELO;
        setWalletBalanceState({
          status: nativeBalance?.amount !== null ? "ready" : "error",
          balances,
          error: nativeBalance?.error || "",
        });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setWalletBalanceState({
          status: "error",
          balances: {},
          error: error instanceof Error ? error.message : String(error),
        });
      });

    return () => controller.abort();
  }, [connectedWallet?.address, walletBalanceRefresh]);

  useEffect(() => {
    if (walletAuthError) {
      setAccountIssue(walletAuthError);
      notify(walletAuthError, "error");
    }
  }, [walletAuthError]);

  useEffect(() => {
    if (!authReady || !authenticated || !walletsReady) {
      setVerifiedAgents([]);
      setAirtimeVerifiedAgents([]);
      setAgentRegistrations([]);
      setSpent(0);
      setTransactions([]);
      setAccountIssue("");
      setSelfAvailable(true);
      setTestnetSelfAvailable(true);
      setAgentRequests([]);
      setAccountLoading(false);
      return;
    }
    let cancelled = false;
    setAccountLoading(true);
    (async () => {
      try {
        const response = await fetch("/api/account", {
          headers: getWalletApiHeaders(),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || "Could not load linked account details.");
        if (!cancelled) {
          setVerifiedAgents(payload.agents || []);
          setAirtimeVerifiedAgents(payload.airtimeAgents || payload.agents || []);
          setAgentRegistrations(payload.registrations || []);
          setSelfAvailable(payload.selfAvailable !== false);
          setTestnetSelfAvailable(payload.testnetSelfAvailable !== false);
          setAccountIssue("");
          setSpent(Number(payload.spentTodayNgn || 0));
          setTransactions((payload.recentOrders || []).map((item) => ({
            id: item.id,
            amount: Number(item.amount || 0),
            service: item.service || "airtime",
            phone: item.phone,
            network: item.network,
            hash: item.hash || "",
            providerReference: item.providerReference || "",
            status: item.status,
            time: new Date(item.createdAt),
            source: "USER ORDER",
          })));
        }
      } catch (error) {
        if (!cancelled) {
          setVerifiedAgents([]);
          setAirtimeVerifiedAgents([]);
          setSelfAvailable(false);
          setTestnetSelfAvailable(false);
          setAccountIssue(error?.message || "Could not load account data.");
        }
      } finally {
        if (!cancelled) setAccountLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [authReady, authenticated, walletsReady, accountRefreshKey]);

  useEffect(() => {
    if (!activeSelfRegistration || shownSelfRegistrationId.current === activeSelfRegistration.id) return;
    shownSelfRegistrationId.current = activeSelfRegistration.id;
    setSelfRegistrationModalId(activeSelfRegistration.id);
  }, [activeSelfRegistration]);

  useEffect(() => {
    if (!selfRegistrationModalId) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setSelfRegistrationModalId("");
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [selfRegistrationModalId]);

  useEffect(() => {
    if (!authReady || !authenticated || !connectedWallet || !payerAgent) {
      setAgentRequests([]);
      setAgentRequestsError("");
      setAgentRequestsLoading(false);
      return;
    }
    let cancelled = false;
    setAgentRequestsLoading(true);
    (async () => {
      try {
        const headers = getWalletApiHeaders();
        const query = new URLSearchParams({
          inbox: "1",
          walletAddress: connectedWallet.address,
          payerAgentId: payerAgent.agentId,
        });
        const response = await fetch(`/api/agent-requests?${query}`, { headers });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || "Could not load agent recharge requests.");
        if (!cancelled) {
          setAgentRequests(payload.requests || []);
          setAgentRequestsError("");
        }
      } catch (error) {
        if (!cancelled) setAgentRequestsError(error?.message || "Could not load agent recharge requests.");
      } finally {
        if (!cancelled) setAgentRequestsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [authReady, authenticated, connectedWallet?.address, payerAgent?.agentId]);

  const acceptAgentRequest = async (request) => {
    if (!connectedWallet || !payerAgent || agentRequestBusy) return;
    setAgentRequestBusy(request.id);
    setAgentRequestsError("");
    try {
      const headers = getWalletApiHeaders(true);
      const query = new URLSearchParams({ action: "accept", requestId: request.id });
      const response = await fetch(`/api/agent-requests?${query}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ walletAddress: connectedWallet.address, payerAgentId: payerAgent.agentId }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Could not accept this agent request.");
      setAgentRequests((current) => current.map((item) => item.id === request.id ? payload.request : item));
    } catch (error) {
      setAgentRequestsError(error?.message || "Could not accept this agent request.");
    } finally {
      setAgentRequestBusy("");
    }
  };

  useEffect(() => {
    const url = new URL(window.location.href);
    const referralCode = url.searchParams.get("ref");
    if (!referralCode) return;
    try {
      window.localStorage.setItem("agentvtu.pendingReferral", referralCode);
      url.searchParams.delete("ref");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    } catch (error) {
      setReferralError(error?.message || "Could not save the referral link. Try entering the referral code in your profile.");
    }
  }, []);

  useEffect(() => {
    if (!authReady || !authenticated) {
      setNotificationFeed([]);
      setNotificationUnreadCount(0);
      setNotificationError("");
      setReferralSummary(null);
      setReferralError("");
      return;
    }
    let cancelled = false;
    let refreshing = false;
    const refreshAccountLayers = async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        const headers = getWalletApiHeaders();
        const [notificationResponse, referralResponse] = await Promise.all([
          fetch("/api/notifications", { headers }),
          fetch("/api/referrals", { headers }),
        ]);
        const [notificationPayload, referralPayload] = await Promise.all([
          notificationResponse.json().catch(() => ({})),
          referralResponse.json().catch(() => ({})),
        ]);
        if (cancelled) return;
        if (!notificationResponse.ok) {
          setNotificationError(notificationPayload.error || "Could not load your notifications.");
        } else {
          setNotificationError("");
          setNotificationFeed(notificationPayload.notifications || []);
          setNotificationUnreadCount(Number(notificationPayload.unreadCount || 0));
        }
        if (!referralResponse.ok) {
          setReferralError(referralPayload.error || "Could not load your referral details.");
        } else {
          setReferralError("");
          setReferralSummary(referralPayload);
        }
      } catch (error) {
        if (!cancelled) {
          setNotificationError(error?.message || "Could not load your notifications.");
          setReferralError(error?.message || "Could not load your referral details.");
        }
      } finally {
        refreshing = false;
      }
    };
    refreshAccountLayers();
    const timer = window.setInterval(refreshAccountLayers, 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [authReady, authenticated]);

  useEffect(() => {
    if (!authReady || !authenticated) return undefined;
    const pendingCode = readPreference("agentvtu.pendingReferral", "");
    if (!pendingCode) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const headers = getWalletApiHeaders(true);
        const response = await fetch("/api/referrals", {
          method: "POST",
          headers,
          body: JSON.stringify({ code: pendingCode, source: "link" }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
          if (["INVALID_REFERRAL_CODE", "REFERRAL_CODE_NOT_FOUND", "SELF_REFERRAL"].includes(payload.code)) {
            window.localStorage.removeItem("agentvtu.pendingReferral");
          }
          throw new Error(payload.error || "Could not apply the referral code.");
        }
        window.localStorage.removeItem("agentvtu.pendingReferral");
        if (cancelled) return;
        setReferralSummary(payload);
        setReferralError("");
        notify(payload.claimed ? "Referral code applied to your account." : "Your account already has referral attribution.", "info");
      } catch (error) {
        if (!cancelled) setReferralError(error?.message || "Could not apply the referral code.");
      }
    })();
    return () => { cancelled = true; };
  }, [authReady, authenticated]);

  const refreshAgentRegistration = async (registrationId) => {
    if (!registrationId) return null;
    const headers = getWalletApiHeaders(true);
    const response = await fetch("/api/agent-registration", {
      method: "POST",
      headers,
      body: JSON.stringify({ action: "status", id: registrationId }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Could not check agent registration.");
    setAgentRegistrations((current) => [
      payload.registration,
      ...current.filter((item) => item.id !== payload.registration.id),
    ]);
    setAccountRefreshKey((current) => current + 1);
    return payload.registration;
  };

  const startAgentRegistration = async (network = "mainnet") => {
    if (!connectedWallet) {
      notify("Connect a linked wallet before registering an agent.", "warning");
      return;
    }
    setRegistrationBusy(true);
    try {
      const headers = getWalletApiHeaders(true);
      const response = await fetch("/api/agent-registration", {
        method: "POST",
        headers,
        body: JSON.stringify({ walletAddress: connectedWallet.address, network }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Could not start agent registration.");
      setAgentRegistrations((current) => [payload.registration, ...current.filter((item) => item.id !== payload.registration.id)]);
      if (payload.registration.scanUrl || payload.registration.deepLink) {
        shownSelfRegistrationId.current = payload.registration.id;
        setSelfRegistrationModalId(payload.registration.id);
      }
      notify(`Self registration started on ${SELF_REGISTRATION_NETWORK_LABELS[network]}. Scan the QR with the Self app.`, "info");
    } catch (error) {
      notify(error?.message || "Could not start agent registration.", "error");
    } finally {
      setRegistrationBusy(false);
    }
  };

  const registerErc8004Agent = async () => {
    if (!connectedWallet) {
      notify("Connect a wallet before creating an ERC-8004 identity.", "warning");
      return;
    }
    if (!import.meta.env.VITE_CELO_ATTRIBUTION_TAG) {
      notify("The assigned Celo attribution tag is not configured for the web app.", "error");
      return;
    }
    let registration;
    try {
      registration = encodeErc8004RegisterTransaction({
        endpoint: erc8004Endpoint,
        attributionTag: import.meta.env.VITE_CELO_ATTRIBUTION_TAG,
      });
    } catch (error) {
      notify(error?.message || "The ERC-8004 registration details are invalid.", "error");
      return;
    }
    const confirmed = window.confirm(
      "Register AgentVTU on the Celo ERC-8004 Identity Registry? This creates a public NFT owned by your connected wallet and requires Celo gas. Your wallet address will be recorded as its owner and agent wallet.",
    );
    if (!confirmed) return;

    setErc8004Busy(true);
    try {
      await connectedWallet.switchChain(42220);
      const transaction = {
        from: connectedWallet.address,
        to: CELO_ERC8004_IDENTITY_REGISTRY,
        data: registration.data,
      };
      const rpcParameters = await prepareCeloTransaction(transaction);
      const hash = await signTransaction({
        ...transaction,
        chainId: 42220,
        gasLimit: BigInt(rpcParameters.gas),
        gasPrice: BigInt(rpcParameters.gasPrice),
        nonce: BigInt(rpcParameters.nonce),
        value: 0n,
      });
      setErc8004Receipt({ hash, status: "pending", agentId: null });
      let receipt;
      try {
        receipt = await waitForCeloTransactionReceipt(hash);
      } catch (receiptError) {
        if (receiptError?.name === "WaitForTransactionReceiptTimeoutError") {
          notify("Transaction submitted; confirmation is still pending. Check the transaction hash later.", "warning");
          return;
        }
        throw receiptError;
      }
      if (receipt.status !== "success") throw new Error("The ERC-8004 registration transaction reverted.");
      const agentId = getErc8004AgentId(receipt);
      setErc8004Receipt({ hash, status: "confirmed", agentId });
      notify(agentId ? `ERC-8004 Agent #${agentId} registered.` : "ERC-8004 registration confirmed.", "success");
    } catch (error) {
      notify(error?.message || "ERC-8004 registration failed.", "error");
    } finally {
      setErc8004Busy(false);
    }
  };

  const navigateToPage = (item) => {
    setActiveNav(item.id);
    const reduceScroll = reducedMotion || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (window.scrollY > 0) {
      window.scrollTo({ top: 0, behavior: reduceScroll ? "auto" : "smooth" });
    }
  };

  const openMobileService = (id) => {
    if (!MOBILE_SERVICE_CONFIG[id]) return;
    setMobileServiceType(id);
    setMobileAccount("");
    setFormError("");
    if (id === "airtime" || id === "data") setNetwork("MTN");
    else setMobileProvider(MOBILE_SERVICE_PROVIDERS[id][0].value);
    navigateToPage(navItem("recharge"));
  };

  const navItem = (id) => NAV.find((item) => item.id === id);
  const activeNavItem = navItem(activeNav) || NAV[0];
  const displayInitial = profileName.trim().charAt(0).toUpperCase() || "A";
  const selfVerificationMessage = !authenticated
    ? "Sign in and connect a wallet to verify a Self Agent ID."
    : !connectedWallet
      ? "Connect a wallet linked to your account to verify a Self Agent ID."
      : accountLoading
        ? "Checking your current Self human proof…"
        : selfAvailable
          ? "A current Self Agent ID with a fresh human proof is required before purchase."
          : "Self Agent ID verification is temporarily unavailable. No purchase can be submitted.";
  const airtimeVerificationMessage = !authenticated
    ? "Sign in and connect a wallet to verify a Self Agent ID."
    : !connectedWallet
      ? "Connect a wallet linked to your account to verify a Self Agent ID."
      : accountLoading
        ? "Checking your current Self human proof…"
        : testnetSelfAvailable
          ? "Complete a Self registration with a current human proof on Celo Sepolia, or use a current Mainnet proof."
          : "Self verification is temporarily unavailable. Try again before submitting a purchase.";
  const airtimeProofNotice = airtimePayerAgent?.network === "testnet"
    ? "Sepolia mock Self ID accepted for this test. Checkout sends a real cNGN transfer on Celo Mainnet, uses CELO for gas, and may deliver real airtime."
    : "Your Self human proof is checked again. Checkout sends a tagged cNGN transfer; your wallet pays Celo gas.";
  const openSelfVerification = () => {
    setAirtimeConfirmOpen(false);
    if (!authenticated) {
      login();
      return;
    }
    if (!connectedWallet) {
      linkWallet();
      return;
    }
    navigateToPage(navItem("profile"));
    if (activeSelfRegistration) setSelfRegistrationModalId(activeSelfRegistration.id);
  };
  const referralLink = referralSummary?.code
    ? `${window.location.origin}/?ref=${encodeURIComponent(referralSummary.code)}`
    : "";
  const handleWalletAction = () => {
    if (!authenticated) {
      login();
    } else if (connectedWallet) {
      navigateToPage(navItem("overview"));
    } else {
      linkWallet();
    }
  };

  const saveProfile = () => {
    const nextName = profileDraft.trim().slice(0, 40);
    if (!nextName) {
      notify("Please enter a display name.", "warning");
      return;
    }
    setProfileName(nextName);
    setProfileDraft(nextName);
    try { window.localStorage.setItem("agentvtu.profileName", nextName); } catch { /* keep the name for this session */ }
    notify("Profile updated.");
  };

  const toggleNotifications = () => {
    const next = !notificationsEnabled;
    setNotificationsEnabled(next);
    try { window.localStorage.setItem("agentvtu.notifications", next ? "on" : "off"); } catch { /* keep the preference for this session */ }
    notify(next ? "Notifications enabled." : "Notifications paused.", "success", true);
  };

  const toggleReducedMotion = () => {
    const next = !reducedMotion;
    setReducedMotion(next);
    try { window.localStorage.setItem("agentvtu.reducedMotion", next ? "on" : "off"); } catch { /* keep the preference for this session */ }
    notify(next ? "Reduced motion enabled." : "Motion enabled.");
  };

  const markNotificationRead = async (notification) => {
    if (notification.readAt) return;
    try {
      const headers = getWalletApiHeaders(true);
      const response = await fetch("/api/notifications", {
        method: "POST",
        headers,
        body: JSON.stringify({ action: "read", id: notification.id }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Could not update the notification.");
      setNotificationFeed((current) => current.map((item) => item.id === notification.id ? { ...item, readAt: payload.readAt } : item));
      setNotificationUnreadCount((count) => Math.max(0, count - 1));
    } catch (error) {
      setNotificationError(error?.message || "Could not update the notification.");
    }
  };

  const markAllNotificationsRead = async () => {
    try {
      const headers = getWalletApiHeaders(true);
      const response = await fetch("/api/notifications", {
        method: "POST",
        headers,
        body: JSON.stringify({ action: "read_all" }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Could not mark notifications as read.");
      const readAt = new Date().toISOString();
      setNotificationFeed((current) => current.map((item) => ({ ...item, readAt: item.readAt || readAt })));
      setNotificationUnreadCount(0);
      setNotificationError("");
    } catch (error) {
      setNotificationError(error?.message || "Could not mark notifications as read.");
    }
  };

  const copyReferralLink = async () => {
    if (!referralLink) return;
    try {
      if (navigator.share) {
        await navigator.share({ title: "Join AgentVTU", text: "Join me on AgentVTU.", url: referralLink });
      } else {
        await navigator.clipboard.writeText(referralLink);
        notify("Referral link copied.");
      }
    } catch (error) {
      if (error?.name !== "AbortError") notify("Could not share the link. Copy it from the field below.", "warning");
    }
  };

  const applyReferralCode = async () => {
    setReferralBusy(true);
    setReferralError("");
    try {
      const headers = getWalletApiHeaders(true);
      const response = await fetch("/api/referrals", {
        method: "POST",
        headers,
        body: JSON.stringify({ code: referralCodeDraft, source: "manual" }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Could not apply the referral code.");
      setReferralSummary(payload);
      setReferralCodeDraft("");
      notify(payload.claimed ? "Referral code applied to your account." : "Your account already has referral attribution.", "info");
    } catch (error) {
      setReferralError(error?.message || "Could not apply the referral code.");
    } finally {
      setReferralBusy(false);
    }
  };

  const quoteText = useMemo(() => {
    if (asset === "cNGN") return tokenAmount(orderAmount, "cNGN") + " cNGN";
    return "Textile quote at checkout";
  }, [asset, orderAmount]);

  const addReceiptLine = (line) => {
    setReceipt((current) => current ? { ...current, logs: [...current.logs, line] } : current);
  };

  const markReceipt = (status, extra = {}) => {
    setReceipt((current) => current ? { ...current, status, ...extra } : current);
  };

  const startPurchase = async (order) => {
    if (busyRef.current) return;
    if (!airtimePayerAgent) {
      setFormError(airtimeVerificationMessage);
      notify(airtimeVerificationMessage, "warning");
      openSelfVerification();
      return;
    }
    const parsedAmount = Number(order.amount);
    const digits = String(order.phone || "").replace(/\D/g, "");
    if (!/^0[789][01]\d{8}$/.test(digits)) {
      setFormError("Enter a valid 11-digit Nigerian phone number.");
      if (order.source !== "AUTOPILOT RULE") notify("The order needs a valid Nigerian number.");
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount < 50) {
      setFormError("Choose an airtime amount of at least ₦50.");
      return;
    }
    if (String(order.network).toUpperCase() !== "MTN" || (order.service || "airtime") !== "airtime") {
      setFormError("This live checkout supports MTN airtime only.");
      return;
    }
    if (order.asset !== "cNGN") {
      setFormError("USDT and USDC need the live Textile FX quote and swap route. This route is not configured yet; no payment was attempted.");
      return;
    }
    if (!authReady || !authenticated) {
      setFormError("Connect your wallet and sign in before ordering.");
      login();
      return;
    }
    if (!connectedWallet) {
      setFormError("Connect a wallet and sign in before ordering.");
      linkWallet();
      return;
    }
    setFormError("");
    busyRef.current = true;
    setBusy(true);
    const idempotencyKey = order.agentRequestId
      ? "agent-request:" + order.agentRequestId
      : "atv:" + crypto.randomUUID();
    const serviceLabel = "Airtime";
    const walletAddress = connectedWallet.address.toLowerCase();
    const receiptBase = {
      id: idempotencyKey,
      status: "processing",
      logs: [],
      phone: digits,
      network: "MTN",
      amount: parsedAmount,
      asset: "cNGN",
      service: "airtime",
      serviceLabel,
      source: order.source,
      agentRequestId: order.agentRequestId || null,
      requestingAgentId: order.requestingAgentId || null,
      payerAgentId: order.payerAgentId || airtimePayerAgent.agentId,
      beneficiaryAgentId: order.beneficiaryAgentId || null,
      time: new Date(),
      hash: "",
      cost: parsedAmount,
    };
    setReceipt(receiptBase);
    try {
      const authHeaders = getWalletApiHeaders(true);
      const requestBody = {
        phone: digits,
        network: "MTN",
        service: "airtime",
        amount: parsedAmount,
        asset: "cNGN",
        walletAddress,
        idempotencyKey,
        payerAgentId: order.payerAgentId || airtimePayerAgent.agentId,
        payerAgentNetwork: order.payerAgentNetwork || airtimePayerAgent.network || "mainnet",
        ...(order.agentRequestId ? { agentRequestId: order.agentRequestId } : {}),
      };
      const initial = await fetch("/api/airtime", {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      });
      let result = await initial.json().catch(() => ({}));
      if (result.order?.blocked) {
        setReceipt({
          ...receiptBase,
          id: result.order.id,
          status: "blocked",
          logs: [{
            title: "Daily spend-cap check",
            detail: "This order would exceed your ₦5,000 daily limit. The server blocked it before payment.",
            status: "BLOCKED",
            tone: "blocked",
          }],
        });
        if (order.agentRequestId) {
          setAgentRequests((current) => current.map((item) => item.id === order.agentRequestId ? { ...item, status: "blocked" } : item));
        }
        notify("Order blocked by the ₦5,000 daily spend cap.", "warning");
        return;
      }
      if (initial.status === 402) {
        const requirement = result.accepts?.[0];
        if (result.paymentMethod !== "direct_tagged"
            || requirement?.network !== "eip155:42220"
            || requirement?.scheme !== "exact"
            || !/^0x[0-9a-f]{40}$/i.test(String(requirement?.asset || ""))
            || !/^0x[0-9a-f]{40}$/i.test(String(requirement?.payTo || ""))
            || !/^\d+$/.test(String(requirement?.amount || ""))
            || !/^celo_[a-z0-9]{12}$/.test(String(result.attributionTag || ""))) {
          throw new Error("The server did not return a valid tagged Celo cNGN payment request. No transaction was sent.");
        }
        const logs = [
          { title: "Self Agent ID verification", detail: `Verified ${airtimePayerAgent.network === "testnet" ? "Celo Sepolia testnet" : "Celo Mainnet"} Self Agent #${result.accepts?.[0]?.extra?.agentId || airtimePayerAgent.agentId} for the connected wallet.`, status: "VERIFIED", tone: "success" },
          { title: "Daily spend-cap check", detail: "Order reserved within the server-enforced ₦5,000 daily limit.", status: "CLEAR", tone: "success" },
          { title: "Tagged cNGN payment", detail: `Send exactly ${requirement.amount} atomic cNGN to the quoted payment address. Your wallet pays Celo gas.`, status: "READY", tone: "warning" },
        ];
        setReceipt({ ...receiptBase, id: initial.headers.get("X-AgentVTU-Order") || idempotencyKey, logs });
        await connectedWallet.switchChain(42220);
        const provider = await connectedWallet.getEthereumProvider();
        const transferData = encodeFunctionData({
          abi: CNGN_TRANSFER_ABI,
          functionName: "transfer",
          args: [requirement.payTo, BigInt(requirement.amount)],
        });
        const taggedData = appendCeloAttribution(transferData, result.attributionTag);
        const transactionHash = await provider.request({
          method: "eth_sendTransaction",
          params: [{
            from: connectedWallet.address,
            to: requirement.asset,
            data: taggedData,
            value: "0x0",
          }],
        });
        if (!/^0x[0-9a-f]{64}$/i.test(String(transactionHash || ""))) {
          throw new Error("The wallet did not return a valid Celo transaction hash.");
        }
        logs.push({ title: "Tagged cNGN transfer", detail: `Wallet submitted ${transactionHash} with Celo attribution ${result.attributionTag}.`, status: "SUBMITTED", tone: "success" });
        setReceipt((current) => current ? { ...current, logs: [...logs] } : current);
        const paid = await fetch("/api/airtime", {
          method: "POST",
          headers: { ...authHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({ ...requestBody, transactionHash }),
        });
        result = await paid.json().catch(() => ({}));
        logs.push({ title: "On-chain payment check", detail: "The server is checking the transfer, recipient, exact amount, and Celo attribution tag.", status: `HTTP ${paid.status}`, tone: paid.ok ? "success" : "warning" });
        for (let attempt = 0; attempt < 12 && result.order?.status === "settling"; attempt += 1) {
          await new Promise((resolve) => window.setTimeout(resolve, 1500));
          const statusResponse = await fetch(`/api/airtime?key=${encodeURIComponent(idempotencyKey)}`, { headers: authHeaders });
          if (!statusResponse.ok) break;
          result = await statusResponse.json().catch(() => result);
        }
      }
      if (!initial.ok && initial.status !== 402) {
        throw new Error(result.error || "The order could not be prepared.");
      }
      if (result.error && !result.order) throw new Error(result.error);
      const actual = result.order || null;
      if (!actual) throw new Error("The server did not return an order status.");
      const logs = [
        { title: "Self Agent ID verification", detail: `Verified Self Agent #${actual.agentId} and signed-in wallet.`, status: "VERIFIED", tone: "success" },
        { title: "Daily spend-cap check", detail: actual.status === "blocked" ? "The server blocked this order before payment." : "The order passed the server-enforced ₦5,000 daily cap.", status: actual.status === "blocked" ? "BLOCKED" : "CLEAR", tone: actual.status === "blocked" ? "blocked" : "success" },
      ];
      if (actual.agentRequestId) logs.push({
        title: "Agent-to-agent request",
        detail: `Requesting Agent #${actual.requestingAgentId}; paying Agent #${actual.agentId}; beneficiary Agent #${actual.beneficiaryAgentId}.`,
        status: "VERIFIED",
        tone: "success",
      });
      if (initial.status === 402) {
        if (actual.paymentMethod === "direct_tagged") {
          logs.push({
            title: "Tagged cNGN payment",
            detail: actual.settlementHash
              ? `The server confirmed the exact Celo transfer and attribution tag ${actual.paymentRequired?.attributionTag}.`
              : `The wallet submitted ${actual.paymentPendingHash || "a Celo transaction"}; waiting for on-chain confirmation.`,
            status: actual.settlementHash ? "TAG VERIFIED" : "PENDING",
            tone: actual.settlementHash ? "success" : "warning",
          });
        } else {
          logs.push({ title: "HTTP 402 payment required", detail: "Celo returned an exact cNGN payment requirement for this order.", status: "402", tone: "warning" });
          logs.push({ title: "Payment signing", detail: "The connected wallet signed the x402 authorization.", status: "SIGNED", tone: "success" });
          logs.push({ title: "Retry with payment header", detail: "The paid request was retried with the x402 signature header.", status: "RETRIED", tone: "success" });
        }
      }
      if (actual.settlementHash) logs.push({
        title: actual.paymentMethod === "direct_tagged" ? "Tagged settlement on Celo" : "Settlement on Celo",
        detail: `Confirmed settlement transaction ${actual.settlementHash}`,
        status: "SETTLED",
        tone: "success",
      });
      if (actual.status === "delivered") logs.push({
        title: "Airtime delivered",
        detail: `VTpass confirmed delivery to ${actual.phone}${actual.providerReference ? ` (provider ref ${actual.providerReference})` : ""}.`,
        status: "DELIVERED",
        tone: "success",
      });
      else if (["fulfillment_pending", "fulfillment_unknown", "paid", "settling", "settlement_unknown"].includes(actual.status)) logs.push({
        title: actual.settlementHash ? "VTpass fulfillment" : "Payment settlement",
        detail: actual.settlementHash
          ? "VTpass has not confirmed delivery yet. Check this receipt again before retrying."
          : actual.paymentPendingHash
            ? `Celo transaction ${actual.paymentPendingHash} is not confirmed yet. The system will not submit airtime until the tagged transfer is verified.`
            : "Settlement is not confirmed. The system will not submit airtime until it is.",
        status: actual.status.toUpperCase(),
        tone: "warning",
      });
      else if (actual.status === "failed") logs.push({ title: "VTpass fulfillment", detail: `Provider status: ${actual.providerStatus || "failed"}.`, status: "FAILED", tone: "blocked" });
      const receiptStatus = actual.status === "blocked" ? "blocked" : actual.status === "delivered" ? "settled" : actual.status === "failed" ? "failed" : "processing";
      setReceipt({
        ...receiptBase,
        id: actual.id,
        status: receiptStatus,
        logs,
        hash: actual.settlementHash || actual.paymentPendingHash || "",
        hashConfirmed: Boolean(actual.settlementHash),
        providerReference: actual.providerReference || "",
        providerStatus: actual.providerStatus || "",
        requestingAgentId: actual.requestingAgentId || actual.agentId,
        payerAgentId: actual.agentId,
        beneficiaryAgentId: actual.beneficiaryAgentId || actual.agentId,
      });
      if (actual.agentRequestId) {
        setAgentRequests((current) => current.map((item) => item.id === actual.agentRequestId
          ? { ...item, status: actual.status === "delivered" ? "fulfilled" : actual.status }
          : item));
      }
      if (actual.status === "delivered") {
        celebrateDelivery();
        setSpent((current) => Math.min(CAP, current + parsedAmount));
        setTransactions((current) => [{
          id: actual.id,
          time: actual.createdAt ? new Date(actual.createdAt) : new Date(),
          amount: parsedAmount,
          service: "airtime",
          asset: "cNGN",
          cost: parsedAmount,
          phone: digits,
          network: "MTN",
          source: order.source,
          hash: actual.settlementHash || "",
          status: "Delivered",
        }, ...current]);
        notify(order.source === "AUTOPILOT RULE" ? `Auto top-up delivered to ${digits}.` : `Airtime delivered to ${digits}.`);
      } else if (actual.status === "blocked") {
        notify("Order blocked by the ₦5,000 daily spend cap.", "warning");
      } else if (actual.status === "failed") {
        notify("VTpass did not confirm delivery. Check the receipt for the provider status.", "warning");
      } else {
        notify("Order submitted. Waiting for confirmed settlement and VTpass delivery.", "warning");
      }
    } catch (error) {
      setFormError(error?.message || "The order could not be completed.");
      if (order.agentRequestId) setAgentRequestsError(error?.message || "The agent request could not be paid.");
      notify(error?.message || "The order could not be completed.", "warning");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const buyCurrentOrder = () => {
    startPurchase({
      phone,
      network,
      amount: orderAmount,
      asset,
      service,
      source: "USER ORDER",
    });
  };

  const buyMobileAirtime = () => {
    startPurchase({
      phone,
      network,
      amount: mobileAirtimeAmount,
      asset,
      service: "airtime",
      source: "USER ORDER",
    });
  };

  const purchaseFromChat = (order) => startPurchase({
    phone: order.phone,
    network: order.network,
    amount: order.amountNgn,
    asset: order.asset,
    service: "airtime",
    source: "CHAT ORDER",
  });

  const payAgentRequest = (request) => {
    if (!payerAgent || !request.phone || !["accepted", "payment_required"].includes(request.status)) return;
    startPurchase({
      phone: request.phone,
      network: request.network,
      amount: request.amount,
      asset: request.asset,
      service: request.service,
      source: "AGENT REQUEST",
      agentRequestId: request.id,
      payerAgentId: payerAgent.agentId,
      payerAgentNetwork: "mainnet",
      requestingAgentId: request.requestingAgentId,
      beneficiaryAgentId: request.beneficiaryAgentId,
    });
  };

  const parseCommand = () => {
    const text = command.trim();
    if (!text) {
      setCommandNote("Add a short instruction and the agent will fill the order details.");
      return;
    }
    const parsedPhone = text.match(/0[789][01]\d{8}/)?.[0];
    const parsedAmount = text.match(/(?:₦|NGN)\s*([\d,]+)/i)?.[1]
      || text.match(/(?:send|buy|airtime|recharge)\s+([\d,]+)/i)?.[1];
    const parsedNetwork = NETWORKS.find((item) => new RegExp(item.name, "i").test(text));
    const parsedAsset = TOKENS.find((token) => new RegExp(token, "i").test(text));
    if (parsedPhone) setPhone(parsedPhone);
    if (parsedAmount) setAmount(Number(parsedAmount.replace(/,/g, "")));
    if (parsedNetwork) setNetwork(parsedNetwork.name);
    if (parsedAsset) setAsset(parsedAsset);
    setService("airtime");
    const recognized = [parsedAmount && "amount", parsedNetwork && "network", parsedPhone && "phone", parsedAsset && "payment token"].filter(Boolean);
    setCommandNote(recognized.length ? "Agent parsed " + recognized.join(", ") + ". Review the details before purchase." : "I couldn’t find order details. Add an amount, network, phone number, and optional token.");
  };

  const handleCommandKey = (event) => {
    if (event.key === "Enter") parseCommand();
  };

  return (
    <div className={"app-shell" + (reducedMotion ? " reduce-motion" : "")}>
      <aside className="sidebar">
        <div className="brand">
          <img className="brand-icon" src="/assets/agentvtu-icon.png" alt="" aria-hidden="true" />
          <span className="brand-name">Agent<span>VTU</span></span>
        </div>
        <div className="workspace-label">AGENT WORKSPACE</div>
        <nav className="side-nav" aria-label="Main navigation">
          {NAV.map((item) => (
            <button
              className={"nav-item " + (activeNav === item.id ? "active" : "")}
              key={item.id}
              onClick={() => navigateToPage(item)}
              aria-label={item.label}
            >
              <Icon name={item.icon} size={19} />
              <span>{item.label}</span>
              {item.id === "recharge" && <span className="nav-plus"><Icon name="plus" size={13} /></span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-spacer" />
        <div className="cap-sidebar">
          <div className="cap-sidebar-top"><span className="cap-icon"><Icon name="shield" size={16} /></span><span>Daily spend cap</span></div>
          <strong>₦{money(Math.max(0, CAP - spent))}<small> left</small></strong>
          <div className="progress-track"><span style={{ width: progress + "%" }} /></div>
          <p>Agent limit · resets daily</p>
        </div>
        <button className="sidebar-footer" onClick={() => navigateToPage(navItem("profile"))} aria-label="Open profile">
          <div className="avatar avatar-self-wrap">{displayInitial}<SelfIdBadge verified={Boolean(payerAgent)} size="avatar" /></div>
          <div><strong>{profileName}</strong><span>{connectedWallet ? "Wallet connected" : authenticated ? "Link a wallet" : "Sign in to continue"}</span></div>
          <span className="online-dot" />
        </button>
      </aside>

      <div className="main-wrap" id="top" data-active-page={activeNav}>
        <header className="topbar">
          <button className="mobile-brand" onClick={() => navigateToPage(NAV[0])} aria-label="Go to overview">
            <img className="brand-icon" src="/assets/agentvtu-icon.png" alt="" />
            <span className="brand-name">Agent<span>VTU</span></span>
          </button>
          <div className="mobile-airtime-header">
            <button onClick={() => navigateToPage(navItem("overview"))} aria-label="Back to home"><Icon name="back" size={22} /></button>
            <strong>{mobileService.label}</strong>
            <button onClick={() => navigateToPage(navItem("activity"))}>History</button>
          </div>
          <div className="breadcrumbs"><span>Workspace</span><Icon name="chevron" size={14} /><strong>{activeNavItem.label}</strong></div>
          <div className="topbar-actions">
            <div className="notification-menu-wrap">
              <button
                type="button"
                className="notification-trigger"
                aria-label={`Notifications${notificationUnreadCount ? `, ${notificationUnreadCount} unread` : ""}`}
                aria-expanded={notificationPanelOpen}
                onClick={() => setNotificationPanelOpen((open) => !open)}
              >
                <Icon name="bell" size={18} />
                {notificationUnreadCount > 0 && <span className="notification-count">{notificationUnreadCount > 9 ? "9+" : notificationUnreadCount}</span>}
              </button>
              {notificationPanelOpen && (
                <section className="notification-panel" aria-label="Notification inbox">
                  <div className="notification-panel-heading">
                    <div><strong>Notifications</strong><small>{notificationUnreadCount} unread</small></div>
                    {notificationUnreadCount > 0 && <button type="button" onClick={markAllNotificationsRead}>Mark all read</button>}
                  </div>
                  {notificationError && <p className="notification-error" role="alert">{notificationError}</p>}
                  {!authenticated ? (
                    <div className="notification-empty"><p>Sign in to load your saved notifications.</p><button type="button" onClick={handleWalletAction}>Sign in</button></div>
                  ) : notificationFeed.length ? (
                    <div className="notification-list">
                      {notificationFeed.map((item) => (
                        <button
                          type="button"
                          className={"notification-item" + (!item.readAt ? " unread" : "")}
                          key={item.id}
                          onClick={() => markNotificationRead(item)}
                        >
                          <span className={"notification-item-icon " + item.type}><Icon name={item.type === "referral" ? "user" : item.type === "order" ? "activity" : "bell"} size={16} /></span>
                          <span className="notification-item-copy">
                            <strong>{item.title}</strong>
                            <span>{item.body}</span>
                            <small>{new Date(item.createdAt).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" })}</small>
                          </span>
                          {!item.readAt && <i aria-label="Unread" />}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="notification-empty"><Icon name="bell" size={20} /><p>No notifications yet. Order and referral updates will appear here.</p></div>
                  )}
                </section>
              )}
            </div>
            <button className="login-button" onClick={handleWalletAction} disabled={!authReady || authBusy}>
              {!authReady ? "Loading…" : authBusy ? "Connecting…" : authenticated ? "Dashboard" : connectedWallet ? "Sign in" : "Connect wallet"}
            </button>
            <button className="avatar top-avatar avatar-self-wrap" aria-label={payerAgent ? "Open verified profile" : "Open profile; Self ID verification required"} onClick={() => navigateToPage(navItem("profile"))}>
              {displayInitial}<SelfIdBadge verified={Boolean(payerAgent)} size="avatar" />
            </button>
          </div>
        </header>

        <main className="page-content" data-active-page={activeNav}>
          <section className="mobile-home-dashboard" aria-label="Home">
            <article className="mobile-home-balance">
              <div className="mobile-home-balance-label"><span>WALLET</span><Icon name="wallet" size={18} /></div>
              <strong>{hideBalance ? "••••••" : walletValueText}</strong>
              <span className="mobile-home-wallet-status">{connectedWallet ? `${connectedWallet.address.slice(0, 6)}…${connectedWallet.address.slice(-4)}` : "Connect to manage your wallet"}</span>
              <div className="mobile-home-balance-actions">
                <button onClick={() => connectedWallet ? navigateToPage(navItem("wallet")) : handleWalletAction()}>{connectedWallet ? "View wallet" : "Connect wallet"} <Icon name="arrow" size={14} /></button>
                <button aria-label={hideBalance ? "Show wallet balance" : "Hide wallet balance"} onClick={() => setHideBalance((value) => !value)}><Icon name="eye" size={16} /></button>
              </div>
            </article>

            <section className="mobile-home-shortcuts" aria-label="Quick actions">
              <button aria-label={airtimePayerAgent ? "Buy airtime · Self ID verified" : "Buy airtime · Self ID required"} onClick={() => openMobileService("airtime")}>
                <span className="mobile-shortcut-icon airtime-shortcut"><Icon name="phone" size={20} /></span>
                <strong>Buy airtime</strong>
                <SelfIdBadge verified={Boolean(airtimePayerAgent)} size="tiny" className="self-id-shortcut-badge" />
              </button>
              <button aria-label={payerAgent ? "Data · Self ID verified" : "Data · Self ID required"} onClick={() => openMobileService("data")}>
                <span className="mobile-shortcut-icon agent-shortcut"><Icon name="activity" size={20} /></span>
                <strong>Data</strong>
                <SelfIdBadge verified={Boolean(payerAgent)} size="tiny" className="self-id-shortcut-badge" />
              </button>
              <button onClick={() => navigateToPage(navItem("exchange"))}>
                <span className="mobile-shortcut-icon wallet-shortcut"><Icon name="send" size={20} /></span>
                <strong>Exchange</strong>
              </button>
              <button onClick={() => navigateToPage(navItem("chat"))}><span className="mobile-shortcut-icon wallet-shortcut"><Icon name="chat" size={20} /></span><strong>Ask agent</strong></button>
            </section>

            <section className="mobile-home-services" aria-label="AgentVTU services">
              {[
                ...Object.entries(MOBILE_SERVICE_CONFIG).map(([id, item]) => ({ label: item.label, icon: item.icon, action: () => openMobileService(id) })),
                { label: "Wallet", icon: "wallet", action: () => navigateToPage(navItem("wallet")) },
                { label: "More", icon: "more", action: () => navigateToPage(navItem("settings")) },
              ].map((item) => (
                <button key={item.label} onClick={item.action}>
                  <span className="mobile-service-icon"><Icon name={item.icon} size={19} /></span>
                  <span>{item.label}</span>
                </button>
              ))}
            </section>

            <section className="mobile-home-recent">
              <div className="mobile-home-section-heading"><div><h2>Daily spend</h2><span>₦{money(spent)} of ₦{money(CAP)} used</span></div><strong>₦{money(Math.max(0, CAP - spent))} left</strong></div>
              <div className="mobile-home-progress"><span style={{ width: progress + "%" }} /></div>
              <div className="mobile-home-section-heading mobile-activity-heading"><h2>Recent activity</h2><button onClick={() => navigateToPage(navItem("activity"))}>See all <Icon name="chevron" size={14} /></button></div>
              {transactions.length ? transactions.slice(0, 2).map((item) => (
                <div className="mobile-home-transaction" key={item.id}>
                  <NetworkMark item={NETWORKS.find((entry) => entry.name === item.network) || NETWORKS[0]} className="activity-network" />
                  <div><strong>{item.network} {item.service === "data" ? "data" : "airtime"}</strong><span>{item.phone}</span></div>
                  <strong>−₦{money(item.amount)}</strong>
                </div>
              )) : <div className="mobile-home-empty"><Icon name="activity" size={18} /><span>Your completed orders will appear here.</span></div>}
            </section>
          </section>

          <section className="desktop-home-dashboard" aria-label="Overview">
            <header className="desktop-home-heading">
              <div><h1>Overview</h1><p>Your wallet, spend limit and recent activity.</p></div>
              <span className="desktop-home-network"><span /> Celo Mainnet</span>
            </header>

            <div className="desktop-home-main">
              <article className="desktop-home-wallet">
                <div className="desktop-home-wallet-top"><span>WALLET</span><button aria-label={hideBalance ? "Show wallet balance" : "Hide wallet balance"} onClick={() => setHideBalance((value) => !value)}><Icon name="eye" size={18} /></button></div>
                <strong className="desktop-home-wallet-value">{walletValueText}</strong>
                <span className="desktop-home-wallet-address">{connectedWallet ? connectedWallet.address : "Connect a wallet to manage your account"}</span>
                <div className="desktop-home-wallet-actions">
                  <button onClick={() => connectedWallet ? navigateToPage(navItem("wallet")) : handleWalletAction()}>{connectedWallet ? "Open wallet" : "Connect wallet"} <Icon name="arrow" size={15} /></button>
                  <button onClick={() => openMobileService("airtime")}>Buy airtime</button>
                </div>
              </article>

              <div className="desktop-home-side">
                <article className="desktop-home-spend">
                  <div className="desktop-home-card-heading"><span className="desktop-home-icon"><Icon name="shield" size={18} /></span><span>Daily spend limit</span></div>
                  <strong>₦{money(spent)} <small>of ₦{money(CAP)}</small></strong>
                  <div className="desktop-home-progress"><span style={{ width: progress + "%" }} /></div>
                  <div className="desktop-home-spend-foot"><span>₦{money(Math.max(0, CAP - spent))} remaining</span><span>{Math.round(progress)}%</span></div>
                </article>
                <button className="desktop-home-agent" onClick={() => navigateToPage(navItem("profile"))}>
                  <span className="desktop-home-icon"><Icon name="activity" size={18} /></span>
                  <span><small>AGENT STATUS</small><strong>{payerAgent ? `Self Agent #${payerAgent.agentId} verified` : connectedWallet ? "Verification needed" : "Connect a wallet"}</strong></span>
                  <Icon name="chevron" size={16} />
                </button>
              </div>
            </div>

            <section className="desktop-home-services" aria-label="Services">
              <div className="desktop-home-section-heading"><div><h2>Services</h2><p>Choose what you need</p></div></div>
              <div className="desktop-home-service-grid">
                {Object.entries(MOBILE_SERVICE_CONFIG).map(([id, item]) => (
                  <button key={id} onClick={() => openMobileService(id)} className={id !== "airtime" ? "preview" : ""}>
                    <span className={"desktop-home-service-icon " + id}><Icon name={item.icon} size={20} /></span>
                    <strong>{item.label}</strong>
                    <small>{id === "airtime" ? "Available" : "Preview"}</small>
                  </button>
                ))}
              </div>
            </section>

            <section className="desktop-home-activity">
              <div className="desktop-home-section-heading">
                <div><h2>Recent activity</h2><p>Your latest AgentVTU orders</p></div>
                <button onClick={() => navigateToPage(navItem("activity"))}>View all <Icon name="arrow" size={15} /></button>
              </div>
              {transactions.length ? (
                <div className="desktop-home-transaction-list">
                  {transactions.slice(0, 4).map((item) => (
                    <div className="desktop-home-transaction" key={item.id}>
                      <NetworkMark item={NETWORKS.find((entry) => entry.name === item.network) || NETWORKS[0]} className="activity-network" />
                      <span className="desktop-home-transaction-copy"><strong>{item.network} {item.service === "data" ? "data" : "airtime"}</strong><small>{item.phone} · {item.time.toLocaleDateString("en-NG", { day: "numeric", month: "short" })}</small></span>
                      <strong className="desktop-home-transaction-amount">−₦{money(item.amount)}</strong>
                      <span className="desktop-home-transaction-status">{item.status === "delivered" ? "Delivered" : statusLabel(item.status)}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="desktop-home-empty"><Icon name="activity" size={20} /><span>Your completed orders will appear here.</span></div>
              )}
            </section>
          </section>

          <section className="metric-grid" aria-label="Agent overview">
            <article className="metric-card balance-metric">
              <div className="metric-top"><span className="metric-icon green"><Icon name="wallet" size={19} /></span><span className="metric-caption">CELO BALANCE</span><button className="eye-button" onClick={() => setHideBalance((value) => !value)} aria-label={hideBalance ? "Show balance" : "Hide balance"}>{hideBalance ? "Show" : "Hide"}</button></div>
              <div className="metric-value wallet-total-value">{walletValueText}</div>
              <div className="metric-foot"><span className="foot-dot green-dot" />{connectedWallet ? connectedWallet.address.slice(0, 6) + "…" + connectedWallet.address.slice(-4) : "Connect your wallet"}</div>
            </article>
            <article className="metric-card">
              <div className="metric-top"><span className="metric-icon violet"><Icon name="activity" size={19} /></span><span className="metric-caption">SPENT TODAY</span><span className="metric-chip">DAILY CAP</span></div>
              <div className="metric-value">₦{money(spent)}<span className="metric-denom"> / ₦{money(CAP)}</span></div>
              <div className="metric-progress"><span style={{ width: progress + "%" }} /></div>
              <div className="metric-foot"><span>{money(Math.max(0, CAP - spent))} left in today’s limit</span><span>{Math.round(progress)}%</span></div>
            </article>
            <article className="metric-card">
              <div className="metric-top"><span className="metric-icon amber"><Icon name="check" size={19} /></span><span className="metric-caption">COMPLETED ORDERS</span><span className="trend-chip"><Icon name="arrow" size={12} /> Live</span></div>
              <div className="metric-value">{transactions.filter((item) => item.status === "delivered").length.toString().padStart(2, "0")}<span className="metric-denom"> confirmed</span></div>
              <div className="metric-foot"><span className="foot-dot amber-dot" /> Celo settlement · VTpass delivery</div>
            </article>
          </section>

          <section className="primary-grid">
            <section className="mobile-airtime-flow" id="recharge" aria-label={`Buy ${mobileService.label.toLowerCase()}`}>
              <article className="mobile-airtime-recipient">
                <AirtimeDropdown
                  label={mobileService.providerLabel}
                  value={mobileProviderValue}
                  onChange={mobileServiceType === "airtime" || mobileServiceType === "data" ? setNetwork : setMobileProvider}
                  className="mobile-airtime-network mobile-service-provider"
                  options={mobileProviderOptions}
                />
                <span className="mobile-airtime-divider" />
                <label htmlFor="mobile-recipient">{mobileService.accountLabel}</label>
                <input
                  id="mobile-recipient"
                  type={mobileService.accountType}
                  inputMode={mobileService.accountType === "tel" ? "numeric" : undefined}
                  maxLength={mobileService.accountType === "tel" ? 11 : 40}
                  value={mobileServiceType === "airtime" || mobileServiceType === "data" ? phone : mobileAccount}
                  onChange={(event) => {
                    if (mobileServiceType === "airtime" || mobileServiceType === "data") setPhone(event.target.value.replace(/\D/g, "").slice(0, 11));
                    else setMobileAccount(event.target.value.slice(0, 40));
                  }}
                  placeholder={mobileService.accountPlaceholder}
                />
              </article>

              <article className="mobile-airtime-topup">
                <div className="mobile-airtime-section-title"><h2>{mobileService.amountTitle}</h2><span>{mobileService.amountHint}</span></div>
                {mobileService.plans ? (
                  <div className="mobile-service-plans">
                    {mobileService.plans.map((item, index) => (
                      <button key={item.label} className={plan === index ? "selected" : ""} onClick={() => setPlan(index)} aria-pressed={plan === index}>
                        <strong>{item.label}</strong>
                        <small>{item.amount ? `₦${money(item.amount)}` : item.detail}</small>
                      </button>
                    ))}
                  </div>
                ) : (
                  <>
                    <div className="mobile-airtime-amounts">
                      {mobileService.amounts.map((value) => (
                        <button key={value} className={Number(amount) === value ? "selected" : ""} onClick={() => { if (mobileServiceType === "airtime") setService("airtime"); setAmount(value); }} aria-pressed={Number(amount) === value}>₦{money(value)}</button>
                      ))}
                    </div>
                    <label className="mobile-airtime-custom-amount" htmlFor="mobile-amount">
                      <span>₦</span>
                      <input id="mobile-amount" type="number" inputMode="numeric" min={mobileServiceType === "airtime" ? "50" : "100"} max="50000" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="Enter amount" />
                      <span>Custom amount</span>
                    </label>
                  </>
                )}

                <div className="mobile-airtime-method">
                  <span className="mobile-airtime-method-icon"><TokenMark token={asset} small /></span>
                  <span><strong>Payment currency</strong><small>{mobileServiceType !== "airtime" ? "Layout preview · checkout unavailable" : connectedWallet ? connectedWallet.address.slice(0, 6) + "…" + connectedWallet.address.slice(-4) : "Connect a wallet to continue"}</small></span>
                  <AirtimeDropdown
                    label="Payment currency"
                    value={asset}
                    onChange={setAsset}
                    className="mobile-airtime-currency-select"
                    options={TOKENS.map((token) => ({
                      value: token,
                      label: token,
                      detail: token === "cNGN" ? "Nigerian naira" : token === "USDC" ? "US dollar stablecoin" : "USD · FX swap",
                      icon: <TokenMark token={token} small />,
                    }))}
                  />
                </div>

                {!airtimePayerAgent && (
                  <div className="self-verification-notice" role="status">
                    <SelfIdBadge verified={false} size="small" />
                    <span><strong>Self Agent ID required</strong><small>{airtimeVerificationMessage}</small></span>
                    <button type="button" onClick={openSelfVerification}>Verify</button>
                  </div>
                )}
                {formError && <div className="form-error"><Icon name="shield" size={15} /> {formError}</div>}
                <button className="mobile-airtime-pay" onClick={() => {
                  if (mobileServiceType !== "airtime") return;
                  if (!airtimePayerAgent) { openSelfVerification(); return; }
                  setService("airtime");
                  setFormError("");
                  setAirtimeConfirmOpen(true);
                }} disabled={busy || mobileServiceType !== "airtime"}>
                  {mobileServiceType !== "airtime" ? "Coming soon" : busy ? "Processing…" : airtimePayerAgent ? `Pay ₦${money(mobileAirtimeAmount)}` : "Verify Self ID to continue"} {mobileServiceType === "airtime" && <Icon name="arrow" size={17} />}
                </button>
                <p className="mobile-airtime-note"><Icon name="shield" size={14} /> {mobileServiceType !== "airtime" ? "This service is a layout preview. Payments are not available yet." : airtimePayerAgent ? airtimeProofNotice : airtimeVerificationMessage}</p>
              </article>
            </section>

            <article className="panel order-panel">
              <div className="panel-heading">
                <div><div className="section-kicker">NEW ORDER <span>01</span></div><h2>Recharge a line</h2><p>Choose a service and the agent will take care of payment.</p></div>
                <span className="secure-badge"><Icon name="shield" size={15} /> Agent protected</span>
              </div>

              <div className="service-tabs" role="tablist" aria-label="Recharge service">
                <button className={service === "airtime" ? "selected" : ""} onClick={() => setService("airtime")} role="tab" aria-selected={service === "airtime"}><Icon name="phone" size={16} /> Airtime</button>
                <button className={service === "data" ? "selected" : ""} disabled title="MTN airtime is the supported service" role="tab" aria-selected={false}><Icon name="activity" size={16} /> Data bundle</button>
              </div>

              <div className="agent-command">
                <div className="command-icon"><Icon name="spark" size={17} /></div>
                <div className="command-main">
                  <label htmlFor="agent-command">Tell your agent what to do</label>
                  <div className="command-input-row">
                    <input
                      id="agent-command"
                      value={command}
                      onChange={(event) => setCommand(event.target.value)}
                      onKeyDown={handleCommandKey}
                      placeholder="“Send ₦500 MTN to 08031234567 with USDT”"
                    />
                    <button className="parse-button" onClick={parseCommand}><Icon name="send" size={15} /><span>Parse</span></button>
                  </div>
                  {commandNote && <div className="command-note">{commandNote}</div>}
                </div>
              </div>

              <div className="form-divider"><span>ORDER DETAILS</span><span className="line" /></div>
              <div className="field-block">
                <label htmlFor="recipient">Recipient phone number</label>
                <div className="phone-field">
                  <span className="country-code">🇳🇬 <span>NG</span><Icon name="down" size={13} /></span>
                  <input id="recipient" type="tel" inputMode="numeric" maxLength={11} value={phone} onChange={(event) => setPhone(event.target.value.replace(/\D/g, "").slice(0, 11))} placeholder="0803 123 4567" />
                  <span className="input-check"><Icon name="check" size={15} /></span>
                </div>
              </div>

              <div className="field-block">
                <label>Mobile network</label>
                <div className="network-options">
                  {NETWORKS.map((item) => (
                    <button key={item.name} className={"network-option " + (network === item.name ? "selected" : "")} onClick={() => setNetwork(item.name)} aria-pressed={network === item.name} disabled={item.name !== "MTN"} title={item.name !== "MTN" ? "This release supports MTN airtime only" : undefined}>
                      <NetworkMark item={item} /><span>{item.name}</span>
                      {network === item.name && <span className="network-check"><Icon name="check" size={11} /></span>}
                    </button>
                  ))}
                </div>
              </div>

              {service === "airtime" ? (
                <div className="field-block">
                  <div className="label-row"><label htmlFor="amount">Recharge amount</label><span className="helper">Min ₦50</span></div>
                  <div className="amount-row">
                    <div className="amount-presets">
                      {AMOUNTS.map((item) => <button key={item} className={Number(amount) === item ? "selected" : ""} onClick={() => setAmount(item)} aria-pressed={Number(amount) === item}>₦{money(item)}</button>)}
                    </div>
                    <div className="custom-amount"><span>₦</span><input id="amount" aria-label="Custom recharge amount" type="number" min="50" max="5000" value={amount} onChange={(event) => setAmount(event.target.value)} /></div>
                  </div>
                </div>
              ) : (
                <div className="field-block">
                  <label>Choose a data bundle</label>
                  <div className="plan-grid">
                    {PLANS.map((item, index) => <button key={item.label} className={"plan-option " + (plan === index ? "selected" : "")} onClick={() => setPlan(index)} aria-pressed={plan === index}><strong>{item.label}</strong><span>₦{money(item.amount)}</span></button>)}
                  </div>
                </div>
              )}

              <div className="field-block pay-block">
                <div className="label-row"><label>Pay from agent wallet</label><span className="helper">Select an asset</span></div>
                <div className="token-options">
                  {TOKENS.map((token) => <button key={token} className={"token-option " + (asset === token ? "selected" : "")} onClick={() => setAsset(token)} aria-pressed={asset === token}><TokenMark token={token} /><span>{token}</span><small>{token === "cNGN" ? "Naira stablecoin" : token === "USDC" ? "USD stablecoin" : "USD · FX swap"}</small>{asset === token && <span className="token-selected"><Icon name="check" size={11} /></span>}</button>)}
                </div>
                <div className="quote-strip">
                  <span className="quote-label">ESTIMATED PAYMENT</span>
                  <strong>{quoteText}</strong>
                  <span className="quote-assumption">{asset === "cNGN" ? "Exact cNGN amount · chain fees may apply" : "Live Textile RFQ required"}</span>
                </div>
              </div>

              {formError && <div className="form-error"><Icon name="shield" size={15} /> {formError}</div>}
              {!airtimePayerAgent && (
                <div className="self-verification-notice" role="status">
                  <SelfIdBadge verified={false} size="small" />
                  <span><strong>Self Agent ID required</strong><small>{airtimeVerificationMessage}</small></span>
                  <button type="button" onClick={openSelfVerification}>Verify</button>
                </div>
              )}
              <button className="primary-button purchase-button" onClick={buyCurrentOrder} disabled={busy}>
                {busy ? <><span className="button-spinner" /> Agent processing order</> : airtimePayerAgent ? <>Review &amp; run purchase <Icon name="arrow" size={17} /></> : <>Verify Self ID to buy <Icon name="arrow" size={17} /></>}
              </button>
              <div className="demo-note"><Icon name="shield" size={14} /><span>{airtimePayerAgent?.network === "testnet" ? airtimeProofNotice : "Approve the tagged cNGN transfer in your wallet; your wallet pays Celo gas. Airtime success appears only after VTpass confirms delivery."}</span></div>
            </article>

            <div className="right-stack">
              <button className="wallet-glance panel" onClick={() => navigateToPage(navItem("wallet"))}>
                <span className="wallet-glance-icon"><Icon name="wallet" size={18} /></span>
                <span className="wallet-glance-copy"><small>CONNECTED WALLET</small><strong>{walletValueText}</strong><span>{connectedWallet ? connectedWallet.address.slice(0, 6) + "…" + connectedWallet.address.slice(-4) : "Connect to view wallet"}</span></span>
                <Icon name="chevron" size={17} />
              </button>

              <article className="fx-note">
                <div className="fx-icon"><Icon name="coin" size={17} /></div>
                <div><strong>Textile FX route</strong><span>USDT checkout requires a live RFQ quote before wallet signing.</span></div>
                <span className="fx-rate">LIVE QUOTE</span>
              </article>
            </div>
          </section>

          <AgentChat
            authenticated={authenticated}
            onLogin={login}
            context={chatContext}
            onPurchase={purchaseFromChat}
            busy={busy}
            selfVerified={Boolean(airtimePayerAgent)}
            selfAgentId={airtimePayerAgent?.agentId}
            selfVerificationMessage={airtimeVerificationMessage}
            onVerifySelf={openSelfVerification}
          />

          <section className="protocol-panel panel">
            <div className="protocol-heading">
              <div><div className="section-kicker">PAYMENT PROTOCOL <span>02</span></div><h2>One request. Seven steps.</h2><p>Watch your agent quote, authorize and settle each order.</p></div>
              <span className="protocol-pill"><span /> {receipt ? statusLabel(receipt.status) : "READY TO SIMULATE"}</span>
            </div>
            <div className="protocol-flow">
              {[
                ["Spend cap", "Check limit"],
                ["HTTP 402", "Get price"],
                ["Textile FX", "Swap USDT"],
                ["Sign", "Authorize"],
                ["Retry", "X-PAYMENT"],
                ["Celo", "Settle"],
                ["Delivery", "Airtime"],
              ].map((stage, index) => {
                const state = protocolStageState(receipt, index);
                return <div className={"protocol-step " + state} key={stage[0]}>
                  <div className="protocol-node">{state === "done" ? <Icon name="check" size={14} /> : String(index + 1).padStart(2, "0")}</div>
                  <strong>{stage[0]}</strong><span>{stage[1]}</span>
                  {index < 6 && <div className="protocol-connector" />}
                </div>;
              })}
            </div>
          </section>

          <AirtimeExchangePanel
            authenticated={authenticated}
            connectedWallet={connectedWallet}
            payerAgent={payerAgent}
            agentRequests={agentRequests}
            agentRequestsLoading={agentRequestsLoading}
            agentRequestsError={agentRequestsError}
            agentRequestBusy={agentRequestBusy}
            busy={busy}
            acceptAgentRequest={acceptAgentRequest}
            payAgentRequest={payAgentRequest}
            openSelfVerification={openSelfVerification}
          />

          <section className="account-page wallet-page" id="wallet-page">
            <article className="wallet-hero">
              <div className="wallet-hero-top"><span className="wallet-hero-label">CELO BALANCE</span><span className="wallet-hero-mark"><Icon name="wallet" size={20} /></span></div>
              <div className="wallet-hero-total">{walletValueText}</div>
              <div className="wallet-hero-foot"><span><i />{connectedWallet ? `${connectedWallet.address.slice(0, 6)}…${connectedWallet.address.slice(-4)}` : "No wallet connected"}</span><span>{walletBalanceState.status === "loading" ? "Fetching Celo balances…" : walletBalanceState.status === "error" ? "Balance refresh needed" : walletBalanceState.status === "ready" ? "Celo Mainnet" : "Connect wallet to view balances"}</span></div>
              <div className="wallet-hero-actions">
                <button className="lime-button" onClick={() => setHideBalance((value) => !value)}>{hideBalance ? "Show balances" : "Hide balances"}</button>
                <button className="hero-secondary" onClick={() => navigateToPage(navItem("activity"))}>View activity <Icon name="arrow" size={15} /></button>
              </div>
            </article>
            <div className="wallet-page-grid">
              <article className="panel wallet-holdings">
                <div className="section-card-heading"><div><span className="section-kicker">YOUR ASSETS</span><h3>Holdings</h3></div><span className="holdings-count">CELO MAINNET</span></div>
                <div className="wallet-assets wallet-assets-large">
                  {["CELO", ...TOKENS].map((token) => (
                    <div className="wallet-asset" key={token}>
                      <TokenMark token={token} />
                      <div className="wallet-asset-copy"><strong>{token}</strong><span>{token === "CELO" ? "Celo · native token" : token === "cNGN" ? "Celo · Naira stablecoin" : "Celo · USD stablecoin"}</span></div>
                      <div className="wallet-asset-value">
                        <strong>{hideBalance ? "••••" : walletBalanceState.balances[token]?.amount ?? (walletBalanceState.status === "loading" ? "…" : "—")}</strong>
                        <span>{!connectedWallet ? "Connect wallet" : walletBalanceState.balances[token]?.error ? "Unavailable" : walletBalanceState.status === "loading" ? "Loading" : "Celo Mainnet"}</span>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="wallet-note" role="status" aria-live="polite">
                  <span className="wallet-note-dot" />
                  <span>{!connectedWallet ? "Connect a wallet to read balances from Celo Mainnet." : walletBalanceState.status === "loading" ? "Reading balances from Celo Mainnet…" : walletBalanceState.error || (walletBalanceErrors.length ? "Some asset balances could not be loaded." : "Balances read directly from Celo Mainnet.")}</span>
                  {connectedWallet && <button className="text-button" type="button" disabled={walletBalanceState.status === "loading"} onClick={() => setWalletBalanceRefresh((value) => value + 1)}>Refresh</button>}
                </div>
              </article>
              <aside className="panel wallet-connect-card">
                <span className="wallet-connect-icon"><Icon name="shield" size={20} /></span>
                <span className="section-kicker">WALLET CONNECTION</span>
                <h3>{authenticated ? connectionType === "browser" ? "Browser wallet" : "WalletConnect" : "Connect your wallet"}</h3>
                <p>{connectedWallet ? connectedWallet.address : "Connect a Chrome extension wallet or use WalletConnect to verify Self Agent ID and sign payments."}</p>
                <div className="connection-line"><SelfIdBadge verified={Boolean(payerAgent)} size="small" /><span>{connectedWallet ? "Connected · Celo mainnet" : "Not connected"}</span><small>{accountLoading ? "CHECKING" : payerAgent ? "SELF VERIFIED" : selfAvailable ? "SELF ID REQUIRED" : "SELF UNAVAILABLE"}</small></div>
                <button className="outline-button" onClick={() => {
                  if (!authenticated) login();
                  else if (!connectedWallet) linkWallet();
                  else logout();
                }}>{authenticated ? "Disconnect wallet" : connectedWallet ? "Sign in" : "Connect & sign in"} <Icon name="arrow" size={14} /></button>
                {!authenticated && (
                  <button className="text-button wallet-connect-alternative" type="button" disabled={authBusy} onClick={loginWithWalletConnect}>
                    Use WalletConnect instead
                  </button>
                )}
              </aside>
            </div>
            <TextileCorridorPanel
              authenticated={authenticated}
              wallet={connectedWallet}
            />
            <article className="panel wallet-recent">
              <div className="section-card-heading"><div><span className="section-kicker">WALLET ACTIVITY</span><h3>Latest transactions</h3></div><button className="text-button" onClick={() => navigateToPage(navItem("activity"))}>View all <Icon name="chevron" size={14} /></button></div>
              {transactions.length ? (
                <div className="wallet-transaction-list">
                  {transactions.slice(0, 4).map((item) => (
                    <div className="wallet-transaction" key={item.id}>
                      <NetworkMark item={NETWORKS.find((n) => n.name === item.network) || NETWORKS[0]} className="activity-network" />
                      <div className="activity-copy"><strong>{item.network} {item.service === "data" ? "data bundle" : "airtime"}</strong><span>{item.phone} · {item.time.toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit" })}</span></div>
                      <div className="activity-value"><strong>−₦{money(item.amount)}</strong><span>{String(item.status || "pending").toUpperCase()}</span></div>
                    </div>
                  ))}
                </div>
              ) : <div className="wallet-empty"><Icon name="activity" size={18} /><span>{accountIssue || "Your confirmed orders will appear here."}</span></div>}
            </article>
          </section>

          <section className="lower-grid">
            <article className="panel receipt-panel">
              <div className="panel-heading compact-heading">
                <div><div className="section-kicker">LATEST EXECUTION</div><h2>Agent receipt</h2></div>
                {receipt && <span className={"receipt-status " + receipt.status}>{statusLabel(receipt.status)}</span>}
              </div>
              {receipt ? (
                <div className="receipt-content">
                  <div className="receipt-summary">
                    <div className="receipt-network"><NetworkMark item={NETWORKS.find((item) => item.name === receipt.network) || NETWORKS[0]} /></div>
                    <div className="receipt-order"><strong>{receipt.network} {receipt.serviceLabel.toLowerCase()}</strong><span>{receipt.phone} · {receipt.source === "AGENT REQUEST" ? `Requested by Agent #${receipt.requestingAgentId}` : receipt.source === "AUTOPILOT RULE" ? "Auto top-up rule" : "You requested"}</span></div>
                    <div className="receipt-amount"><strong>₦{money(receipt.amount)}</strong><span>{receipt.amount} cNGN</span></div>
                  </div>
                  {receipt.agentRequestId && receipt.payerAgentId && (
                    <div className="receipt-roles">
                      <div><small>REQUESTING AGENT</small><strong>#{receipt.requestingAgentId}</strong></div>
                      <div><small>PAYING AGENT</small><strong>#{receipt.payerAgentId}</strong></div>
                      <div><small>BENEFICIARY AGENT</small><strong>#{receipt.beneficiaryAgentId}</strong></div>
                    </div>
                  )}
                  <div className="receipt-log">
                    {receipt.logs.map((line, index) => (
                      <div className="receipt-line" key={receipt.id + "-" + index}>
                        <span className={"receipt-line-icon " + line.tone}>{line.status === "BLOCKED" ? "!" : line.tone === "warning" ? "↗" : <Icon name="check" size={13} />}</span>
                        <div className="receipt-line-main"><strong>{line.title}</strong><span>{line.detail}</span></div>
                        <span className={"receipt-tag " + line.tone}>{line.status}</span>
                      </div>
                    ))}
                    {receipt.status === "processing" && <div className="receipt-line processing-line"><span className="button-spinner" /><div className="receipt-line-main"><strong>Agent is processing</strong><span>Waiting for the next protocol step…</span></div></div>}
                  </div>
                  {receipt.status === "blocked" && <div className="blocked-note"><strong>BLOCKED</strong><span>The cap guard stopped this order before payment. Wallet balances were not changed.</span></div>}
                  {receipt.hash && <div className="hash-box"><div><span>{receipt.hashConfirmed ? "CELO SETTLEMENT TRANSACTION" : "CELO PAYMENT TRANSACTION"}</span><code>{receipt.hash}</code></div><span className="hash-demo">{receipt.hashConfirmed ? "CONFIRMED" : "PENDING"}</span></div>}
                  {receipt.providerReference && <div className="receipt-foot"><span>VTpass ref {receipt.providerReference}</span></div>}
                  <div className="receipt-foot"><span>{receipt.id}</span><span>{receipt.time.toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit" })}</span><span>{receipt.status === "settled" ? "Delivery confirmed" : "Provider status: " + (receipt.providerStatus || receipt.status)}</span></div>
                </div>
              ) : (
                <div className="empty-receipt">
                  <div className="empty-icon"><Icon name="activity" size={22} /></div>
                  <strong>Your next order will appear here</strong>
                  <span>The receipt will show the cap check, 402 quote, payment and delivery steps.</span>
                </div>
              )}
            </article>

            <article className="panel activity-panel" id="activity">
              <div className="panel-heading compact-heading">
                <div><div className="section-kicker">THIS SESSION</div><h2>Recent activity</h2></div>
                <span className="activity-count">{transactions.length.toString().padStart(2, "0")}</span>
              </div>
              <section className="agent-request-section" aria-label="Incoming agent requests">
                <div className="agent-request-heading">
                  <div><strong>Incoming agent requests</strong><span>Review before paying another verified agent</span></div>
                  <span>{agentRequests.length.toString().padStart(2, "0")}</span>
                </div>
                {!authReady || !authenticated ? (
                  <div className="agent-request-empty">Sign in and verify a Self Agent ID to review requests.</div>
                ) : !connectedWallet || !payerAgent ? (
                  <div className="agent-request-empty">Connect a wallet with a current Self Agent ID to receive requests.</div>
                ) : agentRequestsLoading ? (
                  <div className="agent-request-empty">Loading requests…</div>
                ) : agentRequestsError ? (
                  <div className="agent-request-error" role="alert">{agentRequestsError}</div>
                ) : agentRequests.length ? (
                  <div className="agent-request-list">
                    {agentRequests.map((request) => {
                      const canPay = ["accepted", "payment_required"].includes(request.status)
                        && request.phone
                        && (!request.quoteExpiresAt || Date.parse(request.quoteExpiresAt) > Date.now());
                      const quoteExpired = ["accepted", "payment_required"].includes(request.status)
                        && request.quoteExpiresAt
                        && Date.parse(request.quoteExpiresAt) <= Date.now();
                      return (
                        <article className="agent-request-card" key={request.id}>
                          <div className="agent-request-top">
                            <div>
                              <strong>₦{money(request.amount)} MTN airtime</strong>
                              <span className="agent-request-agent-ids">
                                <span><SelfIdBadge verified size="tiny" /> Requester #{request.requestingAgentId}</span>
                                <span><SelfIdBadge verified size="tiny" /> Beneficiary #{request.beneficiaryAgentId}</span>
                              </span>
                            </div>
                            <span className={"agent-request-status " + request.status}>{request.status.replace(/_/g, " ")}</span>
                          </div>
                          <div className="agent-request-recipient">Recipient {request.phone || `•••• ${request.phoneSuffix || "••••"}`}</div>
                          {request.status === "pending" && (
                            <button className="lime-button" disabled={Boolean(agentRequestBusy) || busy} onClick={() => acceptAgentRequest(request)}>
                              {agentRequestBusy === request.id ? "Accepting…" : "Accept request"}
                            </button>
                          )}
                          {canPay && (
                            <button className="lime-button" disabled={busy} onClick={() => payAgentRequest(request)}>
                              {busy ? "Processing…" : `Review & pay ₦${money(request.amount)}`}
                            </button>
                          )}
                          {quoteExpired && <span className="agent-request-expired">Quote expired. Ask the requesting agent to send a new request.</span>}
                        </article>
                      );
                    })}
                  </div>
                ) : (
                  <div className="agent-request-empty">No verified agent requests are waiting for your approval.</div>
                )}
              </section>
              {transactions.length ? (
                <div className="activity-list">
                  {transactions.slice(0, 5).map((item) => (
                    <div className="activity-row" key={item.id}>
                      <NetworkMark item={NETWORKS.find((n) => n.name === item.network) || NETWORKS[0]} className="activity-network" />
                      <div className="activity-copy"><strong>{item.network} {item.service === "data" ? "data bundle" : "airtime"}</strong><span>{item.phone} · {item.time.toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit" })}</span></div>
                      <div className="activity-value"><strong>−₦{money(item.amount)}</strong><span>{item.source === "AUTOPILOT RULE" ? "AUTO" : "DELIVERED"}</span></div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="empty-activity"><Icon name="clock" size={20} /><span>No purchases yet. Your agent’s completed orders will show up here.</span></div>
              )}
              <div className="activity-disclaimer"><Icon name="shield" size={14} /> History is kept in this browser session only.</div>
            </article>
          </section>

          <section className="account-page profile-page" id="profile-page">
            <div className="profile-page-grid">
              <article className="panel profile-card">
                <div className="profile-identity">
                  <div className="profile-avatar-wrap"><div className="profile-avatar">{displayInitial}</div><SelfIdBadge verified={Boolean(payerAgent)} size="avatar" /></div>
                  <div><span className="section-kicker">WALLET PROFILE</span><h3>{profileName}</h3><p>{user?.walletAddress || "Connect a wallet to load your account"}</p></div>
                  <span className={"self-id-profile-status" + (payerAgent ? " verified" : " required")}>{payerAgent ? "SELF ID VERIFIED" : "SELF ID REQUIRED"}</span>
                </div>
                <div className="profile-edit-row">
                  <label htmlFor="profile-name">Display name</label>
                  <div><input id="profile-name" maxLength={40} value={profileDraft} onChange={(event) => setProfileDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") saveProfile(); }} /><button className="lime-button" onClick={saveProfile}>Save changes</button></div>
                </div>
                <div className="profile-meta-grid">
                  <div><span>ACCOUNT TYPE</span><strong>Wallet account</strong></div>
                  <div><span>NETWORK</span><strong>Celo mainnet</strong></div>
                  <div><span>WALLET STATUS</span><strong>{connectedWallet ? "Connected" : "Not connected"}</strong></div>
                </div>
                {authenticated && <div className="profile-account-actions"><button type="button" className="outline-button" onClick={logout}>Log out</button></div>}
              </article>
              <aside className="panel profile-security-card">
                <span className="wallet-connect-icon"><Icon name="shield" size={20} /></span>
                <div className="section-kicker">ACCOUNT SECURITY</div>
                <h3>{connectedWallet ? "Wallet security" : "Connect wallet"}</h3>
                <p>{accountIssue || (connectedWallet ? "Wallet signature verified for this session. Payment approvals remain in your wallet." : "Connect a wallet to verify your Self Agent ID and sign Celo payments.")}</p>
                <div className="security-status"><SelfIdBadge verified={Boolean(payerAgent)} size="small" /> {accountLoading ? "Checking current Self proof" : payerAgent ? `Self Agent #${payerAgent.agentId} verified` : selfAvailable ? "Verified Self Agent ID required" : "Self Agent ID service unavailable"}</div>
                {agentRegistrations[0] && (
                  <div className="agent-registration-status">
                    <strong>{SELF_REGISTRATION_NETWORK_LABELS[agentRegistrations[0].network || "mainnet"]}: {agentRegistrations[0].stage}</strong>
                    {agentRegistrations[0].agentId && <small>Agent ID #{agentRegistrations[0].agentId}</small>}
                    {ACTIVE_SELF_REGISTRATION_STAGES.includes(agentRegistrations[0].stage) && (agentRegistrations[0].scanUrl || agentRegistrations[0].deepLink) && (
                      <button type="button" className="outline-button" onClick={() => setSelfRegistrationModalId(agentRegistrations[0].id)}>View verification QR</button>
                    )}
                    {ACTIVE_SELF_REGISTRATION_STAGES.includes(agentRegistrations[0].stage) && (
                      <button type="button" className="outline-button" onClick={() => refreshAgentRegistration(agentRegistrations[0].id).catch((error) => notify(error.message, "error"))}>Check status</button>
                    )}
                  </div>
                )}
                {!payerAgent && connectedWallet && (
                  <button type="button" className="lime-button" disabled={registrationBusy || accountLoading} onClick={() => startAgentRegistration("mainnet")}>
                    {registrationBusy ? "Starting…" : accountLoading ? "Checking Self ID…" : "Register Self Agent (Mainnet)"}
                  </button>
                )}
                {connectedWallet && (
                  <div className="self-testnet-registration">
                    <button type="button" className="outline-button" disabled={registrationBusy || accountLoading} onClick={() => startAgentRegistration("testnet")}>
                      {registrationBusy ? "Starting…" : "Try mock ID on Celo Sepolia"}
                    </button>
                    <small>Test mode only. Sepolia IDs do not verify on Mainnet or enable production payments.</small>
                  </div>
                )}
                <div className="erc8004-registration">
                  <strong>ERC-8004 public identity</strong>
                  <small>Separate from Self Agent ID. This mints a public identity NFT on Celo and tags the transaction with the assigned attribution code.</small>
                  <label htmlFor="erc8004-endpoint">Public AgentVTU HTTPS URL</label>
                  <input
                    id="erc8004-endpoint"
                    type="url"
                    placeholder="https://your-agentvtu-domain.com"
                    value={erc8004Endpoint}
                    onChange={(event) => setErc8004Endpoint(event.target.value)}
                    disabled={erc8004Busy}
                  />
                  <button type="button" className="outline-button" disabled={erc8004Busy || !connectedWallet} onClick={registerErc8004Agent}>
                    {erc8004Busy ? "Waiting for Celo…" : "Register ERC-8004 identity"}
                  </button>
                  {erc8004Receipt && (
                    <small>
                      {erc8004Receipt.status === "confirmed" ? `Confirmed${erc8004Receipt.agentId ? ` · Agent #${erc8004Receipt.agentId}` : ""}` : "Confirmation pending"} ·{" "}
                      <a href={`https://celoscan.io/tx/${erc8004Receipt.hash}`} target="_blank" rel="noreferrer">View transaction</a>
                    </small>
                  )}
                </div>
              </aside>
              <AltanaWalletPanel verifiedAgent={payerAgent} />
              <AgentVaultPanel authenticated={authenticated} />
              <article className="panel referral-card">
                <div className="referral-heading">
                  <span className="wallet-connect-icon"><Icon name="user" size={20} /></span>
                  <div><span className="section-kicker">REFERRALS</span><h3>Invite people to AgentVTU</h3><p>Share your personal link. Referral joins are recorded to your account.</p></div>
                </div>
                {!authenticated ? (
                  <button type="button" className="lime-button" onClick={handleWalletAction}>Sign in to get your referral link</button>
                ) : (
                  <>
                    {referralError && <p className="referral-error" role="alert">{referralError}</p>}
                    <div className="referral-code-row"><span>Your referral code</span><strong>{referralSummary?.code || "Loading…"}</strong><button type="button" className="outline-button" disabled={!referralLink} onClick={copyReferralLink}>Share link</button></div>
                    <label className="referral-link-field" htmlFor="referral-link">Shareable link<input id="referral-link" readOnly value={referralLink} placeholder="Loading your referral link…" /></label>
                    <div className="referral-stats">
                      <div><strong>{referralSummary ? referralSummary.referralCount : "—"}</strong><span>people joined</span></div>
                      <span>{referralSummary?.attributed ? "A referral code is already applied to this account." : "Referral code not applied to this account."}</span>
                    </div>
                    {referralSummary && !referralSummary.attributed && (
                      <div className="referral-claim">
                        <label htmlFor="referral-code">Have a referral code?</label>
                        <div><input id="referral-code" maxLength={15} autoCapitalize="characters" placeholder="AV-XXXXXXXXXXXX" value={referralCodeDraft} onChange={(event) => setReferralCodeDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") applyReferralCode(); }} /><button type="button" className="lime-button" disabled={referralBusy || !referralCodeDraft.trim()} onClick={applyReferralCode}>{referralBusy ? "Applying…" : "Apply code"}</button></div>
                      </div>
                    )}
                  </>
                )}
                <p className="referral-footnote">Attribution tracking only. No referral rewards or payouts are enabled.</p>
              </article>
            </div>
          </section>

          <section className="account-page settings-page" id="settings-page">
            <div className="account-page-heading">
              <div><div className="section-kicker">PREFERENCES <span>05</span></div><h2>Settings</h2><p>Adjust notifications, privacy and motion preferences.</p></div>
              <span className="page-status"><Icon name="settings" size={14} /> SAVED IN THIS BROWSER</span>
            </div>
            <div className="settings-page-grid">
              <article className="panel settings-card">
                <div className="section-card-heading"><div><span className="section-kicker">PREFERENCES</span><h3>App behavior</h3></div></div>
                <div className="settings-row">
                  <span className="settings-icon"><Icon name="bell" size={17} /></span>
                  <span className="settings-copy"><strong>Toast notifications</strong><small>Show quick feedback for agent actions and receipts.</small></span>
                  <button className={"settings-toggle " + (notificationsEnabled ? "on" : "")} role="switch" aria-checked={notificationsEnabled} aria-label="Toggle toast notifications" onClick={toggleNotifications}><span /></button>
                </div>
                <div className="settings-row">
                  <span className="settings-icon"><Icon name="eye" size={17} /></span>
                  <span className="settings-copy"><strong>Hide wallet balances</strong><small>Mask balances across the overview and wallet page.</small></span>
                  <button className={"settings-toggle " + (hideBalance ? "on" : "")} role="switch" aria-checked={hideBalance} aria-label="Toggle hidden balances" onClick={() => setHideBalance((value) => !value)}><span /></button>
                </div>
                <div className="settings-row">
                  <span className="settings-icon"><Icon name="motion" size={17} /></span>
                  <span className="settings-copy"><strong>Reduced motion</strong><small>Turn off most interface animations.</small></span>
                  <button className={"settings-toggle " + (reducedMotion ? "on" : "")} role="switch" aria-checked={reducedMotion} aria-label="Toggle reduced motion" onClick={toggleReducedMotion}><span /></button>
                </div>
              </article>
              <aside className="panel settings-safety-card">
                <div className="section-card-heading"><div><span className="section-kicker">SPENDING SAFETY</span><h3>Daily limit</h3></div><span className="limit-lock"><Icon name="shield" size={14} /> ON</span></div>
                <div className="settings-limit-value">₦5,000</div>
                <p>The server reserves every order against your Africa/Lagos daily total. Orders that exceed ₦5,000 are blocked before payment signing.</p>
                <div className="settings-safety-foot"><span className="connection-dot" /> Spend cap is active</div>
              </aside>
              <article className="panel integration-settings">
                <div className="section-card-heading"><div><span className="section-kicker">INTEGRATIONS</span><h3>Provider connections</h3></div><span className="page-status"><span /> SERVER CHECK</span></div>
                <div className="integration-row"><span className="integration-logo vtpass-logo">V</span><span><strong>VTpass sandbox</strong><small>MTN airtime · success only after provider delivery confirmation</small></span><em>CONNECTED</em></div>
                <div className="integration-row"><span className="integration-logo x402-logo">402</span><span><strong>x402 facilitator · Altana Mainnet</strong><small>{accountIssue || "Used for Altana-funded airtime. Regular wallet checkout uses a tagged direct cNGN transfer."}</small></span><em>{accountIssue ? "CONFIG NEEDED" : "CHECKING"}</em></div>
              </article>
            </div>
          </section>

          <footer className="page-footer">
            <span>AgentVTU <span className="footer-separator">/</span> Autonomous airtime agent</span>
            <span>MTN airtime on Celo <i /> VTpass sandbox fulfillment</span>
          </footer>
        </main>
      </div>

      {selfRegistrationModal && (
        <div className="self-registration-overlay" onClick={() => setSelfRegistrationModalId("")}>
          <section
            className="self-registration-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="self-registration-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button type="button" className="self-registration-close" aria-label="Close verification" onClick={() => setSelfRegistrationModalId("")}>
              <Icon name="close" size={21} />
            </button>
            <span className="section-kicker">ACCOUNT VERIFICATION</span>
            <h2 id="self-registration-title">Verify with Self</h2>
            <p>
              {selfRegistrationModal.stage === "completed"
                ? selfRegistrationModal.network === "testnet"
                  ? "Testnet verification is complete. This Agent ID is for Celo Sepolia only."
                  : "Self verification is complete. Your Agent ID is ready."
                : selfRegistrationModal.stage === "failed"
                  ? "Self verification failed. Close this dialog and start a new registration."
                  : selfRegistrationModal.stage === "expired"
                    ? "This Self registration has expired. Close this dialog and start a new registration."
                    : selfRegistrationModal.stage === "qr_scanned"
                      ? "QR scanned. Complete the verification in the Self app, then check the status here."
                      : selfRegistrationModal.network === "testnet"
                        ? "Scan with the Self app using a mock passport or test credential. This registration will exist only on Celo Sepolia."
                        : "Scan this QR code with the Self app to complete your AgentVTU identity verification."}
            </p>
            {selfRegistrationModal.stage === "completed" ? (
              <div className="self-registration-result">Verified</div>
            ) : ["failed", "expired"].includes(selfRegistrationModal.stage) ? (
              <div className="self-registration-result">Registration {selfRegistrationModal.stage}</div>
            ) : selfRegistrationModal.scanUrl ? (
              <img className="self-registration-qr" src={selfRegistrationModal.scanUrl} alt="Self verification QR code" />
            ) : (
              <div className="self-registration-qr-placeholder">Open the Self app to continue verification.</div>
            )}
            <div className="self-registration-stage">{SELF_REGISTRATION_NETWORK_LABELS[selfRegistrationModal.network || "mainnet"]} · Registration: {selfRegistrationModal.stage}</div>
            {!["completed", "failed", "expired"].includes(selfRegistrationModal.stage) && selfRegistrationModal.deepLink && (
              <a className="lime-button self-registration-open-app" href={selfRegistrationModal.deepLink} target="_blank" rel="noreferrer">
                Open in Self app
              </a>
            )}
            {!["completed", "failed", "expired"].includes(selfRegistrationModal.stage) && selfRegistrationModal.scanUrl && (
              <a className="self-registration-qr-link" href={selfRegistrationModal.scanUrl} target="_blank" rel="noreferrer">
                Open QR in a new tab
              </a>
            )}
            {ACTIVE_SELF_REGISTRATION_STAGES.includes(selfRegistrationModal.stage) ? (
              <button
                type="button"
                className="outline-button self-registration-check"
                onClick={() => refreshAgentRegistration(selfRegistrationModal.id).catch((error) => notify(error.message, "error"))}
              >
                Check verification status
              </button>
            ) : (
              <button type="button" className="outline-button self-registration-check" onClick={() => setSelfRegistrationModalId("")}>Close</button>
            )}
          </section>
        </div>
      )}

      {airtimeConfirmOpen && (
        <div className="mobile-airtime-overlay" onClick={() => setAirtimeConfirmOpen(false)}>
          <section className="mobile-airtime-sheet" role="dialog" aria-modal="true" aria-labelledby="airtime-review-title" onClick={(event) => event.stopPropagation()}>
            <button className="mobile-airtime-sheet-close" aria-label="Close review" onClick={() => setAirtimeConfirmOpen(false)}><Icon name="close" size={23} /></button>
            <h2 id="airtime-review-title">Review your airtime</h2>
            <strong className="mobile-airtime-sheet-total">₦{money(orderAmount)}.00</strong>
            <div className="mobile-airtime-summary">
              <div><span>Product</span><strong><NetworkMark item={activeNetwork} className="tiny-network" /> {network} Airtime</strong></div>
              <div><span>Recipient</span><strong>{phone || "Enter a mobile number"}</strong></div>
              <div><span>Amount</span><strong>₦{money(mobileAirtimeAmount)}</strong></div>
              <div><span>Payment asset</span><strong>{asset}</strong></div>
            </div>
            <div className="mobile-airtime-review-wallet">
              <span className="mobile-airtime-method-icon"><TokenMark token={asset} small /></span>
              <span><strong>Connected wallet</strong><small>{connectedWallet ? connectedWallet.address.slice(0, 7) + "…" + connectedWallet.address.slice(-5) : "Connect a wallet to continue"}</small></span>
              <span className={connectedWallet ? "mobile-airtime-connected" : "mobile-airtime-disconnected"}>{connectedWallet ? "Connected" : "Required"}</span>
            </div>
            <div className={"mobile-airtime-self-status" + (airtimePayerAgent ? " verified" : " required")}>
              <SelfIdBadge verified={Boolean(airtimePayerAgent)} size="small" />
              <span><strong>{airtimePayerAgent ? `Self Agent #${airtimePayerAgent.agentId} verified` : "Current Self proof required"}</strong><small>{airtimePayerAgent ? airtimeProofNotice : airtimeVerificationMessage}</small></span>
              {!airtimePayerAgent && <button type="button" onClick={openSelfVerification}>Verify</button>}
            </div>
            {formError && <div className="form-error"><Icon name="shield" size={15} /> {formError}</div>}
            <p className="mobile-airtime-review-note">Approve the tagged cNGN transfer in your wallet; you pay Celo gas. Airtime is marked complete only after delivery is confirmed.</p>
            <button className="mobile-airtime-pay mobile-airtime-confirm-pay" disabled={busy || !airtimePayerAgent} onClick={() => {
              if (!airtimePayerAgent) { openSelfVerification(); return; }
              if (connectedWallet) setAirtimeConfirmOpen(false);
              buyMobileAirtime();
            }}>
              {busy ? "Processing…" : !airtimePayerAgent ? "Verify Self ID to pay" : connectedWallet ? `Pay ₦${money(mobileAirtimeAmount)}` : "Connect wallet"} <Icon name="arrow" size={17} />
            </button>
          </section>
        </div>
      )}

      {celebrationKey > 0 && (
        <div className="confetti-celebration" aria-hidden="true">
          {Array.from({ length: 36 }, (_, index) => (
            <span
              key={celebrationKey + "-" + index}
              style={{
                "--confetti-left": `${(index * 37) % 100}%`,
                "--confetti-delay": `${(index % 9) * 45}ms`,
                "--confetti-drift": `${((index * 17) % 100) - 50}px`,
                "--confetti-rotation": `${(index * 137) % 540}deg`,
                "--confetti-color": CONFETTI_COLORS[index % CONFETTI_COLORS.length],
              }}
            />
          ))}
        </div>
      )}

      <nav className={"mobile-nav" + (activeNav === "recharge" ? " airtime-nav" : "")} aria-label="Mobile navigation">
        {MOBILE_NAV_IDS.map((id) => {
          const item = navItem(id);
          const label = { overview: "Home", recharge: "Airtime", exchange: "Exchange", wallet: "Wallet", profile: "Me" }[id];
          return <button key={item.id} className={activeNav === item.id ? "active" : ""} onClick={() => id === "recharge" ? openMobileService("airtime") : navigateToPage(item)}><Icon name={item.icon} size={19} /><span>{label}</span></button>;
        })}
      </nav>
      {toasts.length > 0 && (
        <div className="toast-stack" role="status" aria-live="polite" aria-atomic="false">
          {toasts.map((toastItem) => (
            <div className={"toast " + toastItem.tone} key={toastItem.id}>
              <span className="toast-check"><Icon name={toastItem.tone === "warning" ? "shield" : "check"} size={14} /></span>
              <span className="toast-message">{toastItem.message}</span>
              <button className="toast-dismiss" aria-label="Dismiss notification" onClick={() => dismissToast(toastItem.id)}>×</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function statusLabel(status) {
  if (status === "processing") return "IN PROGRESS";
  if (status === "blocked") return "BLOCKED";
  if (status === "settled") return "SETTLED · SIMULATED";
  return "READY TO SIMULATE";
}

function protocolStageState(receipt, index) {
  if (!receipt || receipt.logs.length === 0) return "";
  if (receipt.status === "blocked") return index === 0 ? "blocked" : "";
  const textileSwap = receipt.asset === "USDT";
  if (receipt.status === "settled") return index === 2 && !textileSwap ? "skipped" : "done";
  const count = receipt.logs.length;
  let currentStage = 0;
  if (count === 1 || count === 2) currentStage = 1;
  else if (count === 3) currentStage = textileSwap ? 2 : 3;
  else if (count === 4) currentStage = textileSwap ? 3 : 4;
  else if (count === 5) currentStage = textileSwap ? 4 : 5;
  else if (count === 6) currentStage = textileSwap ? 5 : 6;
  else if (count >= 7) currentStage = textileSwap ? 6 : 6;
  if (index === 2 && !textileSwap) return "skipped";
  return index < currentStage ? "done" : index === currentStage ? "current" : "";
}

export default App;

import { useEffect, useRef, useState } from "react";
import SelfIdBadge from "./SelfIdBadge.jsx";
import { getPrivyApiHeaders } from "./privy-api.js";

const QUICK_PROMPTS = [
  "Help me buy MTN airtime",
  "What can you tell me about my wallet?",
  "How much have I spent on airtime today?",
];

const tokens = ["cNGN", "USDC", "USDT"];
const mobileNumber = (value) => {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.startsWith("234") && digits.length === 13) return "0" + digits.slice(3);
  return digits;
};

function ChatIcon({ name, size = 17 }) {
  const paths = {
    spark: <><path d="m12 3 1.6 5.4L19 10l-5.4 1.6L12 17l-1.6-5.4L5 10l5.4-1.6z" /><path d="m19 16 .8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" /></>,
    send: <><path d="m21 3-7.5 18-3.5-7-7-3.5z" /><path d="M21 3 10 14" /></>,
    shield: <><path d="M12 3 20 6v5c0 5-3.4 8.4-8 10-4.6-1.6-8-5-8-10V6z" /><path d="m9 12 2 2 4-4" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    chat: <><path d="M4 5h16v12H9l-5 4z" /><path d="M8 10h8M8 13h5" /></>,
    user: <><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" /></>,
  };
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{paths[name] || paths.spark}</svg>;
}

export default function AgentChat({
  authenticated,
  onLogin,
  getAccessToken,
  identityToken,
  context,
  onPurchase,
  busy,
  selfVerified,
  selfAgentId,
  selfVerificationMessage,
  onVerifySelf,
}) {
  const [messages, setMessages] = useState([{
    id: "welcome",
    role: "assistant",
    content: "Hi, I’m your AgentVTU agent. What can I help you with today?",
  }]);
  const [input, setInput] = useState("");
  const [pendingOrder, setPendingOrder] = useState(null);
  const [chatBusy, setChatBusy] = useState(false);
  const [connection, setConnection] = useState("checking");
  const [error, setError] = useState("");
  const messageEnd = useRef(null);

  useEffect(() => {
    let active = true;
    fetch("/api/chat")
      .then((response) => response.json())
      .then((data) => {
        if (!active) return;
        setConnection(data.configured ? "ready" : "needs-key");
      })
      .catch(() => active && setConnection("offline"));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (messageEnd.current) messageEnd.current.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, chatBusy, pendingOrder]);

  const addAssistantMessage = (content) => {
    if (!content) return;
    setMessages((current) => [...current, {
      id: "agent-" + Date.now() + "-" + Math.random().toString(16).slice(2),
      role: "assistant",
      content,
    }]);
  };

  const sendMessage = async (raw = input) => {
    const text = String(raw || "").trim();
    if (!text || chatBusy) return;
    if (!authenticated) {
      onLogin();
      return;
    }
    setError("");
    setInput("");
    const pendingAtSend = pendingOrder;
    const nextMessages = [...messages, {
      id: "user-" + Date.now(),
      role: "user",
      content: text,
    }];
    setMessages(nextMessages);
    setChatBusy(true);

    try {
      const headers = await getPrivyApiHeaders(getAccessToken, identityToken, true);
      const response = await fetch("/api/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({
          messages: nextMessages
            .filter((message) => message.id !== "welcome")
            .map(({ role, content }) => ({ role, content })),
          context,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "The chat request failed.");

      const action = data.action || { type: "none" };
      const explanation = String(data.reply || "").trim();
      if (explanation) addAssistantMessage(explanation);

      if (action.type === "purchase") {
        const order = {
          network: String(action.network || "").trim().toUpperCase(),
          phone: mobileNumber(action.phone),
          amountNgn: Number(action.amountNgn),
          asset: tokens.includes(action.asset) ? action.asset : "cNGN",
        };
        const missing = [];
        if (!order.network) missing.push("the network");
        if (!/^0[789][01]\d{8}$/.test(order.phone)) missing.push("an 11-digit Nigerian phone number");
        if (!Number.isInteger(order.amountNgn) || order.amountNgn < 50 || order.amountNgn > 5000) missing.push("an amount from ₦50 to ₦5,000");
        if (order.network && order.network !== "MTN") {
          addAssistantMessage("Chat purchases in this sprint support MTN only. I have not changed the network you asked for.");
        } else if (missing.length) {
          addAssistantMessage("I still need " + missing.join(" and ") + " before I can prepare the order.");
        } else {
          setPendingOrder(order);
        }
      } else if (action.type === "unsupported_network") {
        if (!explanation) addAssistantMessage("Chat purchases in this sprint support MTN only. I have not changed the network you asked for.");
      } else if (action.type === "unsupported_asset") {
        if (!explanation) addAssistantMessage("Chat checkout currently supports cNGN only. I have not prepared a payment.");
      } else if (action.type === "confirm_pending") {
        if (pendingAtSend) {
          setPendingOrder(null);
          onPurchase(pendingAtSend);
        } else {
          addAssistantMessage("There isn’t a prepared order waiting for confirmation.");
        }
      }
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : "The chat request failed.";
      setError(message);
      addAssistantMessage("I couldn’t send that message. Check the status above and try again.");
    } finally {
      setChatBusy(false);
    }
  };

  const confirmOrder = () => {
    if (!pendingOrder || busy) return;
    if (!authenticated) {
      onLogin();
      return;
    }
    if (!selfVerified) {
      onVerifySelf();
      return;
    }
    const order = pendingOrder;
    setPendingOrder(null);
    addAssistantMessage("Submitting the order you approved to wallet checkout. Follow its receipt below.");
    onPurchase(order);
  };

  return (
    <section className="chat-panel" id="chat">
      <div className="chat-conversation">
        <div className={"chat-self-status" + (selfVerified ? " verified" : " required")}>
          <SelfIdBadge verified={selfVerified} size="small" />
          <div><strong>{!authenticated ? "Sign in to connect your wallet" : selfVerified ? `Self Agent #${selfAgentId} verified` : "Self Agent ID required to purchase"}</strong><span>{!authenticated ? "Sign in to let the agent use your live account context and wallet checkout." : selfVerified ? "Your current human proof is rechecked before checkout." : selfVerificationMessage}</span></div>
          {!authenticated
            ? <button type="button" onClick={onLogin}>Sign in</button>
            : !selfVerified && <button type="button" onClick={onVerifySelf}>Verify Self ID</button>}
        </div>
        <div className="chat-messages" data-empty={messages.length === 1 && messages[0].id === "welcome"} role="log" aria-live="polite" aria-label="Agent conversation">
          {messages.map((message) => (
            <div key={message.id} className={"chat-message " + (message.role === "user" ? "from-user" : "from-agent") + (message.id === "welcome" ? " chat-welcome" : "")}>
              {message.role === "assistant" && <span className="message-avatar avatar-self-wrap"><ChatIcon name="spark" size={14} />{selfVerified && <SelfIdBadge verified size="chat-avatar" />}</span>}
              <div className="message-body">
                <span className="message-author">{message.role === "user" ? "You" : "AgentVTU · OpenRouter"}</span>
                <div className="message-bubble">{message.content}</div>
              </div>
              {message.role === "user" && <span className="message-avatar user-avatar avatar-self-wrap"><ChatIcon name="user" size={14} />{selfVerified && <SelfIdBadge verified size="chat-avatar" />}</span>}
            </div>
          ))}
          {messages.length === 1 && messages[0].id === "welcome" && (
            <div className="chat-suggestions" aria-label="Suggested prompts">
              {QUICK_PROMPTS.map((prompt) => (
                <button key={prompt} onClick={() => sendMessage(prompt)} disabled={chatBusy || connection !== "ready"}>
                  <span><ChatIcon name={prompt.startsWith("Buy") ? "send" : prompt.startsWith("Turn") ? "shield" : "spark"} size={16} /></span>
                  {prompt}
                </button>
              ))}
            </div>
          )}
          {pendingOrder && (
            <div className="chat-order-card">
              <div className="chat-order-top"><span><ChatIcon name="shield" size={14} /> REVIEW BEFORE PURCHASE</span><span className="chat-order-tag">MTN</span></div>
              <div className="chat-order-main">
                <div><small>RECIPIENT</small><strong>{pendingOrder.phone}</strong></div>
                <div><small>AIRTIME</small><strong>₦{pendingOrder.amountNgn.toLocaleString("en-NG")}</strong></div>
                <div><small>PAY WITH</small><strong>{pendingOrder.asset}</strong></div>
              </div>
              {!selfVerified && <div className="chat-order-self-required"><SelfIdBadge verified={false} size="small" /><span>{selfVerificationMessage}</span></div>}
              <div className="chat-order-foot">Checkout gets the exact server quote. Your linked wallet must sign it; delivery is reported only after VTpass confirms.</div>
              <button className="chat-confirm" onClick={confirmOrder} disabled={busy}>
                {busy ? "Waiting for wallet checkout…" : selfVerified ? "Continue to wallet approval" : "Verify Self ID to purchase"}
              </button>
            </div>
          )}
          {chatBusy && (
            <div className="chat-message from-agent">
              <span className="message-avatar"><ChatIcon name="spark" size={14} /></span>
              <div className="message-body"><span className="message-author">AgentVTU · OpenRouter</span><div className="message-bubble thinking-bubble"><span /><span /><span /></div></div>
            </div>
          )}
          <div ref={messageEnd} />
        </div>

        {error && <div className="chat-error"><ChatIcon name="shield" size={14} /><span>{error}</span></div>}
        {connection === "needs-key" && (
          <div className="chat-setup-note">
            Add an OpenRouter key as server-side OPENROUTER_API_KEY in .env.local. Keep that key out of browser code.
          </div>
        )}
        <div className="chat-composer">
          <input
            aria-label="Message your AgentVTU agent"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); sendMessage(); } }}
            placeholder={!authenticated ? "Sign in to use your wallet-aware agent" : connection === "needs-key" ? "Set the server API key to start chatting" : "Ask about your wallet or MTN airtime…"}
            disabled={!authenticated || chatBusy || connection === "needs-key"}
          />
          <button className="chat-send" onClick={() => sendMessage()} disabled={!authenticated || chatBusy || connection !== "ready" || !input.trim()} aria-label="Send message">
            <ChatIcon name="send" size={16} />
          </button>
        </div>
        <div className="chat-footnote"><ChatIcon name="shield" size={13} /><span>Your messages (including phone numbers you type) and selected account snapshot—display name, Celo balances, Self verification, daily spend, and recent order summaries—go to OpenRouter and its selected provider. Wallet addresses and signing secrets are excluded; balances can be stale. Checkout rechecks your account and requires your wallet signature.</span></div>
      </div>
    </section>
  );
}

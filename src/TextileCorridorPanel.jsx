import { useState } from "react";
import { decodeEventLog, decodeFunctionResult, encodeFunctionData, erc20Abi, formatUnits, isAddress, parseUnits } from "viem";
import { appendCeloAttribution } from "./celo-attribution.js";
import { getPrivyApiHeaders } from "./privy-api.js";

const CELO_CHAIN_ID = 42220;
const CELO_USDT = "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e";
const CELO_CNGN = "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f";

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

function displayAmount(value) {
  return formatUnits(BigInt(value), 6);
}

async function readTokenAmount(provider, token, functionName, args) {
  const data = encodeFunctionData({ abi: erc20Abi, functionName, args });
  const result = await provider.request({
    method: "eth_call",
    params: [{ to: token, data }, "latest"],
  });
  return decodeFunctionResult({ abi: erc20Abi, functionName, data: result });
}

async function waitForReceipt(provider, hash) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const receipt = await provider.request({ method: "eth_getTransactionReceipt", params: [hash] });
    if (receipt) {
      if (receipt.status !== "0x1") throw new Error("The Celo transaction reverted. No payout was recorded as complete.");
      return receipt;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`Transaction ${hash} is still pending. Check CeloScan before retrying.`);
}

function hasExpectedTransfer(receipt, sender, recipient, amount) {
  return receipt.logs?.some((log) => {
    if (log.address?.toLowerCase() !== CELO_CNGN.toLowerCase()) return false;
    try {
      const event = decodeEventLog({ abi: erc20Abi, eventName: "Transfer", topics: log.topics, data: log.data });
      return event.args.from.toLowerCase() === sender.toLowerCase()
        && event.args.to.toLowerCase() === recipient.toLowerCase()
        && event.args.value === amount;
    } catch {
      return false;
    }
  }) === true;
}

export default function TextileCorridorPanel({ authenticated, wallet, getAccessToken, identityToken }) {
  const [sellAmount, setSellAmount] = useState("5");
  const [recipientName, setRecipientName] = useState("");
  const [recipientAddress, setRecipientAddress] = useState("");
  const [quote, setQuote] = useState(null);
  const [swapEvidence, setSwapEvidence] = useState(null);
  const [payoutHash, setPayoutHash] = useState("");
  const [payoutConfirmed, setPayoutConfirmed] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const requestApi = async (body) => {
    const headers = await getPrivyApiHeaders(getAccessToken, identityToken, true);
    const response = await fetch("/api/textile-corridor", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Textile FX request failed.");
    return result;
  };

  const validForm = () => {
    if (!wallet?.address || !authenticated) throw new Error("Sign in and connect your Privy wallet first.");
    if (!recipientName.trim()) throw new Error("Enter the name of the independent recipient.");
    if (!isAddress(recipientAddress)) throw new Error("Enter a valid Celo recipient wallet address.");
    if (recipientAddress.toLowerCase() === wallet.address.toLowerCase()) {
      throw new Error("The recipient must be a different wallet, outside the sending account.");
    }
    if (!/^(?:0|[1-9]\d{0,7})(?:\.\d{1,6})?$/.test(sellAmount)
        || parseUnits(sellAmount, 6) < 1_000_000n
        || parseUnits(sellAmount, 6) > 10_000_000_000n) {
      throw new Error("Enter between 1 and 10,000 USDT, with up to six decimal places.");
    }
  };

  const requestQuote = async () => {
    setBusy("quote");
    setError("");
    setNotice("");
    setQuote(null);
    setSwapEvidence(null);
    setPayoutHash("");
    setPayoutConfirmed(false);
    try {
      validForm();
      const result = await requestApi({ action: "quote", taker: wallet.address, sellAmount });
      if (result.status !== "quoted") {
        throw new Error(`No firm Textile quote is available (${result.reason || "no quote"}). Try a smaller amount or request again later.`);
      }
      if (result.quote?.taker?.toLowerCase() !== wallet.address.toLowerCase()
          || result.transactions?.swap?.chainId !== CELO_CHAIN_ID
          || Date.parse(result.quote?.expiresAt) <= Date.now()) {
        throw new Error("The Textile quote is expired or is not bound to this wallet on Celo.");
      }
      setQuote(result);
      setNotice("Firm quote ready. Review the exact USDT debit, cNGN amount, recipient and expiry before signing.");
    } catch (requestError) {
      setError(messageOf(requestError));
    } finally {
      setBusy("");
    }
  };

  const cancelQuote = async () => {
    if (!quote) return;
    setBusy("cancel");
    setError("");
    setNotice("");
    try {
      const result = await requestApi({ action: "cancel", taker: wallet.address, rfqId: quote.rfqId });
      setQuote(null);
      setNotice(`Textile quote ${result.status}. No swap was sent.`);
    } catch (cancelError) {
      setError(messageOf(cancelError));
    } finally {
      setBusy("");
    }
  };

  const executeSwap = async () => {
    if (!quote || swapEvidence) return;
    const debit = displayAmount(quote.quote.takerPays);
    const credit = displayAmount(quote.quote.buyAmount);
    if (!window.confirm(`Swap up to ${debit} USDT for about ₦${credit} cNGN on Celo? The quoted debit includes Textile's fee. Your wallet will show each approval and the swap transaction.`)) return;
    setBusy("swap");
    setError("");
    setNotice("");
    try {
      if (Date.parse(quote.quote.expiresAt) <= Date.now()) {
        throw new Error("This firm quote expired. Request a new quote; no transaction was sent.");
      }
      await wallet.switchChain(CELO_CHAIN_ID);
      const provider = await wallet.getEthereumProvider();
      const owner = wallet.address;
      const required = BigInt(quote.quote.takerPays);
      const before = await readTokenAmount(provider, CELO_CNGN, "balanceOf", [owner]);
      const balance = await readTokenAmount(provider, CELO_USDT, "balanceOf", [owner]);
      if (balance < required) throw new Error(`Insufficient Celo USDT. The quote requires ${debit} USDT.`);
      let allowance = await readTokenAmount(provider, CELO_USDT, "allowance", [owner, quote.quote.spender]);
      if (allowance < required) {
        if (allowance > 0n) {
          const resetData = appendCeloAttribution(
            encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [quote.quote.spender, 0n] }),
            import.meta.env.VITE_CELO_ATTRIBUTION_TAG,
          );
          const resetHash = await provider.request({
            method: "eth_sendTransaction",
            params: [{ from: owner, to: CELO_USDT, data: resetData, value: "0x0" }],
          });
          await waitForReceipt(provider, resetHash);
        }
        const approvalData = appendCeloAttribution(
          encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [quote.quote.spender, required] }),
          import.meta.env.VITE_CELO_ATTRIBUTION_TAG,
        );
        const approvalHash = await provider.request({
          method: "eth_sendTransaction",
          params: [{ from: owner, to: CELO_USDT, data: approvalData, value: "0x0" }],
        });
        await waitForReceipt(provider, approvalHash);
      }
      if (Date.parse(quote.quote.expiresAt) <= Date.now()) {
        throw new Error("The firm quote expired during approval. Request a fresh quote; the swap was not sent.");
      }
      const swapHash = await provider.request({
        method: "eth_sendTransaction",
        params: [{
          from: owner,
          to: quote.transactions.swap.to,
          data: quote.transactions.swap.data,
          value: "0x0",
        }],
      });
      setSwapEvidence({
        hash: swapHash,
        amount: quote.quote.buyAmount,
        balanceBefore: before.toString(),
        rfqId: quote.rfqId,
        transferSuffix: quote.transferSuffix,
        confirmed: false,
        outputVerified: false,
      });
      await waitForReceipt(provider, swapHash);
      setSwapEvidence((current) => current ? { ...current, confirmed: true } : current);
      const after = await readTokenAmount(provider, CELO_CNGN, "balanceOf", [owner]);
      if (after - before < BigInt(quote.quote.buyAmount)) {
        throw new Error("The swap transaction confirmed, but the expected cNGN credit was not observed. Do not retry; check the transaction before continuing.");
      }
      setSwapEvidence((current) => current ? { ...current, outputVerified: true } : current);
      setNotice("Textile swap confirmed and cNGN credit verified onchain. Review the separate recipient payment below.");
      try {
        await requestApi({ action: "submit", taker: owner, rfqId: quote.rfqId, txHash: swapHash });
      } catch (reportError) {
        setError(`Swap confirmed, but Textile's RFQ status report failed: ${messageOf(reportError)} Check the swap hash before retrying any step.`);
      }
    } catch (swapError) {
      setError(messageOf(swapError));
    } finally {
      setBusy("");
    }
  };

  const verifySwap = async () => {
    if (!swapEvidence) return;
    setBusy("verify-swap");
    setError("");
    try {
      await wallet.switchChain(CELO_CHAIN_ID);
      const provider = await wallet.getEthereumProvider();
      await waitForReceipt(provider, swapEvidence.hash);
      setSwapEvidence((current) => current ? { ...current, confirmed: true } : current);
      const balance = await readTokenAmount(provider, CELO_CNGN, "balanceOf", [wallet.address]);
      if (balance - BigInt(swapEvidence.balanceBefore) < BigInt(swapEvidence.amount)) {
        throw new Error("The swap is confirmed, but the expected cNGN is not available in this wallet. Do not retry the swap.");
      }
      setSwapEvidence((current) => current ? { ...current, outputVerified: true } : current);
      setNotice("Swap receipt and cNGN balance confirmed. You can now send the payout.");
    } catch (verificationError) {
      setError(messageOf(verificationError));
    } finally {
      setBusy("");
    }
  };

  const payRecipient = async () => {
    if (!swapEvidence?.outputVerified || payoutHash) return;
    const amount = BigInt(swapEvidence.amount);
    const recipient = recipientAddress.trim();
    if (!isAddress(recipient) || recipient.toLowerCase() === wallet.address.toLowerCase()) {
      setError("Enter a different, valid Celo wallet for the recipient before sending the cNGN.");
      return;
    }
    if (!window.confirm(`Send ₦${displayAmount(swapEvidence.amount)} cNGN to ${recipientName.trim()} at ${recipient}? Confirm this is an independent recipient outside your team. This second transaction is final.`)) return;
    setBusy("payout");
    setError("");
    setNotice("");
    try {
      await wallet.switchChain(CELO_CHAIN_ID);
      const provider = await wallet.getEthereumProvider();
      const balance = await readTokenAmount(provider, CELO_CNGN, "balanceOf", [wallet.address]);
      if (balance < amount) throw new Error("The wallet no longer has the full quoted cNGN output. No recipient transfer was sent.");
      const transferData = encodeFunctionData({
        abi: erc20Abi,
        functionName: "transfer",
        args: [recipient, amount],
      });
      const payoutData = transferData + swapEvidence.transferSuffix.slice(2);
      const hash = await provider.request({
        method: "eth_sendTransaction",
        params: [{ from: wallet.address, to: CELO_CNGN, data: payoutData, value: "0x0" }],
      });
      setPayoutHash(hash);
      const receipt = await waitForReceipt(provider, hash);
      if (!hasExpectedTransfer(receipt, wallet.address, recipient, amount)) {
        throw new Error("The transfer confirmed, but the expected cNGN Transfer event was not found. Check the transaction before retrying.");
      }
      setPayoutConfirmed(true);
      setNotice(`₦${displayAmount(swapEvidence.amount)} cNGN transfer to ${recipientName.trim()} confirmed.`);
    } catch (payoutError) {
      setError(messageOf(payoutError));
    } finally {
      setBusy("");
    }
  };

  const verifyPayout = async () => {
    if (!payoutHash) return;
    setBusy("verify-payout");
    setError("");
    try {
      await wallet.switchChain(CELO_CHAIN_ID);
      const provider = await wallet.getEthereumProvider();
      const receipt = await waitForReceipt(provider, payoutHash);
      if (!hasExpectedTransfer(receipt, wallet.address, recipientAddress.trim(), BigInt(swapEvidence.amount))) {
        throw new Error("The transaction confirmed, but its cNGN recipient event does not match the reviewed payout.");
      }
      setPayoutConfirmed(true);
      setNotice(`₦${displayAmount(swapEvidence.amount)} cNGN transfer to ${recipientName.trim()} confirmed.`);
    } catch (verificationError) {
      setError(messageOf(verificationError));
    } finally {
      setBusy("");
    }
  };

  return (
    <article className="panel textile-corridor-card">
      <div className="textile-heading">
        <span className="wallet-connect-icon"><span className="textile-mark">FX</span></span>
        <div>
          <span className="section-kicker">TEXTILE FX · CELO MAINNET</span>
          <h3>Convert USDT and pay a recipient in cNGN</h3>
          <p>Request a firm Textile quote, inspect it, and approve each onchain step with your connected Privy wallet.</p>
        </div>
        <span className="textile-network-tag">USDT → cNGN</span>
      </div>

      <p className="textile-wallet-note">
        This uses the connected Privy wallet, not Altana. The agent wallet and Self session keys are never used. The Celo swap is Textile-tagged; USDT approvals and the final cNGN transfer carry the configured Celo attribution tag.
      </p>

      <div className="textile-form">
        <label htmlFor="textile-sell-amount">Sell amount · USDT</label>
        <input id="textile-sell-amount" inputMode="decimal" value={sellAmount} onChange={(event) => setSellAmount(event.target.value)} disabled={Boolean(busy) || Boolean(quote)} />
        <label htmlFor="textile-recipient-name">Recipient name</label>
        <input id="textile-recipient-name" value={recipientName} onChange={(event) => setRecipientName(event.target.value)} placeholder="Independent recipient or business" disabled={Boolean(busy) || Boolean(quote)} />
        <label htmlFor="textile-recipient-address">Recipient Celo wallet</label>
        <input id="textile-recipient-address" value={recipientAddress} onChange={(event) => setRecipientAddress(event.target.value)} placeholder="0x…" autoComplete="off" spellCheck="false" disabled={Boolean(busy) || Boolean(quote)} />
        <button type="button" className="outline-button" disabled={!authenticated || !wallet || Boolean(busy) || Boolean(quote)} onClick={requestQuote}>
          {busy === "quote" ? "Requesting firm quote…" : "Request Textile quote"}
        </button>
      </div>

      {!authenticated && <p className="textile-message">Sign in and connect a Privy wallet to request a quote.</p>}
      {quote && (
        <div className="textile-quote">
          <div className="textile-quote-title"><strong>Review firm quote</strong><span>Expires {new Date(quote.quote.expiresAt).toLocaleTimeString()}</span></div>
          <div className="textile-quote-values">
            <div><small>MAX DEBIT · INCLUDES FEE</small><strong>{displayAmount(quote.quote.takerPays)} USDT</strong></div>
            <div><small>ESTIMATED CREDIT</small><strong>₦{displayAmount(quote.quote.buyAmount)} cNGN</strong></div>
            <div><small>PAYEE</small><strong>{recipientName.trim()}</strong></div>
            <div><small>RECIPIENT WALLET</small><strong>{recipientAddress}</strong></div>
          </div>
          <p>The swap first credits cNGN to your connected wallet. A second wallet approval is required to send that exact output to the named recipient.</p>
          {!swapEvidence && <div className="textile-actions">
            <button type="button" className="lime-button" disabled={Boolean(busy)} onClick={executeSwap}>{busy === "swap" ? "Waiting for Celo confirmations…" : "Approve USDT & swap"}</button>
            <button type="button" className="outline-button" disabled={Boolean(busy)} onClick={cancelQuote}>{busy === "cancel" ? "Releasing quote…" : "Cancel quote"}</button>
          </div>}
        </div>
      )}

      {swapEvidence && (
        <div className="textile-quote textile-confirmed">
          <strong>{swapEvidence.outputVerified ? `Conversion confirmed · ₦${displayAmount(swapEvidence.amount)} cNGN received` : "Swap submitted · checking Celo settlement"}</strong>
          <a href={`https://celoscan.io/tx/${swapEvidence.hash}`} target="_blank" rel="noreferrer">View tagged Textile swap on CeloScan</a>
          {!swapEvidence.outputVerified && <button type="button" className="outline-button" disabled={Boolean(busy)} onClick={verifySwap}>{busy === "verify-swap" ? "Checking swap receipt…" : "Check swap status"}</button>}
          {swapEvidence.outputVerified && !payoutHash && (
            <button type="button" className="lime-button" disabled={Boolean(busy)} onClick={payRecipient}>
              {busy === "payout" ? "Waiting for recipient transfer…" : `Send ₦${displayAmount(swapEvidence.amount)} cNGN to recipient`}
            </button>
          )}
          {payoutHash && <>
            <a href={`https://celoscan.io/tx/${payoutHash}`} target="_blank" rel="noreferrer">{payoutConfirmed ? "View confirmed recipient payment" : "View pending recipient transaction"}</a>
            {!payoutConfirmed && <button type="button" className="outline-button" disabled={Boolean(busy)} onClick={verifyPayout}>{busy === "verify-payout" ? "Checking payment receipt…" : "Check payment status"}</button>}
          </>}
        </div>
      )}

      {error && <p className="textile-message error" role="alert">{error}</p>}
      {notice && <p className="textile-message success" role="status">{notice}</p>}
    </article>
  );
}

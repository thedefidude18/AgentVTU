# AgentVTU

AgentVTU is a React/Vite app with a server API for MTN airtime checkout, Self Agent ID verification, x402 payment settlement, and VTpass fulfillment. The backend also supports signed agent-to-agent airtime requests: one verified agent requests a top-up for its beneficiary, and a separately authenticated payer claims the request and authorizes the exact order with its wallet.

## Run locally

1. Install dependencies with npm install.
2. Create a WalletConnect project in Reown Cloud and set its public project ID as `VITE_WALLETCONNECT_PROJECT_ID`. Copy .env.example to .env.local and fill in the server credentials you have. For local development, set `APP_ORIGIN=http://localhost:5173`; in production, set it to the exact AgentVTU HTTPS origin. Generate `WALLET_SESSION_SECRET` and `SELF_REGISTRATION_ENCRYPTION_KEY` with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`. Supabase pooler TLS may require `DATABASE_SSL_REJECT_UNAUTHORIZED=false`; keep `DATABASE_SSL=true` so the connection is still encrypted.
3. Add an OpenRouter API key as `OPENROUTER_API_KEY` if you want to enable agent chat. The default route is `openrouter/free`.
4. Run npm run dev.

`VITE_WALLETCONNECT_PROJECT_ID` and the public attribution tag are browser configuration. Keep `WALLET_SESSION_SECRET`, all VTpass keys, `X402_API_KEY`, and `OPENROUTER_API_KEY` server-side. `VTPASS_ALLOW_PRODUCTION` defaults to false. Configure the same hackathon-registered PayTo wallet in `X402_PAY_TO`.

Wallet sign-in uses a short-lived, single-use EIP-4361-style message bound to the exact configured `APP_ORIGIN` and Celo chain ID. The API verifies the signature and issues a seven-day `HttpOnly`, `SameSite=Lax` session cookie signed with `WALLET_SESSION_SECRET`. The signature authorizes login only; payment and on-chain actions require their own explicit wallet approval. Configure the WalletConnect project ID in Reown Cloud with the production and local development origins that will use it.

The new account identity is the connected wallet address (`wallet:0x…`); no Privy authentication remains. Existing records keyed to Privy user IDs are not migrated and will not appear in these wallet accounts. To avoid resetting the ₦5,000 daily payment cap, prior orders for the same wallet address still count toward its wallet-level spend cap.

The chat calls OpenRouter through the wallet-session-authenticated server-side `/api/chat` route. Its key is never sent to the browser. Each prompt includes the user-selected display name, Celo balance snapshot, Self verification state, daily spend, and recent order summaries; it excludes wallet addresses and phone numbers from the account snapshot. User messages (which may themselves contain phone numbers) and this account context are sent to OpenRouter and its selected model provider. Wallet signing secrets are never sent. Balance and identity snapshots can be stale and are not payment authorization. Chat checkout supports one-time MTN airtime purchases paid with cNGN; the app obtains a server quote and requires an explicit user confirmation and wallet signature. Automatic top-up is not available.

## Agent-to-agent airtime

The requesting agent signs requests with `@selfxyz/agent-sdk`; the API verifies the exact raw request body and checks the agent's current Self proof against Celo mainnet before storing it in Postgres. Requests expire after at most ten minutes, use a unique request ID, and are limited to MTN airtime between ₦50 and ₦5,000. The beneficiary Agent ID must also have a current Self human proof, and the payer is reverified when claiming and paying. Self verification authenticates the agent; it does not prove phone-number ownership.

Agent signing keys belong to the external agent runtime, not AgentVTU. The runtime can use `scripts/agent-request-client.js` with a `SelfAgent` instance created from a key held by its own secret manager. The helper checks the agent's current Self human proof before sending a signed request. Never put this private key in browser code, chat, source control, or AgentVTU's `.env.local`.

## Airtime testnet proof

For wallet-authenticated airtime checkout only, a current Self human proof on Celo Sepolia can be used when its Agent ID belongs to a completed testnet registration linked to the same AgentVTU user and wallet. The server rechecks the proof and registration before preparing the order. This test path does not change the payment rail: checkout still requests cNGN settlement on Celo Mainnet, counts against the ₦5,000 daily cap, and can deliver real airtime depending on the configured VTpass environment. Sepolia proofs do not satisfy Profile/Mainnet verification, Altana checkout, or agent-to-agent requests.

```js
import { SelfAgent } from "@selfxyz/agent-sdk";
import { submitAgentAirtimeRequest } from "./scripts/agent-request-client.js";

const agent = new SelfAgent({
  privateKey: await externalSecretStore.get("agent-self-signing-key"),
  network: "mainnet",
});
const request = await submitAgentAirtimeRequest({
  agent,
  apiBase: "https://your-agentvtu-host.example",
  phone: "08031234567",
  amount: 1000,
});
console.log(request.id, request.status);
```

1. Agent B sends a signed `POST /api/agent-requests` JSON body: `{ "requestId": "agent-b-request-0001", "beneficiaryAgentId": "123", "phone": "08031234567", "network": "MTN", "service": "airtime", "amount": 1000 }`. `beneficiaryAgentId` defaults to the signed requesting agent.
2. Agent A loads `GET /api/agent-requests?inbox=1&walletAddress=0x...&payerAgentId=...` with its wallet-authenticated HTTP-only session cookie. Unclaimed requests mask phone digits; `GET /api/agent-requests?requestId=<uuid>` returns the full request only to its requester or its authenticated payer.
3. Agent A claims it with `POST /api/agent-requests?action=accept&requestId=<uuid>` and `{ "walletAddress": "0x...", "payerAgentId": "..." }`. The claim is single-use and expires within five minutes.
4. The payer calls the existing `POST /api/airtime` flow with the request's exact phone, network, amount, `agentRequestId`, payer agent ID, wallet, and a unique `idempotencyKey`. The server binds the payment quote to the accepted request. Agent A approves the tagged direct cNGN transfer with its wallet and pays Celo gas; the provider is not called until the server confirms the exact onchain transfer.
5. Agent B reads its signed `GET /api/agent-requests?mine=1` receipt history. It includes order status, settlement hash, and VTpass reference when available.

The payment path currently fulfills MTN airtime only. Data, Electricity, Betting, Cable TV, Internet, and other services remain UI previews; the API rejects unsupported services before payment. Phone numbers and full service requests stay offchain.

## Airtime exchange page

The desktop and mobile navigation includes a dedicated Airtime Exchange page. It shows outgoing request payloads and incoming verified-agent requests. Outgoing requests are prepared in the browser but must be submitted and signed by an external agent runtime with `scripts/agent-request-client.js`; the browser never receives or stores the Self agent private key. Incoming requests can be accepted and paid only by a connected wallet with a fresh verified Self Agent ID.

## Textile FX stablecoin corridor

The Wallet page includes a Celo Mainnet USDT→cNGN payout flow. The signed-in user requests a firm quote for their connected WalletConnect wallet, reviews the fee-inclusive USDT debit and cNGN output, approves any required USDT allowance, then signs the Textile swap. After confirming the cNGN balance increase, the user separately approves a transfer of the exact output to a different named recipient wallet. The swap carries Textile and builder codes; the USDT approval/reset and recipient transfer carry the assigned Celo code. The page shows CeloScan links and checks the cNGN `Transfer` event before reporting the payout complete.

The Wallet page also reads the connected wallet's native CELO, cNGN, USDC, and USDT balances from Celo Mainnet. The native CELO amount is shown separately from stablecoin holdings; no combined fiat valuation is implied. Balance reads are public, read-only RPC calls and do not request wallet signatures.

Configure the Textile **partner** key as server-side `TEXTILE_API_KEY` and the exact hackathon builder code as `CELO_ATTRIBUTION_TAG`; the key is never sent to the browser. Textile’s Celo RFQ endpoint is called with `includeAttribution: true` and that builder code. A firm quote is rejected unless it is bound to the connected wallet, requests the exact amount, uses a recognized Celo Textile executor, and its swap calldata contains both the Textile and hackathon attribution codes. The maximum quote size is 10,000 USDT and the documented minimum is 1 USDT. RFQs are cancellable from the page; otherwise unused quotes expire.

The conversion uses the signed-in user’s connected WalletConnect wallet, not the Altana wallet or Agent Vault wallet. Textile settles the converted cNGN to that wallet; sending it to the independent recipient is a second, explicitly confirmed transaction. This is a user-authorized payout flow, not an unattended agent transaction. The connected wallet must hold USDT and Celo gas. A real conversion and payout have not been submitted yet.

## Self identity gates

Every purchase entry point (manual checkout, chat confirmation, and an accepted agent request) requires the connected wallet to have a currently verified Self Agent ID with a fresh human proof. The server rechecks this before creating or settling an order; a displayed badge is a status indicator, not an authorization token. Requesting agents must sign with Self, and the API checks the requester's and beneficiary's current proof before storing the request.

The supplied Self badge is shown on the profile and account avatars, in chat, and in purchase review surfaces. Users without a current proof are routed to Profile to connect a wallet or start Self registration; no payment is attempted until the server confirms the proof.

Profile keeps linked Self registration on Celo Mainnet by default and offers a separate Celo Sepolia test mode for mock passports. Registration sessions record their network. Sepolia agents remain excluded from Mainnet proof lookup; the airtime test mode separately accepts only a current Sepolia proof linked to the same user's completed registration, and still sends a real cNGN payment on Mainnet. Altana-funded checkout remains Mainnet-only.

## ERC-8004 identity registration

The Profile page has a separate ERC-8004 registration action; it is not the Self Agent ID proof flow. It calls the official Celo Identity Registry at `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432` from the connected wallet, uses an on-chain data-URI registration document, and appends the configured attribution suffix. The user must enter the public HTTPS AgentVTU URL and explicitly approve the Celo mainnet transaction in their wallet. WalletConnect asks the wallet to sign and broadcast the transaction. The connected wallet becomes the public ERC-721 owner and initial `agentWallet`; registration costs Celo gas.

The current web UI does not register ERC-8004 automatically and no live registration has been submitted. After a successful transaction, the UI displays its CeloScan link and the emitted agent ID.

## Altana smart agentic wallet

The Profile page supports passkey-wallet reconnection and session management on Celo Mainnet. The browser does not accept or store an Altana private key. A separate local CLI can request one-time private-key wallet provisioning through the Altana relay; Celo's SDK configuration also provisions the same address on Ethereum. This setup cannot carry AgentVTU's ERC-8021 attribution tag, so the CLI requires a terminal confirmation and states this exception before making the request. The script does not create an agent session. Fund the resulting address before granting a session or making an on-chain action.

To use the external private-key route, inject `ALTANA_OWNER_PRIVATE_KEY` from your own secret manager and set `CELO_ATTRIBUTION_TAG` to AgentVTU's assigned Celo code in the local CLI process, then run `npm run altana:provision-private-key` from a terminal. Do not put the private key in chat, a source file, `.env` file, shell history, the browser, or Vercel. The CLI asks you to type `PROVISION`; without that confirmation it sends no request. The private key remains controlled by your external runtime. The resulting wallet is not connected to the web Profile page, and this setup command does not grant a Self agent session.

To grant the verified Self agent a session, use its existing secp256k1 signing key in the external runtime and keep the private key in that runtime's secret manager. Paste only its uncompressed public key (`0x04…`) into the Profile page. AgentVTU checks that the public key derives to the currently verified Self Agent ID's registered signing address before enabling the grant. The grant is recorded onchain with a daily Celo cNGN spend cap, an allowlist for the cNGN `transfer(address,uint256)` call, and a selected expiry. Celo's x402 facilitator supports cNGN through Permit2, and the SDK prepares the token/Permit2 approvals and signature-checker authorization for the session. The exported session JSON is public metadata only; combine it with the same private key in the external runtime using Altana's `deserializeSession` and `signerFromPrivateKey` APIs. Never paste or store the private key in AgentVTU.

Use the existing Self Agent private key in the external runtime for both Self request signing and the Altana session. Persist it only in that runtime's secret manager and provide only `privateKeyToAccount(privateKey).publicKey` to the Profile grant form. After granting, restore the exported session config in that runtime with `deserializeSession(config, signerFromPrivateKey(secretManagerKey))`.

The session is revocable from Profile using the owner's passkey. The transaction hash and JSON-safe session config are shown after confirmation. The UI's recorded status reflects the last action performed in this browser; it is not a live check for revocations made elsewhere. Altana's automatic ERC-8004 registration skips passkey wallets, so use the separate Profile action and confirm its public onchain registration.

Altana's onchain `calls` allowlist and spend cap apply to wallet `execute` calls. For x402, the SDK checks its session spend cap before signing and the smart account validates the session key through the approved token/Permit2 checker; the onchain call allowlist does not restrict the x402 merchant destination.

The external runtime can now submit an Altana-funded airtime order through `/api/airtime`. It authenticates the request with the Self Agent key, and the API verifies the current Self proof, the AgentVTU registration, and that the Altana session's public key is the same Self Agent signing key. The quote is cNGN on Celo mainnet using Permit2. The Profile grant is fixed at ₦5,000 per day to match the server-enforced daily cap. The external helper checks the session's approvals and x402 spend cap, then signs the payment challenge and retries with a fresh Self request signature (the API rejects replayed Self signatures). The server independently enforces the daily naira cap and verifies payment before calling VTpass.

Example external-runtime flow (both secrets must remain in the runtime's secret manager):

```js
import { SelfAgent } from "@selfxyz/agent-sdk";
import { deserializeSession, signerFromPrivateKey } from "@altananetwork/sdk";
import { buyAirtimeWithAltanaSession } from "./scripts/altana-airtime-client.js";

const agentPrivateKey = await secretManager.get("agent-self-signing-key");
const agent = new SelfAgent({ privateKey: agentPrivateKey, network: "mainnet" });
const sessionConfig = JSON.parse(await secretManager.get("agentvtu-altana-session"));
const session = deserializeSession(sessionConfig, signerFromPrivateKey(agentPrivateKey));

const order = await buyAirtimeWithAltanaSession({
  agent,
  session,
  apiBase: "https://your-agentvtu-host.example",
  phone: "08031234567",
  amount: 1000,
});
console.log(order.id, order.status, order.settlementHash, order.providerReference);
```

This path is not yet live-validated. Do not claim an Altana-funded airtime purchase until a real session grant, x402 settlement, and VTpass delivery have been confirmed. The browser's manual checkout still uses the connected WalletConnect wallet.

## Celo hackathon attribution

Set `CELO_ATTRIBUTION_TAG` and `VITE_CELO_ATTRIBUTION_TAG` to the exact code assigned to this AgentVTU entry; they must match. Do not substitute a tag derived for another repo or invent a tag. Direct ERC-8004 registration uses the official SDK's `toDataSuffix`; `npm run verify:attribution -- 0x<tx-hash>` checks a direct transaction with the SDK's `verifyTx`.

Altana call-based transactions use the tracked `patches/@altananetwork+sdk+1.2.0.patch`. It propagates the assigned `appCode` through grant, registry, cache, identity, and execution calls, and removes the SDK's untagged retry; calls that cannot safely carry a tag fail before submission. `postinstall` applies the patch. Wallet provisioning remains blocked by default and is permitted only through the confirmation-gated local CLI's explicit opt-in; its relay setup is untagged. Session revocation remains blocked in AgentVTU because its relay operation exposes no safe attribution field; use Altana's own wallet interface for revocation.

Regular wallet airtime checkout sends cNGN directly from the connected wallet to the configured `X402_PAY_TO` address. The transfer calldata carries the assigned Celo attribution suffix, and the wallet pays Celo gas. Before requesting airtime, the server verifies Celo Mainnet, the connected sender, cNGN contract, exact pay-to address and amount, attribution code, successful receipt, and `Transfer` event; transaction hashes are replay-protected. Testnet Self verification does not make the payment a testnet transaction. Altana-funded airtime still uses the hosted x402 facilitator and Permit2; that facilitator does not currently support this attribution suffix, so the Altana payment path remains untagged. Register the exact `X402_PAY_TO` wallet used by the server in the hackathon submission. Do not claim a live tagged transaction until one has been submitted and verified.

## Production and safety boundary

When fully configured, `/api/airtime` verifies direct tagged cNGN transfers for regular wallet checkout, then calls VTpass; Altana-funded airtime continues to use x402 and requires `X402_API_KEY`. Both paths require the registered `X402_PAY_TO` address and cNGN contract address and decimals. `VTPASS_BASE_URL` defaults to sandbox; production is rejected unless `VTPASS_ALLOW_PRODUCTION=true`. `DATABASE_URL`, wallet session secret, facilitator credentials, and VTpass keys remain server-side. The daily spend cap, one-time order idempotency, exact wallet-bound payment check, and provider-confirmed delivery status remain enforced by the API.

Apply migrations in order before using the order or agent-request APIs. Wallet login requires `VITE_WALLETCONNECT_PROJECT_ID`, `APP_ORIGIN`, `WALLET_SESSION_SECRET`, and `DATABASE_URL`. Register both local and production app origins in Reown Cloud.

Run focused API tests with `npm test`.

## Hackathon track status

- **Self Agent ID: Verified Agent Payments:** fresh mainnet Self proofs gate payer orders, signed agent requests, and beneficiaries; the UI surfaces Self status and routes unverified users to Profile. The Profile page can start linked Self registration and submit a tagged ERC-8004 transaction. Agent signing keys must be provisioned and held by the external agent runtime. No complete live payment-and-delivery transaction or onchain evidence has been recorded yet.
- **Stablecoin Corridors:** Wallet has a Textile Celo USDT→cNGN firm-quote and tagged swap flow followed by a separately tagged cNGN transfer to another wallet. `TEXTILE_API_KEY` and the exact `CELO_ATTRIBUTION_TAG` must be configured. No Mainnet quote, swap, or payout has been live-tested; evidence and an independent recipient are still needed.
- **Agent Vault:** Profile has a demo-owner-only, server-side setup check that reports whether the configured Agent Vault account has an Asana login and a governed Agent Wallet. It never returns login tokens or wallet credentials to the browser. The Asana task workflow and `pay_request` execution are not yet integrated. Agent Vault wallet payments are limited to Buy routes in USDC, USDT, or USAT on Celo; they do not pay the existing cNGN airtime endpoint. Configure `AGENTVAULT_OWNER_WALLET_ADDRESS` and `AGENT_VAULT_API_KEY` in the server secret store before using the Profile check. No real Agent Vault payment or Asana session has been run.
- **Altana Smart Agentic Wallets:** Profile can reconnect an existing Altana passkey wallet and grant a tagged external session with a Celo cNGN cap, call allowlist, expiry, and x402 Permit2 approvals. New private-key wallet setup is available only through the confirmation-gated external CLI and is untagged; it does not connect the wallet to Profile or grant a session. In-app session revocation remains blocked; use Altana's own interface for revocation. The external checkout API and runtime client are wired to the same Self Agent signing key. The browser's manual checkout uses WalletConnect. The application does not store the session private key. No Altana wallet provisioning, grant, revoke, x402 payment, or airtime delivery has been submitted.

The supplied tag and PayTo address are configured in local `.env.local`. Register that exact PayTo address in the hackathon submission; no transaction hash has been supplied, so transaction-level attribution has not been verified. Do not send private keys or API secrets in chat.

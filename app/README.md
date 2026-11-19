# Agentic Trading App

Chat-driven trading of stocks and ETFs through the [True Markets Gateway API](https://docs.truemarkets.co/gateway), with an internal agent that understands orders using confidential inference on [NEAR AI Cloud](https://docs.near.ai).

## Architecture

<p align="center">
  <img src="../docs/architecture.svg" alt="Architecture diagram" width="900">
</p>

Same architecture as a rendered diagram (Mermaid, shown natively on GitHub):

```mermaid
flowchart LR
  subgraph B["Browser - Next.js UI"]
    UI["Menu / Price chart / Chat + result table / Connect Wallet"]
  end
  subgraph S["Next.js server"]
    R["Route handlers<br/>/api/account, /agent (NDJSON), /orders, /prices"]
    A["Internal agent<br/>1 parse intent, 2 risk guardrails, 3 asset lookup,<br/>4 quote/order, 5 sign, 6 execute, 7 settle, 8 tx hash"]
    T["True Markets client<br/>signing.ts, client.ts, explorer.ts, mock.ts"]
    U[("User store<br/>.data/users.json")]
  end
  N["NEAR AI Cloud<br/>TEE-backed LLM"]
  G["True Markets Gateway API<br/>api.truemarkets.co (orders, execution)"]
  M["True Markets Market Data API<br/>candles for the price chart"]
  UI -- HTTP --> R --> A
  A -- intent --> N
  A --> T -- HTTPS --> G
  R --- U
  R -- /prices --> M
  A -. live steps .-> UI
```

| Layer | Role |
| --- | --- |
| Browser (Next.js UI) | Menu, price chart, chat with live steps and result table, Connect Wallet |
| Next.js server | Route handlers (`/api/account`, `/api/agent` NDJSON stream, `/api/orders`, `/api/prices`) and a server-side user store |
| Internal agent | Parse intent → risk guardrails → asset lookup → quote/order → sign → execute → settle → tx hash and explorer URL |
| True Markets client | ES256 org token, P-256 payload stamps, Gateway calls, explorer lookup, offline simulator |
| NEAR AI Cloud | Confidential (TEE) OpenAI-compatible inference that turns a prompt into a JSON intent |
| True Markets Gateway | Accounts and wallets, assets, orders, execution, balances, transactions |
| True Markets Market Data API | Public daily candles (`/v1/defi/market/prices/candles`) behind the stock and ETF price chart; no API key |

## Features

| Area | What it does |
| --- | --- |
| Layout | Left menu bar (Trade / Portfolio / History) · price chart on the left · chat on the right · **Connect Wallet** top right |
| Account | A new user creates a Gateway account (`POST /v1/account/organizations/{org}/users`). The Gateway provisions a Solana + EVM wallet. A per-user P-256 signer key is generated server-side |
| Trading | Prompts such as `Buy $50 of AAPL` or `Sell 2 shares of SPY` are sent to the internal agent (`src/app/api/agent`) |
| Confidential LLM | The agent calls NEAR AI Cloud (OpenAI-compatible, TEE-backed) to turn the prompt into a validated JSON intent |
| Live status | Each stage (intent → risk check → asset lookup → order → sign → execute → settle → tx hash) is streamed under the user's message |
| Result | A table with order id, asset, amount, status, **transaction hash and block-explorer link** |

### About "Connect Wallet"
Gateway wallets are created and held by True Markets per user, and orders are authorised by the user's signer key, so no browser-extension wallet is required. The button creates a new account or reconnects an existing one, and shows the user's Solana/EVM wallet addresses.

## Run

```bash
cd app
cp .env.example .env.local   # fill in credentials (optional)
npm install
npm run dev                  # http://localhost:3000
```

- **Without credentials** the app runs in *Simulation mode* (badge in the header): accounts, orders and tx hashes are simulated, and the explorer links will not resolve. Without `NEAR_AI_API_KEY`, a local regex parser replaces the LLM.
- **With credentials**, set `TM_ORGANIZATION_ID`, `TM_API_KEY_ID`, `TM_API_PRIVATE_KEY` (from the True Markets dashboard) and `NEAR_AI_API_KEY`.

## Code map (`app/src`)

| Path | Role |
| --- | --- |
| `app/page.tsx`, `components/*` | UI: Sidebar, PriceChart, Chat, ConnectButton, ResultTable, Panels |
| `app/api/*/route.ts` | HTTP routes: `account`, `agent` (NDJSON stream), `orders`, `portfolio`, `prices` |
| `app/api/agent/` (beside its route) | Agent: `index.ts` (pipeline), `llm.ts` (NEAR AI + validation), `types.ts` |
| `app/api/truemarkets/` (library, no route) | `client.ts`, `signing.ts` (ES256 token, P-256 payload stamps), `explorer.ts`, `store.ts`, `mock.ts` |

## Security notes

- LLM output is untrusted: it is schema-validated, and orders above `MAX_ORDER_USD` are refused.
- Signer private keys are stored server-side only (`.data/users.json`, git-ignored, mode 600). **Use a KMS/HSM and real authentication in production** — the demo identifies users by username + cookie only.
- The price chart uses real daily closes from the True Markets Market Data API (`/v1/defi/market/prices/candles`, no key). Tokenized listings are tried as `TICKER`, `TICKERC`, `TICKERX`. Tickers without a series (for example VOO, IWM) fall back to an *indicative simulated series*, and the chart says so. The executed price comes from the Gateway quote.
- Orders stay on the Gateway API: the Trading API exposes the same order endpoints but acts on one personal account, whereas this app creates a wallet per chat user with `TM-On-Behalf-Of`.
- The Gateway order/transaction response schemas are only partly documented. Transaction hashes are discovered defensively (`explorer.ts`) and the explorer is chosen from the asset's chain. Verify against live responses before relying on them.
- Orders execute immediately on a clear prompt (no confirm step); add one before real-money use.

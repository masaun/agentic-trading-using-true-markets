# Agentic Trading using True Markets

An agentic trading app for the True Markets *Call for Builders*: chat with an AI agent to buy or sell stocks and ETFs through the [True Markets Gateway](https://docs.truemarkets.co/gateway). Intent parsing runs confidentially on [NEAR AI Cloud](https://docs.near.ai).

**Flow:** create account → prompt an order → NEAR AI parses intent → risk guardrails → Gateway quote/order → sign → execute → settle → result table with transaction hash and block-explorer URL. Each step is shown live in the chat.

## Architecture

<p align="center">
  <img src="docs/architecture.svg" alt="Architecture diagram" width="900">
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

## Layout

| Path | Contents |
| --- | --- |
| [app/](app/) | Documentation entry for the app ([app/README.md](app/README.md)) |
| [app/app/](app/app/) | Next.js project (UI, internal agent in `src/app/api/agent`, Gateway client) |
| [docs/architecture.svg](docs/architecture.svg) | Architecture diagram |
| `contracts/`, `scripts/` | Reserved (currently empty) |

## Quick start

```bash
cd app/app && cp .env.example .env.local && npm install && npm run dev
```

Works out of the box in *Simulation mode* without credentials. See [app/README.md](app/README.md) for configuration and security notes.

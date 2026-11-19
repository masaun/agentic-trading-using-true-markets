# Agentic Trading using True Markets

An agentic trading app for the True Markets *Call for Builders*: chat with an AI agent to buy or sell stocks and ETFs through the [True Markets Gateway](https://docs.truemarkets.co/gateway). Intent parsing runs confidentially on [NEAR AI Cloud](https://docs.near.ai).

**Flow:** create account → prompt an order → NEAR AI (which has read the agent skill) runs `tmcli` commands → risk guardrails → Gateway quote/order → sign → execute → settle → result table with transaction hash and block-explorer URL. Each step is shown live in the chat.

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
    R["Route handlers<br/>/api/account, /agent (NDJSON), /agent/agent-skills, /orders, /prices"]
    A["Internal agent<br/>LLM loop: read SKILL.md, emit command, read result, reply"]
    K["Agent Skill + tmcli<br/>SKILL.md, references/, scripts/cli<br/>trade, balances, account, assets, price, orders, order"]
    T["True Markets client<br/>signing.ts, client.ts, explorer.ts, mock.ts"]
    U[("User store<br/>.data/users.json")]
  end
  N["NEAR AI Cloud<br/>TEE-backed LLM"]
  G["True Markets Gateway API<br/>api.truemarkets.co (orders, execution)"]
  M["True Markets Market Data API<br/>candles for the price chart"]
  UI -- HTTP --> R --> A
  A -- intent --> N
  A -- command --> K --> T -- HTTPS --> G
  CLI["tmcli (terminal / external agents)"] -- POST --> R
  R -- /agent/agent-skills --> K
  R --- U
  R -- /prices --> M
  A -. live steps .-> UI
```

| Layer | Role |
| --- | --- |
| Browser (Next.js UI) | Menu, price chart, chat with live steps and result table, Connect Wallet |
| Next.js server | Route handlers (`/api/account`, `/api/agent` NDJSON stream, `/api/agent/agent-skills`, `/api/orders`, `/api/prices`) and a server-side user store |
| Internal agent | NEAR AI reads `SKILL.md` and drives the platform by emitting `tmcli` commands, reading each result (up to 6 turns) before replying |
| Agent Skill + `tmcli` | [Agent Skill](https://agentskills.io) (`SKILL.md`, `references/`) and CLI (`scripts/cli`): `trade` (guardrails → quote → sign → execute → settle → tx hash), `balances`, `account`, `assets`, `price`, `orders`, `order`. Also exposed at `POST /api/agent/agent-skills` and as the standalone `tmcli.mjs` |
| True Markets client | ES256 org token, P-256 payload stamps, Gateway calls, explorer lookup, offline simulator |
| NEAR AI Cloud | Confidential (TEE) OpenAI-compatible inference that turns a prompt into a JSON intent |
| True Markets Gateway | Accounts and wallets, assets, orders, execution, balances, transactions |
| True Markets Market Data API | Public daily candles (`/v1/defi/market/prices/candles`) behind the stock and ETF price chart; no API key |

## Layout

| Path | Contents |
| --- | --- |
| [app/](app/) | Documentation entry for the app ([app/README.md](app/README.md)) |
| [app/app/](app/app/) | Next.js project (UI, internal agent in `src/app/api/agent`, Gateway client) |
| [app/app/src/app/api/agent/agent-skills/](app/app/src/app/api/agent/agent-skills/) | Agent Skill (`SKILL.md`, `references/`) and the `tmcli` CLI (`scripts/cli`) |
| [docs/architecture.svg](docs/architecture.svg) | Architecture diagram |
| `contracts/`, `scripts/` | Reserved (currently empty) |

## Quick start

```bash
cd app/app && cp .env.example .env.local && npm install && npm run dev
```

Works out of the box in *Simulation mode* without credentials. See [app/README.md](app/README.md) for configuration and security notes.

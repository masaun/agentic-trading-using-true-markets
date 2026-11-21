# Agentic Trading using True Markets

An agentic trading app for the True Markets *Call for Builders*: chat with an AI agent to buy or sell stocks and ETFs through the [True Markets Gateway](https://docs.truemarkets.co/gateway). Intent parsing runs confidentially on [NEAR AI Cloud](https://docs.near.ai).

**Flow:** create account → prompt an order → **1 Read** (NEAR AI, which has read the agent skill, parses it) → **2 Check** (`tmcli trade`: risk guardrails, catalog, chain selection e.g. "on Base Sepolia") → **3 Quote** (Gateway quote shown in the chat with **Sign** / **Cancel**) → **4 Sign** (the user clicks a button; the LLM cannot) → **5 Settle** (sign, execute, on-chain settlement) → result table with transaction hash and block-explorer URL (mainnet or testnet, e.g. Base → Basescan, Base Sepolia → sepolia.basescan.org). Each step is shown live in the chat.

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
    R["Route handlers<br/>/api/account, /agent (NDJSON), /agent/confirm, /agent/agent-skills, /orders, /prices"]
    A["Internal agent<br/>LLM loop: read SKILL.md, emit command, read result, reply"]
    K["Agent Skill + tmcli<br/>SKILL.md, references/, scripts/cli<br/>trade --chain, balances, account, assets, price, orders, order"]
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
| Next.js server | Route handlers (`/api/account`, `/api/agent` NDJSON stream, `/api/agent/confirm` (Sign / Cancel), `/api/agent/agent-skills`, `/api/orders`, `/api/prices`) and a server-side user store |
| Internal agent | NEAR AI reads `SKILL.md` and drives the platform by emitting `tmcli` commands, reading each result (up to 6 turns) before replying |
| Agent Skill + `tmcli` | [Agent Skill](https://agentskills.io) (`SKILL.md`, `references/`) and CLI (`scripts/cli`): `trade` (read → check → quote; stops for the user), `confirm` (human-only: sign → settle → tx hash), `balances`, `account`, `assets`, `price`, `orders`, `order`. Also exposed at `POST /api/agent/agent-skills` and as the standalone `tmcli.mjs` |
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

## Supported chains & block explorers

| Chain | Family | Network | Matched chain names | Block explorer |
|---|---|---|---|---|
| Ethereum | EVM | Mainnet | `ethereum`, `evm` | [etherscan.io](https://etherscan.io) |
| Ethereum | EVM | Testnet (Sepolia) | `ethereum-sepolia`, `sepolia` | [sepolia.etherscan.io](https://sepolia.etherscan.io) |
| Base | EVM | Mainnet | `base` | [basescan.org](https://basescan.org) |
| Base | EVM | Testnet (Base Sepolia) | `base-sepolia` | [sepolia.basescan.org](https://sepolia.basescan.org) |
| Arbitrum | EVM | Mainnet | `arbitrum` | [arbiscan.io](https://arbiscan.io) |
| Arbitrum | EVM | Testnet (Arbitrum Sepolia) | `arbitrum-sepolia` | [sepolia.arbiscan.io](https://sepolia.arbiscan.io) |
| Optimism | EVM | Mainnet | `optimism` | [optimistic.etherscan.io](https://optimistic.etherscan.io) |
| Optimism | EVM | Testnet (OP Sepolia) | `optimism-sepolia` | [sepolia-optimism.etherscan.io](https://sepolia-optimism.etherscan.io) |
| Polygon | EVM | Mainnet | `polygon` | [polygonscan.com](https://polygonscan.com) |
| Polygon | EVM | Testnet (Amoy) | `polygon-amoy`, `amoy` | [amoy.polygonscan.com](https://amoy.polygonscan.com) |
| Solana | Solana | Mainnet | `solana` | [solscan.io](https://solscan.io) |
| Solana | Solana | Devnet | `solana-devnet`, `devnet` | solscan.io `?cluster=devnet` |
| Solana | Solana | Testnet | `solana-testnet` | solscan.io `?cluster=testnet` |

Names are matched case-insensitively (testnets first); `_` works in place of `-`. Unknown chains fall back to Etherscan (`0x…` hashes) or Solscan. Each user gets a Solana and an EVM wallet.

## Quick start

```bash
cd app/app && cp .env.example .env.local && npm install && npm run dev
```

Works out of the box in *Simulation mode* without credentials. See [app/README.md](app/README.md) for configuration and security notes.

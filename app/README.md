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
| Next.js server | Route handlers (`/api/account`, `/api/agent` NDJSON stream, `/api/agent/agent-skills`, `/api/orders`, `/api/prices`) and a server-side user store |
| Internal agent | NEAR AI reads `SKILL.md` and drives the platform by emitting `tmcli` commands, reading each result (up to 6 turns) before replying |
| Agent Skill + `tmcli` | [Agent Skill](https://agentskills.io) (`SKILL.md`, `references/`) and CLI (`scripts/cli`): `trade` (read → check → quote; stops for the user), `confirm` (human-only: sign → settle → tx hash), `balances`, `account`, `assets`, `price`, `orders`, `order`. Also exposed at `POST /api/agent/agent-skills` and as the standalone `tmcli.mjs` |
| True Markets client | ES256 org token, P-256 payload stamps, Gateway calls, explorer lookup, offline simulator |
| NEAR AI Cloud | Confidential (TEE) OpenAI-compatible inference that turns a prompt into a JSON intent |
| True Markets Gateway | Accounts and wallets, assets, orders, execution, balances, transactions |
| True Markets Market Data API | Public daily candles (`/v1/defi/market/prices/candles`) behind the stock and ETF price chart; no API key |

## Features

| Area | What it does |
| --- | --- |
| Layout | Left menu bar (Trade / Portfolio / History) · price chart on the left · chat on the right · **Connect Wallet** top right |
| Account | A new user creates a Gateway account (`POST /v1/account/organizations/{org}/users`). The Gateway provisions a Solana + EVM wallet. A per-user P-256 signer key is generated server-side |
| Trading | Prompts such as `Buy $50 of AAPL` or `Sell 2 shares of SPY` are sent to the internal agent (`src/app/api/agent`), which runs the `trade` CLI command up to a **quote**; the user then clicks **Sign** or **Cancel** in the chat before anything executes. Name a chain in the prompt (`Buy $20 of SPY on Base Sepolia`) and the agent passes `--chain base-sepolia`; the order is placed on that chain's listing and the result links to that chain's explorer. Without a chain the first listing is used. See "Supported chains & block explorers" |
| Agent skill + CLI | The agent learns the platform from `agent-skills/SKILL.md` and acts through `tmcli` (`trade`, `balances`, `account`, `assets`, `price`, `orders`, `order`). Read-only questions like “How is TSLA doing?” or “What is my balance?” work too |
| Confidential LLM | The agent calls NEAR AI Cloud (OpenAI-compatible, TEE-backed) to turn the prompt into a validated JSON intent |
| Live status | Each stage (read → check → quote → sign → settle: execute, on-chain settlement, tx hash) is streamed under the user's message |
| Quote | Before any funds move, the chat shows a quote card (action, asset, amount, chain/venue, expiry) with **Sign** and **Cancel** buttons. Quotes are held server-side, single-use, bound to the user and expire after 2 minutes. The LLM cannot sign: `confirm` is refused for the agent |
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
| `app/api/agent/` (beside its route) | Agent: `index.ts` (LLM ⇄ CLI loop), `llm.ts` (NEAR AI, skill loading, output validation), `types.ts` |
| `app/api/agent/agent-skills/` | [Agent Skill](https://agentskills.io): `SKILL.md`, `references/`, `route.ts` (`/api/agent/agent-skills`), `scripts/cli/` (`commands.ts`, `parse.ts`, `tmcli.mjs`) |
| `app/api/truemarkets/` (library, no route) | `client.ts`, `signing.ts` (ES256 token, P-256 payload stamps), `explorer.ts`, `store.ts`, `mock.ts` |

## Agent skill & CLI

The internal agent reads [SKILL.md](app/src/app/api/agent/agent-skills/SKILL.md) and the live command list generated from [scripts/cli](app/src/app/api/agent/agent-skills/scripts/cli/), then replies with JSON: `{"command":"price AAPL"}` to act or `{"reply":"…"}` to finish. Commands run in-process; guardrails live inside the commands, so the LLM, the terminal and HTTP callers are all bound by them.

```bash
cd app
npm run cli -- signup alice
npm run cli -- price AAPL --days 30
npm run cli -- trade buy AAPL --usd 50 --dry-run
npm run cli -- trade buy AAPL --usd 50 --chain base-sepolia
npm run cli -- balances --json
```

See the [CLI README](app/src/app/api/agent/agent-skills/scripts/cli/README.md) and [skill README](app/src/app/api/agent/agent-skills/README.md). Without `NEAR_AI_API_KEY` a local parser maps prompts to the same commands.

## Supported chains & block explorers

`explorerUrl()` in `explorer.ts` builds the transaction link from the order's chain:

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

## Security notes

- LLM output is untrusted: only a plain, length-capped CLI line is accepted (shell metacharacters rejected, unknown commands refused), orders above `MAX_ORDER_USD` are refused inside the `trade` command, and at most one trade runs per request. Command output is fed back to the model labelled as data.
- `POST /api/agent/agent-skills` uses the same cookie session as the UI; `tmcli` stores that cookie in `~/.config/tmcli/config.json` (mode 600).
- Signer private keys are stored server-side only (`.data/users.json`, git-ignored, mode 600). **Use a KMS/HSM and real authentication in production** — the demo identifies users by username + cookie only.
- The price chart uses real daily closes from the True Markets Market Data API (`/v1/defi/market/prices/candles`, no key). Tokenized listings are tried as `TICKER`, `TICKERC`, `TICKERX`. Tickers without a series (for example VOO, IWM) fall back to an *indicative simulated series*, and the chart says so. The executed price comes from the Gateway quote.
- Orders stay on the Gateway API: the Trading API exposes the same order endpoints but acts on one personal account, whereas this app creates a wallet per chat user with `TM-On-Behalf-Of`.
- The Gateway order/transaction response schemas are only partly documented. Transaction hashes are discovered defensively (`explorer.ts`) and the explorer is chosen from the asset's chain, testnets included (see "Supported chains & block explorers"). Verify against live responses before relying on them.
- Orders need an explicit **Sign** click on the quote (human-in-the-loop). Pending quotes live in server memory, so they are lost on restart; use a shared store if you run several instances.

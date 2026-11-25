# Agentic Trading using True Markets

An agentic trading app for the True Markets *Call for Builders*: chat with an AI agent to buy or sell stocks and ETFs through the [True Markets Gateway](https://docs.truemarkets.co/gateway). Intent parsing runs confidentially on [NEAR AI Cloud](https://docs.near.ai).

**Flow:** connect a wallet and sign in → create the True Markets wallet → deposit funds → prompt an order → **1 Read** (NEAR AI, which has read the agent skill, parses it) → **2 Check** (`tmcli trade`: risk guardrails, catalog, chain. If the prompt names no chain or chain ID, e.g. "on Base Sepolia" or "on chain ID 84532", the Agent asks which one) → **3 Quote** (Gateway quote shown in the chat with **Sign** / **Cancel**) → **4 Sign** (the user clicks a button; the LLM cannot) → **5 Settle** (sign, execute, on-chain settlement) → result table with transaction hash and block-explorer URL (mainnet or testnet, e.g. Base → Basescan, Base Sepolia → sepolia.basescan.org). Each step is shown live in the chat.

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
    R["Route handlers<br/>/api/auth, /account, /balances, /funds, /agent (NDJSON), /agent/confirm, /agent/agent-skills, /orders, /prices, /tickers, /quotes, /news, /profile, /markets"]
    A["Internal agent<br/>LLM loop: read SKILL.md, emit command, read result, reply"]
    K["Agent Skill + tmcli<br/>SKILL.md, references/, scripts/cli<br/>trade --chain (chat asks if none is named), balances, account, assets, price, orders, order"]
    T["True Markets client<br/>signing.ts, client.ts, chains.ts, explorer.ts, mock.ts"]
    U[("User store<br/>.data/users.json")]
  end
  N["NEAR AI Cloud<br/>TEE-backed LLM"]
  G["True Markets Gateway API<br/>api.truemarkets.co (orders, execution)"]
  M["True Markets Market Data API<br/>candles for the price chart (1h to 1 year)"]
  UI -- HTTP --> R --> A
  A -- intent --> N
  A -- command --> K --> T -- HTTPS --> G
  CLI["tmcli (terminal / external agents)"] -- POST --> R
  R -- /agent/agent-skills --> K
  R --- U
  R -- /prices --> M
  R -- /tickers --> T
  R -- /quotes --> M
  R -- /news --> Y["Yahoo Finance RSS<br/>headlines per ticker"]
  R -- /profile --> W["Wikipedia + Wikidata<br/>company summaries and facts"]
  A -. "live steps, which chain?" .-> UI
```

| Layer | Role |
| --- | --- |
| Browser (Next.js UI) | Menu, price chart, chat with live steps, chain buttons and result table, Connect Wallet |
| Next.js server | Route handlers (`/api/auth`, `/api/account`, `/api/balances`, `/api/funds`, `/api/agent` NDJSON stream, `/api/agent/confirm` (Sign / Cancel), `/api/agent/agent-skills`, `/api/orders`, `/api/prices`, `/api/tickers`, `/api/quotes`, `/api/news`, `/api/profile`, `/api/markets`) and a server-side user store |
| Internal agent | NEAR AI reads `SKILL.md` and drives the platform by emitting `tmcli` commands, reading each result (up to 6 turns) before replying |
| Agent Skill + `tmcli` | [Agent Skill](https://agentskills.io) (`SKILL.md`, `references/`) and CLI (`scripts/cli`): `trade` (read → check → quote; stops for the user to pick a chain if none is named, and to sign), `confirm` (human-only: sign → settle → tx hash), `balances`, `account`, `assets`, `price`, `orders`, `order`. Also exposed at `POST /api/agent/agent-skills` and as the standalone `tmcli.mjs` |
| True Markets client | ES256 org token, P-256 payload stamps, Gateway calls, explorer lookup, offline simulator |
| NEAR AI Cloud | Confidential (TEE) OpenAI-compatible inference that turns a prompt into a JSON intent |
| True Markets Gateway | Accounts and wallets, assets, orders, execution, balances, transactions |
| True Markets Market Data API | Public candles (`/v1/defi/market/prices/candles`) behind the stock and ETF price chart (1h, 24h, Week, Month, Year); no API key |

## How True Markets is used

True Markets is the trading and market-data platform behind the app. The [Gateway API](https://docs.truemarkets.co/gateway) gives each chat user an account with a Solana and an EVM wallet, quotes and executes their market orders, and reports balances and portfolio. The Market Data API supplies the prices. NEAR AI only turns a prompt into a command: every True Markets call is made by the Next.js server, so the LLM never receives API credentials or signer keys.

| App feature | True Markets API | Endpoints | Access | Simulation mode |
| --- | --- | --- | --- | --- |
| API sign-in | Auth | `POST /v1/auth/api-key/token` | Organization API key | Not called |
| Create the True Markets wallet (after **Connect Wallet**) | Account | `GET` and `POST /v1/account/organizations/{org}/users` | Org token | Simulated account and wallets |
| **Deposit funds** | Gateway | `GET /v1/gateway/assets`; the deposit itself is an on-chain transfer sent by the browser wallet | Public | Simulated USDC; no transaction |
| **Withdraw** | Gateway | `GET /v1/gateway/balances`, `POST /v1/gateway/transfers`, `POST /v1/gateway/transfers/{id}/execute`, `GET /v1/gateway/transfers/{id}` | Org token; execution also needs the user's signature | Simulated; fake tx hash |
| Asset list, logos, token supply | Gateway | `GET /v1/gateway/assets` | Public | Live for names, logos and supply; the tradable list is simulated |
| Quote (step 3) | Gateway | `POST /v1/gateway/orders` | Org token, on behalf of the user | Simulated quote |
| Sign and settle (steps 4-5) | Gateway | `POST /v1/gateway/orders/{id}/execute`, `GET /v1/gateway/orders/{id}`, `GET /v1/gateway/organizations/{org}/transactions` | Org token; execution also needs the user's signature | Simulated fill and fake tx hash |
| Balances and portfolio | Gateway | `GET /v1/gateway/balances`, `GET /v1/gateway/portfolio` | Org token, on behalf of the user | Derived from the order history and live daily closes |
| Price chart and agent `price` command | Market Data | `GET /v1/defi/market/prices/candles` | Public | Live |
| Ticker tape, asset picker, Discover, latest quotes | Market Data | `GET /v1/defi/market/prices/history/batch` | Public | Live |

*Simulation mode* applies when `TM_MOCK=1` or any of `TM_ORGANIZATION_ID`, `TM_API_KEY_ID` and `TM_API_PRIVATE_KEY` is empty. The Gateway order and transaction response schemas are only partly documented, so verify them against live responses. See [app/README.md](app/README.md#how-true-markets-is-used) for authentication, signing and the code behind each endpoint.

## Choosing a chain

Every buy or sell in the chat runs on a chain you chose:

| You type | The Agent |
| --- | --- |
| `Buy $50 of AAPL on Base` or `… on chain ID 8453` | Quotes on that chain |
| `Buy $50 of AAPL` | Asks which chain and shows a button for each chain that lists the ticker. Click one, or reply with a name (`Base`) or chain ID (`8453`) |
| Two chains, or one that does not list the ticker | Asks again with the chains that do |

Nothing is ordered until you answer, and the quote still needs **Sign**. See [app/README.md](app/README.md#chain-selection) for how it works.

## Wallets, deposits & withdrawals

1. **Connect Wallet** lists the browser wallets that announce themselves through [EIP-6963](https://eips.ethereum.org/EIPS/eip-6963). The chosen wallet signs a [Sign-In with Ethereum](https://eips.ethereum.org/EIPS/eip-4361) message; no transaction is sent.
2. **Create True Markets wallet** creates a Gateway user with a Solana and an EVM wallet, linked to that address.
3. **Deposit funds** sends a stablecoin or native ETH from the browser wallet to the True Markets EVM wallet. **Withdraw** sends a balance back to the browser wallet, after a review step.

See [app/README.md](app/README.md#wallet-sign-in-deposits-and-withdrawals) for details and limits.

## Layout

| Path | Contents |
| --- | --- |
| [app/](app/) | Documentation entry for the app ([app/README.md](app/README.md)) |
| [app/app/](app/app/) | Next.js project (UI, internal agent in `src/app/api/agent`, Gateway client) |
| [app/app/src/app/api/agent/agent-skills/](app/app/src/app/api/agent/agent-skills/) | Agent Skill (`SKILL.md`, `references/`) and the `tmcli` CLI (`scripts/cli`) |
| [docs/architecture.svg](docs/architecture.svg) | Architecture diagram |
| `contracts/`, `scripts/` | Reserved (currently empty) |

## Logos, news & asset details

Clicking the asset (top left of the chart) opens **Select Asset**: every Stock and ETF with logo, name, price and daily change, searchable by ticker or name. The selected asset's label carries a **Stock** or **ETF** tag; the catalog has no ETF flag, so funds are recognised by name (in `catalog.ts`, shared with Discover). The news panel and the **About** card follow the selected ticker (side by side below the chart, news on the left; they stack when the pane is narrow). Logos, news and company details are fetched from live sources, in Simulation mode too; none of them is mocked. ETF summaries are built into the app.

**Logos.** True Markets supplies the image links; third parties host the image files.

1. [catalog.ts](app/src/app/api/truemarkets/catalog.ts) reads the asset catalog (`GET /v1/gateway/assets`, no API key), keeps Stocks and ETFs (one entry per symbol across chains) and picks a name and `icon` URL for each. [`/api/tickers`](app/src/app/api/tickers/route.ts) returns them.
2. In Simulation mode the simulator only knows plain tickers (`AAPL`), so the first valid name and icon among the catalog listings `AAPL`, `AAPLC`, `AAPLX` and `AAPLON` are used. Token addresses are shown only with credentials.
3. [AssetLogo.tsx](app/src/components/AssetLogo.tsx) loads each image in the browser from that URL.

**News.** True Markets has no news API that we found, so headlines come from the public Yahoo Finance RSS feed.

1. [NewsPanel.tsx](app/src/components/NewsPanel.tsx) calls [`/api/news?symbol=AAPL`](app/src/app/api/news/route.ts) when a ticker is selected. Tokenized listings such as `AAPLX` are looked up by the underlying ticker.
2. [yahoo.ts](app/src/app/api/news/yahoo.ts) fetches `https://feeds.finance.yahoo.com/rss/2.0/headline?s=AAPL` server-side, puts stories naming the ticker or company first and keeps up to 12. Some may be general market stories.
3. Each headline shows the title, summary, article domain and age, and opens in a new tab.

**Ticker tape.** The header scrolls the logo, price and daily change of every selectable asset ([TickerTape.tsx](app/src/components/TickerTape.tsx)). Click one to open it. It pauses on hover or keyboard focus, and does not scroll by itself when the system asks for reduced motion. Only a window of the list is rendered; prices are fetched just ahead of it from `/api/quotes` and refreshed every minute. Tickers without a price are skipped.

**Asset details.** [`/api/profile?symbol=AAPL`](app/src/app/api/profile/route.ts) returns a short description and key facts, from the first of these that has them:

1. [etfs.ts](app/src/app/api/profile/etfs.ts): built-in summaries for SPY, QQQ, VOO, IWM and GLD (issuer, what it tracks, launch year).
2. [wikimedia.ts](app/src/app/api/profile/wikimedia.ts): the Wikipedia summary, plus CEO, founding year, headquarters, industry and website from Wikidata. Facts are community-maintained and may lag. Tickers other than AAPL, AMZN, ANT, GOOGL, META, MSFT, NVDA, SPCX and TSLA are looked up through the Wikidata query service, which rate-limits heavily.
3. The True Markets listing's own description, which describes the token more than the company. Without any of these the card says no description is available.

| Data | Source | Called by | What the source receives | App cache | If unavailable |
|---|---|---|---|---|---|
| Logo links and names | True Markets asset catalog (`api.truemarkets.co`) | Next.js server | A request for the asset list | 10 minutes | Simulation mode: tickers without name and logo. With credentials: the list does not load |
| Logo images | Hosts named in the catalog, such as `coin-images.coingecko.com` and `api.elbstream.com` | Browser | The image request and the user's IP address (referrer suppressed) | None (browser HTTP cache only) | Letter badge |
| News headlines | Yahoo Finance RSS (`feeds.finance.yahoo.com`) | Next.js server | The ticker, the server's IP address and a generic app name | 5 minutes per ticker | "News is unavailable right now." |
| Company descriptions and facts | Wikipedia (CC BY-SA 4.0) and Wikidata | Next.js server | The ticker or article id, the server's IP address and a generic app name | 24 hours (1 to 5 minutes after a failure) | Facts are omitted, or the listing description is shown |

For production, consider serving logos through your own server and using licensed news and company-data providers. Review Yahoo's terms before any production or commercial use.

## Discover page

**Discover** in the left menu lists every Stock and ETF, like a market directory: search by name, ticker or contract address, filter by Favorites / All / Stocks / ETFs, sort by name, price, daily change or token value, and page through 10, 25 or 50 rows. Selecting a row opens that ticker on **Trade**. Favorites are saved in the browser.

[Discover.tsx](app/src/components/Discover.tsx) calls [`/api/markets`](app/src/app/api/markets/route.ts), which joins the asset catalog with one week of daily closes from the Market Data API (`/v1/defi/market/prices/history/batch`, no key) in [markets.ts](app/src/app/api/truemarkets/markets.ts) and caches the result for one minute.

- **Price** and **Daily Change** are the latest daily close and its change from the previous one. Tickers without a series show a dash and sort last.
- **Token Value** is the priced token listing's circulating supply × price. It is not the company's market capitalisation.
- **ETFs** are identified by listing name, because the catalog has no ETF flag, so a few may be listed as stocks.

## Portfolio page

**Portfolio** in the left menu shows the account's value, a value chart (1W / 1M / All), an overview of Cash / Stocks / ETFs with unrealized and realized profit and loss, and two tabs: **Balances** (quantity, price, daily change, value, allocation; **Hide Dust** hides holdings under $1) and **Order History**. Selecting a stock or ETF row opens it on **Trade**.

[Portfolio.tsx](app/src/components/Portfolio.tsx) calls [`/api/portfolio`](app/src/app/api/portfolio/route.ts), built by [portfolio.ts](app/src/app/api/truemarkets/portfolio.ts):

- **With credentials**, balances, valuations and profit and loss come from the Gateway (`GET /v1/gateway/portfolio`). The chart values today's holdings at past daily closes, so it is not the account's actual history. If the call fails, plain balances are shown at public market prices. This path has been tested only against a faked Gateway response.
- **In Simulation mode**, [ledger.ts](app/src/app/api/truemarkets/ledger.ts) derives everything from the order history: $10,000 of starting cash, each order filled at that day's close, FIFO cost basis. Orders that sell more than is held or spend more than the cash left are not counted, and the page says how many. The agent's `balances` command reads the same figures. Only the latest 100 orders are stored, so older ones drop out.

## Supported chains & block explorers

| Chain | Family | Network | Chain ID | Matched chain names | Block explorer |
|---|---|---|---|---|---|
| Ethereum | EVM | Mainnet | 1 | `ethereum`, `evm` | [etherscan.io](https://etherscan.io) |
| Ethereum | EVM | Testnet (Sepolia) | 11155111 | `ethereum-sepolia`, `sepolia` | [sepolia.etherscan.io](https://sepolia.etherscan.io) |
| Base | EVM | Mainnet | 8453 | `base` | [basescan.org](https://basescan.org) |
| Base | EVM | Testnet (Base Sepolia) | 84532 | `base-sepolia` | [sepolia.basescan.org](https://sepolia.basescan.org) |
| Arbitrum | EVM | Mainnet | 42161 | `arbitrum` | [arbiscan.io](https://arbiscan.io) |
| Arbitrum | EVM | Testnet (Arbitrum Sepolia) | 421614 | `arbitrum-sepolia` | [sepolia.arbiscan.io](https://sepolia.arbiscan.io) |
| Optimism | EVM | Mainnet | 10 | `optimism` | [optimistic.etherscan.io](https://optimistic.etherscan.io) |
| Optimism | EVM | Testnet (OP Sepolia) | 11155420 | `optimism-sepolia` | [sepolia-optimism.etherscan.io](https://sepolia-optimism.etherscan.io) |
| Polygon | EVM | Mainnet | 137 | `polygon` | [polygonscan.com](https://polygonscan.com) |
| Polygon | EVM | Testnet (Amoy) | 80002 | `polygon-amoy`, `amoy` | [amoy.polygonscan.com](https://amoy.polygonscan.com) |
| Robinhood Chain | EVM | Mainnet | 4663 | `robinhood` | [robinhoodchain.blockscout.com](https://robinhoodchain.blockscout.com) |
| Solana | Solana | Mainnet | — | `solana` | [solscan.io](https://solscan.io) |
| Solana | Solana | Devnet | — | `solana-devnet`, `devnet` | solscan.io `?cluster=devnet` |
| Solana | Solana | Testnet | — | `solana-testnet` | solscan.io `?cluster=testnet` |

In a prompt, give a chain by name (`on Base Sepolia`) or, for EVM chains, by chain ID (`on chain ID 84532`). Names are matched case-insensitively (testnets first); `_` works in place of `-`. Unknown chains fall back to Etherscan (`0x…` hashes) or Solscan. Each user gets a Solana and an EVM wallet.

## Quick start

```bash
cd app/app && cp .env.example .env.local && npm install && npm run dev
```

Works out of the box in *Simulation mode* without credentials. See [app/README.md](app/README.md) for configuration and security notes.
